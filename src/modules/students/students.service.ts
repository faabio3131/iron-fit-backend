import { boundedLegacyRows, MAX_TENANT_PAGE_SIZE, pageResult, tenantPage, TenantPageRequest, TenantPage } from '../../common/pagination/tenant-keyset';
import { normalizeCpf } from '../../common/security/cpf';
import { publicUserSelect } from '../../common/security/public-user-select';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { isEmail } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { CreateStudentDto } from './dto/create-student.dto';
import { AcceptStudentInviteDto } from './dto/accept-student-invite.dto';
import { UpdateConsentsDto } from './dto/update-consents.dto';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'node:crypto';
import { passwordPolicyViolations } from '../auth/auth-security';
import { TenantProductEntitlementsService } from '../product-entitlements/tenant-product-entitlements.service';

const STUDENT_ONBOARDING_SESSION = 'STUDENT_ONBOARDING';
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const ACCESS_INVITE_REISSUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TRIAL_STUDENT_LIMIT_FEATURE = 'commercial.trial_students_max';
const PAID_STUDENT_LIMIT_FEATURE = 'commercial.students_max';
const METERED_PAID_PLANS = new Set(['IRON_START', 'IRON_GROWTH', 'IRON_SCALE', 'IRON_ENTERPRISE']);
const SERIALIZABLE_ATTEMPTS = 3;

@Injectable()
export class StudentsService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
    private entitlements: TenantProductEntitlementsService,
  ) {}

  private async activeStudentLimit(
    gymId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<{max:number;isTrial:boolean}|null> {
    const now = new Date();
    const active = await db.tenantProductSubscription.findFirst({
      where: {
        gymId, status: 'ACTIVE', effectiveFrom: { lte: now },
        OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
      },
      include: { planVersion: { include: { productPlan: true } } },
      orderBy: { effectiveFrom: 'desc' },
    });
    // Trial provenance survives expiration and status materialization. Do not
    // confuse a missing effective commercial grant with an unlimited legacy plan.
    const provisioning = await db.commercialTrialProvisioning.findFirst({
      where: { gymId },
      orderBy: { createdAt: 'desc' },
      select: { subscriptionId: true, trialEndsAt: true },
    });
    if (!active) {
      const meteredHistory = provisioning ? null : await db.tenantProductSubscription.findFirst({
        where: { gymId, planVersion: { productPlan: { code: { in: [...METERED_PAID_PLANS] } } } },
        select: { id: true },
      });
      if (provisioning || meteredHistory) {
        throw new ForbiddenException('Trial encerrado ou licença não vigente; regularize a assinatura para cadastrar alunos');
      }
      // Retain compatibility for pre-commercial academies without trial or
      // metered-plan history; this is not a new unlimited commercial grant.
      return null;
    }

    const isTrial = provisioning?.subscriptionId === active.id;
    if (isTrial && (
      !provisioning || provisioning.trialEndsAt <= now ||
      !active.effectiveUntil || active.effectiveUntil <= now
    )) {
      throw new ForbiddenException('Trial encerrado ou licença não vigente; regularize a assinatura para cadastrar alunos');
    }

    // Historical effective non-metered plans retain their existing rights.
    if (!isTrial && !METERED_PAID_PLANS.has(active.planVersion?.productPlan?.code ?? '')) {
      return null;
    }

    const resolution = await this.entitlements.resolveFeature(
      gymId, isTrial ? TRIAL_STUDENT_LIMIT_FEATURE : PAID_STUDENT_LIMIT_FEATURE, db,
    );
    const validSource = resolution.source === 'PLAN_ENTITLEMENT' ||
      (isTrial && resolution.source === 'TENANT_CONFIGURATION');
    if (
      resolution.subscriptionId !== active.id ||
      resolution.kind !== 'LIMIT' || !validSource ||
      typeof resolution.value !== 'number' || !Number.isSafeInteger(resolution.value) ||
      resolution.value < 1
    ) {
      throw new ServiceUnavailableException(isTrial
        ? 'Limite de alunos do trial não configurado'
        : 'Limite de alunos do plano não configurado');
    }
    return {max:resolution.value,isTrial};
  }

  private retryable(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2034'
    );
  }

  async create(dto: CreateStudentDto, userGymId?: string, actorUserId?: string) {
    if (!userGymId) {
      throw new BadRequestException('Tenant ativo obrigatório');
    }

    if (dto.gymId && dto.gymId !== userGymId) {
      throw new NotFoundException('Academia não encontrada');
    }

    const cpf = normalizeCpf(dto.cpf);
    const email = typeof dto.email === 'string' ? dto.email.trim().toLowerCase() : '';
    const name = typeof dto.name === 'string' ? dto.name.trim() : '';
    if (!isEmail(email) || !name) throw new BadRequestException('Nome e email válidos obrigatórios');

    for (let attempt = 1; attempt <= SERIALIZABLE_ATTEMPTS; attempt += 1) {
      let onboardingToken: string | null = null;
      let onboardingExpiresAt: Date | null = null;

      try {
        const student = await this.prisma.$transaction(async (tx) => {
          const gym = await tx.gym.findFirst({
            where: { id: userGymId, active: true },
            select: { id: true },
          });
          if (!gym) throw new NotFoundException('Academia não encontrada');
          // Resolve rights and capacity on every Serializable attempt; never
          // reuse an earlier grant after a suspension or plan transition.
          const studentLimit = await this.activeStudentLimit(userGymId, tx);
          if (studentLimit !== null) {
            const currentStudents = await tx.student.count({
              where: {
                gymId: userGymId,
                status: { not: 'CANCELED' },
              },
            });
            if (currentStudents >= studentLimit.max) {
              throw new ConflictException(
                studentLimit.isTrial
                  ? `Trial limitado a ${studentLimit.max} alunos`
                  : `Plano limitado a ${studentLimit.max} alunos ativos`,
              );
            }
          }

          // Historical emails may differ in case. Never select an arbitrary
          // account when the canonical identity has more than one match.
          // Prisma's case-insensitive PostgreSQL comparison uses ILIKE.
          // Escape pattern metacharacters in a literal email and independently
          // verify the canonical identity before reusing a returned account.
          const literalEmail = email.replace(/[\\%_]/g, character => '\\' + character);
          const candidates = await tx.user.findMany({
            where: { email: { equals: literalEmail, mode: 'insensitive' } },
            take: 2,
          });
          if (candidates.length > 1 || candidates.some(candidate => candidate.email.toLowerCase() !== email)) {
            throw new ConflictException('Cadastro de identidade ambíguo; regularização necessária');
          }
          let user = candidates[0];
          if (user) {
            const existingStudent = await tx.student.findFirst({
              where: { gymId: userGymId, userId: user.id },
              select: { id: true },
            });
            if (existingStudent) throw new ConflictException('Aluno já cadastrado nesta academia');
            // First-access credentials belong to the original onboarding.
            // Enrollment elsewhere must not reactivate or reset an existing
            // inactive global identity (including a disabled employee).
            if (!user.active) {
              throw new ConflictException('Cadastro existente requer regularização do acesso antes da nova matrícula');
            }
          }
          const studentRole = await tx.role.findUnique({ where: { name: 'STUDENT' } });
          if (!studentRole) throw new NotFoundException('Role de aluno não encontrada');

          if (!user) {
            const provisionalSecret = randomBytes(48).toString('base64url');
            const passwordHash = await bcrypt.hash(provisionalSecret, 12);

            user = await tx.user.create({
              data: {
                email,
                name,
                phone: dto.phone,
                passwordHash,
                active: false,
              },
            });
          }

          const existingRoles = await tx.userRole.findMany({
            where: {
              userId: user.id,
              roleId: studentRole.id,
              gymId: userGymId,
            },
            take: 2,
          });
          if (existingRoles.length > 1 || (existingRoles.length === 1 && !existingRoles[0].active)) {
            throw new ConflictException('Vínculo de aluno requer regularização antes da matrícula');
          }

          if (existingRoles.length === 0) {
            await tx.userRole.create({
              data: {
                userId: user.id,
                roleId: studentRole.id,
                gymId: userGymId,
              },
            });
          }

          const createdStudent = await tx.student.create({
            data: {
              gymId: userGymId,
              userId: user.id,
              cpf,
              photoUrl: dto.photoUrl ?? null,
              birthDate: dto.birthDate ? new Date(dto.birthDate) : null,
              gender: dto.gender,
              goal: dto.goal,
              level: dto.level,
              consentHealth: dto.consentHealth ?? false,
              consentComm: dto.consentComm ?? false,
              consentBiometry: dto.consentBiometry ?? false,
            },
            include: { user: { select: publicUserSelect } },
          });

          await this.audit.record({
            gymId: userGymId,
            userId: actorUserId ?? null,
            action: 'STUDENT_CREATED',
            entity: 'Student',
            entityId: createdStudent.id,
            next: {
              status: createdStudent.status,
              consentHealth: createdStudent.consentHealth,
              consentComm: createdStudent.consentComm,
              consentBiometry: createdStudent.consentBiometry,
            },
          }, tx);

          if (!user.active) {
            onboardingToken = randomBytes(32).toString('base64url');
            const tokenHash = createHash('sha256')
              .update(onboardingToken)
              .digest('hex');
            onboardingExpiresAt = new Date(Date.now() + INVITE_TTL_MS);

            await tx.session.updateMany({
              where: {
                userId: user.id,
                deviceName: STUDENT_ONBOARDING_SESSION,
                revokedAt: null,
              },
              data: { revokedAt: new Date() },
            });

            await tx.session.create({
              data: {
                userId: user.id,
                refreshTokenHash: tokenHash,
                deviceName: STUDENT_ONBOARDING_SESSION,
                expiresAt: onboardingExpiresAt,
              },
            });
          }

          return createdStudent;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

        return {
          id: student.id,
          name: student.user!.name,
          email: student.user!.email,
          phone: student.user!.phone,
          status: student.status,
          enrollmentDate: student.enrollmentDate,
          onboarding: onboardingToken
            ? {
                required: true,
                token: onboardingToken,
                expiresAt: onboardingExpiresAt,
              }
            : {
                required: false,
              },
        };
      } catch (error) {
        if (this.retryable(error)) {
          if (attempt < SERIALIZABLE_ATTEMPTS) continue;
          throw new ConflictException('Falha de concorrência ao cadastrar aluno');
        }
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new ConflictException('Cadastro já existente para estes dados');
        }
        throw error;
      }
    }

    throw new ConflictException('Falha de concorrência ao cadastrar aluno');
  }

  /**
   * Gera um novo link de primeiro acesso para um aluno da academia que ainda
   * não ativou a conta. Revoga convites anteriores. Contas já ativas usam a
   * recuperação de senha, nunca um convite.
   */
  async reissueAccessInvite(studentId: string, userGymId: string | undefined, actorUserId?: string) {
    if (!userGymId) throw new NotFoundException('Academia não encontrada');
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, gymId: userGymId },
      include: { user: { select: { id: true, active: true, email: true } } },
    });
    if (!student?.user) throw new NotFoundException('Aluno não encontrado nesta academia');
    if (student.user.active) {
      throw new ConflictException('O aluno já ativou o acesso. Para trocar a senha, use "Esqueci minha senha" no login.');
    }
    const token = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(token).digest('hex');
    const expiresAt = new Date(Date.now() + ACCESS_INVITE_REISSUE_TTL_MS);
    await this.prisma.$transaction(async (tx) => {
      await tx.session.updateMany({
        where: { userId: student.user!.id, deviceName: STUDENT_ONBOARDING_SESSION, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.session.create({
        data: { userId: student.user!.id, refreshTokenHash: tokenHash, deviceName: STUDENT_ONBOARDING_SESSION, expiresAt },
      });
      await this.audit.record({
        gymId: userGymId,
        userId: actorUserId ?? null,
        action: 'STUDENT_ACCESS_INVITE_REISSUED',
        entity: 'Student',
        entityId: student.id,
        next: { expiresAt },
      }, tx);
    });
    return { required: true, token, expiresAt };
  }

  async acceptInvite(dto: AcceptStudentInviteDto) {
    if (passwordPolicyViolations(dto.password).length > 0) {
      throw new BadRequestException(
        'Senha deve ter 12-128 caracteres com maiúscula, minúscula, número e símbolo',
      );
    }

    const tokenHash = createHash('sha256').update(dto.token).digest('hex');
    const now = new Date();

    const invite = await this.prisma.session.findFirst({
      where: {
        refreshTokenHash: tokenHash,
        deviceName: STUDENT_ONBOARDING_SESSION,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      include: { user: { select: publicUserSelect } },
    });

    if (!invite) {
      throw new UnauthorizedException('Convite inválido ou expirado');
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);

    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.session.updateMany({
        where: {
          id: invite.id,
          userId: invite.userId,
          refreshTokenHash: tokenHash,
          deviceName: STUDENT_ONBOARDING_SESSION,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { revokedAt: new Date() },
      });
      if (claimed.count !== 1) {
        throw new UnauthorizedException('Convite inválido ou expirado');
      }
      await tx.user.update({
        where: { id: invite.userId },
        data: { passwordHash, active: true },
      });
    });

    return {
      activated: true,
      userId: invite.userId,
    };
  }

  async findAll(gymId: string, canReadCpf = false) {
    return boundedLegacyRows(await this.readStudents(gymId, canReadCpf));
  }

  async findPage(gymId: string, canReadCpf: boolean, request: TenantPageRequest) {
    const page = tenantPage(request, ['students', gymId, canReadCpf]);
    return pageResult(await this.readStudents(gymId, canReadCpf, page), page, row => row.enrollmentDate);
  }

  private async readStudents(gymId: string, canReadCpf: boolean, page?: TenantPage) {
    if (!gymId) throw new BadRequestException('Tenant ativo obrigatório');
    const after = page?.after;
    const students = await this.prisma.student.findMany({
      where: { gymId, ...(after?.date ? { OR: [
        { enrollmentDate: { lt: after.date } },
        { enrollmentDate: after.date, id: { lt: after.id } },
      ] } : {}) },
      include: { user: { select: publicUserSelect } },
      orderBy: [{ enrollmentDate: 'desc' }, { id: 'desc' }],
      take: (page?.limit ?? MAX_TENANT_PAGE_SIZE) + 1,
    });

    return students.map((s) => ({
      id: s.id,
      name: s.user!.name,
      email: s.user!.email,
      phone: s.user!.phone,
      cpf: canReadCpf ? s.cpf : null,
      photoUrl: s.photoUrl,
      birthDate: s.birthDate,
      status: s.status,
      enrollmentDate: s.enrollmentDate,
    }));
  }

  async findOne(id: string, gymId: string, canReadCpf = false) {
    if (!gymId) throw new NotFoundException('Aluno não encontrado');
    const student = await this.prisma.student.findFirst({
      where: { id, gymId },
      include: { user: { select: publicUserSelect } },
    });

    if (!student) {
      throw new NotFoundException('Aluno não encontrado');
    }

    return {
      id: student.id,
      name: student.user!.name,
      email: student.user!.email,
      phone: student.user!.phone,
      cpf: canReadCpf ? student.cpf : null,
      photoUrl: student.photoUrl,
      birthDate: student.birthDate,
      gender: student.gender,
      goal: student.goal,
      level: student.level,
      status: student.status,
      enrollmentDate: student.enrollmentDate,
      consentHealth: student.consentHealth,
      consentComm: student.consentComm,
      consentBiometry: student.consentBiometry,
    };
  }

  // Read-only coach/management projection; do not expose requestId, secrets, or raw session notes.
  async getWorkoutExecutions(studentId: string, gymId?: string | null) {
    if (!gymId) throw new NotFoundException('Aluno não encontrado');
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, gymId },
      select: { id: true },
    });
    if (!student) throw new NotFoundException('Aluno não encontrado');
    return this.prisma.workoutExecution.findMany({
      where: { studentId: student.id, gymId },
      orderBy: { completedAt: 'desc' },
      take: 30,
      select: {
        id: true, workoutId: true, sessionId: true, sessionName: true,
        workoutGoal: true, completedSets: true, completedAt: true, source: true,
      },
    });
  }

  async updateConsents(
    id: string,
    dto: UpdateConsentsDto,
    gymId?: string,
    actorUserId?: string,
  ) {
    if (!gymId) {
      throw new BadRequestException('Tenant ativo obrigatório');
    }

    // Only write explicitly supplied consents. Rewriting stale values of
    // unrelated fields could silently revoke or restore another preference.
    const changes = {
      ...(typeof dto.consentHealth === 'boolean' ? { consentHealth: dto.consentHealth } : {}),
      ...(typeof dto.consentComm === 'boolean' ? { consentComm: dto.consentComm } : {}),
      ...(typeof dto.consentBiometry === 'boolean' ? { consentBiometry: dto.consentBiometry } : {}),
    };
    if (Object.keys(changes).length === 0) {
      throw new BadRequestException('Informe um consentimento para atualizar');
    }

    for (let attempt = 1; attempt <= SERIALIZABLE_ATTEMPTS; attempt += 1) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const previous = await tx.student.findFirst({
            where: { id, gymId },
            select: {
              id: true,
              consentHealth: true,
              consentComm: true,
              consentBiometry: true,
            },
          });
          if (!previous) {
            throw new NotFoundException('Aluno não encontrado');
          }

          // Tenant authority is checked at write-time too. Atomic with audit.
          const updated = await tx.student.update({
            where: { id, gymId },
            data: changes,
            select: {
              id: true,
              consentHealth: true,
              consentComm: true,
              consentBiometry: true,
            },
          });

          await this.audit.record({
            gymId,
            userId: actorUserId ?? null,
            action: 'STUDENT_CONSENTS_UPDATED',
            entity: 'Student',
            entityId: id,
            previous: {
              consentHealth: previous.consentHealth,
              consentComm: previous.consentComm,
              consentBiometry: previous.consentBiometry,
            },
            next: updated,
          }, tx);

          return updated;
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (this.retryable(error) && attempt < SERIALIZABLE_ATTEMPTS) continue;
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
          throw new NotFoundException('Aluno não encontrado');
        }
        throw error;
      }
    }

    throw new ConflictException('Falha de concorrência ao atualizar consentimentos');
  }
}
