import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AccessType, Prisma, type AccessDevice } from '@prisma/client';
import { nextPhysicalAccessState } from './hardware/physical-access-lifecycle';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { accessMembershipDenial } from './access-membership';
import { withAuthenticatedPhysicalWork } from './physical-access-traffic.interceptor';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';

const SCAN_MAX_AGE_MS = 2 * 60 * 1000;
const NONCE_TTL_MS = 5 * 60 * 1000;
const ACCESS_EVENT_HISTORY_LIMIT = 200;
const PHYSICAL_AUTHORIZATION_TTL_MS = 15_000;

// Internal-only extra gate. It may deny, never grant access contrary to the canonical policy.
type PhysicalScanPolicy = {
  direction: 'ENTRY' | 'EXIT';
  validate: (device: Pick<AccessDevice, 'id' | 'gymId' | 'manufacturer' | 'model' | 'firmwareVersion' | 'certificationStatus' | 'certificationRef'>) => string | null;
};

@Injectable()
export class AccessService {
  private readonly audit: AuditService;

  constructor(private prisma: PrismaService) {
    this.audit = new AuditService(prisma);
  }

  private hash(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private hashesEqual(left: string, right: string): boolean {
    const a = Buffer.from(left, 'hex');
    const b = Buffer.from(right, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  }

  async recordEvent(params: {
    gymId: string; deviceId: string | null; studentId?: string | null; allowed: boolean;
    denialReason?: string | null; warning?: string | null; source?: string;
    actorUserId?: string; requestId?: string; requestFingerprint?: string;
  }, db: PrismaService | Prisma.TransactionClient = this.prisma) {
    const event = await db.accessEvent.create({ data: {
      gymId: params.gymId, deviceId: params.deviceId, studentId: params.studentId ?? null,
      allowed: params.allowed, denialReason: params.denialReason ?? null, warning: params.warning ?? null,
      source: params.source ?? 'DEVICE_DECISION', actorUserId: params.actorUserId,
      requestId: params.requestId, requestFingerprint: params.requestFingerprint,
    } });
    await this.audit.record({
      gymId: params.gymId, userId: params.actorUserId ?? null, action: 'ACCESS_DECISION_RECORDED',
      entity: 'AccessEvent', entityId: event.id, next: {
        deviceId: params.deviceId, studentId: params.studentId ?? null, allowed: params.allowed,
        denialReason: params.denialReason ?? null, source: params.source ?? 'DEVICE_DECISION',
      },
    }, db);
    return event;
  }

  private parseBooleanFilter(value: string | undefined, label: string) {
    if (value === undefined) return undefined;
    if (value === 'true') return true;
    if (value === 'false') return false;
    throw new BadRequestException(`${label} deve ser true ou false`);
  }

  private parseDateFilter(value: string | undefined, label: string) {
    if (!value) return undefined;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException(`Data ${label} inválida`);
    }
    return date;
  }

  async findRecentEvents(
    gymId: string,
    filters: {
      studentId?: string;
      deviceId?: string;
      allowed?: string;
      from?: string;
      to?: string;
    } = {},
  ) {
    const allowed = this.parseBooleanFilter(filters.allowed, 'allowed');
    const from = this.parseDateFilter(filters.from, 'inicial');
    const to = this.parseDateFilter(filters.to, 'final');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'Data inicial não pode ser posterior à data final',
      );
    }

    return this.prisma.accessEvent.findMany({
      where: {
        gymId,
        ...(filters.studentId ? { studentId: filters.studentId } : {}),
        ...(filters.deviceId ? { deviceId: filters.deviceId } : {}),
        ...(allowed !== undefined ? { allowed } : {}),
        ...(from || to
          ? {
              occurredAt: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      },
      orderBy: { occurredAt: 'desc' },
      take: ACCESS_EVENT_HISTORY_LIMIT,
      select: {
        id: true,
        deviceId: true,
        studentId: true,
        allowed: true,
        denialReason: true,
        occurredAt: true,
        student: {
          select: {
            id: true,
            user: { select: { name: true, email: true } },
          },
        },
        device: {
          select: {
            id: true,
            name: true,
            type: true,
            active: true,
          },
        },
      },
    });
  }

  async findCredentials(
    gymId: string,
    filters: { studentId?: string; active?: string } = {},
  ) {
    const active = this.parseBooleanFilter(filters.active, 'active');
    const credentials = await this.prisma.accessCredential.findMany({
      where: {
        student: { gymId },
        ...(filters.studentId ? { studentId: filters.studentId } : {}),
        ...(active !== undefined ? { active } : {}),
      },
      take: 500,
      select: {
        id: true,
        studentId: true,
        type: true,
        active: true,
        expiresAt: true,
        student: {
          select: {
            id: true,
            status: true,
            user: { select: { name: true, email: true } },
          },
        },
      },
    });
    const now = new Date();
    return credentials.map((credential) => ({
      ...credential,
      status: !credential.active
        ? 'INACTIVE'
        : credential.expiresAt && credential.expiresAt < now
          ? 'EXPIRED'
          : 'ACTIVE',
    }));
  }

  async revokeCredential(
    id: string,
    gymId: string,
    actorUserId?: string,
  ) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const credential = await tx.accessCredential.findFirst({
          where: { id, student: { gymId } },
          select: {
            id: true,
            studentId: true,
            type: true,
            active: true,
            expiresAt: true,
          },
        });
        if (!credential) {
          throw new NotFoundException('Credencial não encontrada');
        }

        // Revocation is idempotent. A lost race must not generate a false
        // audit or revoke a credential whose student left this tenant.
        if (!credential.active) {
          return { ...credential, status: 'INACTIVE' };
        }
        const revoked = await tx.accessCredential.update({
          where: { id: credential.id, active: true, student: { gymId } },
          data: { active: false },
          select: {
            id: true,
            studentId: true,
            type: true,
            active: true,
            expiresAt: true,
          },
        });

        await this.audit.record({
          gymId,
          userId: actorUserId ?? null,
          action: 'ACCESS_CREDENTIAL_REVOKED',
          entity: 'AccessCredential',
          entityId: credential.id,
          previous: { active: true },
          next: { active: false },
        }, tx);

        return { ...revoked, status: 'INACTIVE' };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2025' || error.code === 'P2034')
      ) {
        throw new ConflictException('Credencial alterada por outra operação; atualize e tente novamente');
      }
      throw error;
    }
  }

  async findDevices(
    gymId: string,
    filters: { active?: string } = {},
  ) {
    const active = this.parseBooleanFilter(filters.active, 'active');
    return this.prisma.accessDevice.findMany({
      where: {
        gymId,
        ...(active !== undefined ? { active } : {}),
      },
      orderBy: { name: 'asc' },
      take: 200,
      select: {
        id: true,
        name: true,
        type: true,
        protocol: true,
        manufacturer: true,
        model: true,
        firmwareVersion: true,
        certificationStatus: true,
        certificationRef: true,
        active: true,
        lastSyncAt: true,
        tokenRotatedAt: true,
      },
    });
  }

  async createCredential(
    dto: CreateCredentialDto,
    gymId: string,
    actorUserId?: string,
    transaction?: Prisma.TransactionClient,
    selfService = false,
  ) {
    const type = dto.type ?? AccessType.QR_CODE;
    if (!Object.values(AccessType).includes(type)) {
      throw new BadRequestException('Tipo de credencial inválido');
    }
    if (!gymId?.trim() || !dto.studentId?.trim()) {
      throw new BadRequestException('Tenant e aluno obrigatórios');
    }
    const expiresAt = dto.expiresAt ? new Date(dto.expiresAt) : null;
    if (expiresAt && Number.isNaN(expiresAt.getTime())) {
      throw new BadRequestException('Expiração da credencial inválida');
    }
    const createWithAudit = async (db: Prisma.TransactionClient) => {
      const student = await db.student.findFirst({
        where: { id: dto.studentId, gymId },
      });

      if (!student) {
        throw new NotFoundException('Aluno não encontrado');
      }

      const rawToken = randomBytes(24).toString('hex');
      const tokenHash = this.hash(rawToken);

      const credential = await db.accessCredential.create({
        data: {
          studentId: dto.studentId,
          type,
          tokenHash,
          selfService,
          expiresAt,
        },
      });

      await this.audit.record({
        gymId,
        userId: actorUserId ?? null,
        action: 'ACCESS_CREDENTIAL_CREATED',
        entity: 'AccessCredential',
        entityId: credential.id,
        next: {
          studentId: dto.studentId,
          type: credential.type,
          active: credential.active,
          expiresAt: credential.expiresAt?.toISOString() ?? null,
        },
      }, db);

      return {
        credentialId: credential.id,
        qrToken: rawToken,
        type: credential.type,
        active: credential.active,
        aviso: 'Guarde o qrToken: ele vira o QR Code e não será exibido novamente',
      };
    };
    // Self-service already owns its Serializable transaction; do not nest it.
    if (transaction) return createWithAudit(transaction);
    try {
      return await this.prisma.$transaction(createWithAudit, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('Credencial em conflito com outra operação; tente novamente');
      }
      throw error;
    }
  }

  async provisionDeviceToken(
    deviceId: string,
    gymId: string,
    actorUserId?: string,
    allowInactiveEnrollment = false,
  ) {
    const rawToken = randomBytes(32).toString('base64url');
    const tokenRotatedAt = new Date();

    try {
      await this.prisma.$transaction(async (tx) => {
        const device = await tx.accessDevice.findFirst({
          where: { id: deviceId, gymId, active: !allowInactiveEnrollment },
          select: { id: true, manufacturer: true },
        });
        if (!device) {
          throw new NotFoundException('Dispositivo não encontrado');
        }
        if (!allowInactiveEnrollment && device.manufacturer) {
          throw new ForbiddenException('Token de catraca física exige provisionamento protegido pelo proprietário');
        }

        // Do not provision secrets for a device that changed tenant/status
        // after the read; rotate token and audit in one DB transaction.
        await tx.accessDevice.update({
          where: { id: device.id, gymId, active: !allowInactiveEnrollment },
          data: {
            deviceTokenHash: this.hash(rawToken),
            tokenRotatedAt,
          },
        });

        await this.audit.record({
          gymId,
          userId: actorUserId ?? null,
          action: 'ACCESS_DEVICE_TOKEN_ROTATED',
          entity: 'AccessDevice',
          entityId: device.id,
          next: { tokenRotatedAt },
        }, tx);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2025' || error.code === 'P2034')
      ) {
        throw new ConflictException('Dispositivo alterado por outra operação; atualize e tente novamente');
      }
      throw error;
    }

    return {
      deviceId,
      deviceToken: rawToken,
      aviso: 'Guarde o deviceToken: ele não será exibido novamente',
    };
  }

  async scan(params: {
    qrToken: string;
    deviceId: string;
    deviceToken: string;
    nonce: string;
    timestamp: number;
  }, physical?: PhysicalScanPolicy) {
    // Reject unauthenticated requests before the serializable write path.
    // Unknown, inactive and invalid-token devices have the same response.
    const invalid = () => ({ allowed: false, denialReason: 'Autenticação do dispositivo inválida',
      eventId: null, student: null });
    const tokenHash = this.hash(params.deviceToken);
    const preflight = await this.prisma.accessDevice.findUnique({
      where: { id: params.deviceId },
      select: { id: true, active: true, deviceTokenHash: true },
    });
    if (!preflight?.active || !preflight.deviceTokenHash ||
        !this.hashesEqual(preflight.deviceTokenHash, tokenHash)) return invalid();
    // Only the current DB-verified device can acquire authenticated work capacity.
    return withAuthenticatedPhysicalWork(preflight.id, async () => {
      // The nonce, decision and audit are a single durable unit. In particular,
      // an audit failure must never leave an ALLOWED event or consume the nonce.
      // Re-evaluate the device, credential and canonical membership on retry.
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          return await this.prisma.$transaction(async (tx) => {
            const now = new Date();
            const device = await tx.accessDevice.findUnique({
              where: { id: params.deviceId },
              select: { id: true, gymId: true, active: true, deviceTokenHash: true,
                manufacturer: true, model: true, firmwareVersion: true,
                certificationStatus: true, certificationRef: true },
            });

            if (!device?.active || !device.deviceTokenHash ||
                !this.hashesEqual(device.deviceTokenHash, tokenHash)) return invalid();

            const deny = async (reason: string) => {
              const event = await this.recordEvent({
                gymId: device.gymId, deviceId: device.id, allowed: false, denialReason: reason,
              }, tx);
              return { allowed: false, denialReason: reason, eventId: event.id, student: null };
            };

            // Recheck timestamp and nonce only after device authentication.
            if (!Number.isSafeInteger(params.timestamp) || Math.abs(now.getTime() - params.timestamp) > SCAN_MAX_AGE_MS) {
              return deny('Requisição de acesso expirada');
            }

            await tx.accessScanNonce.deleteMany({
              where: { deviceId: device.id, expiresAt: { lt: now } },
            });
            // ON CONFLICT DO NOTHING, rather than catching P2002 inside an
            // aborted PostgreSQL transaction: a duplicate must itself be audited.
            const reserved = await tx.accessScanNonce.createMany({
              data: [{
                deviceId: device.id, nonce: params.nonce,
                expiresAt: new Date(now.getTime() + NONCE_TTL_MS),
              }],
              skipDuplicates: true,
            });
            if (reserved.count !== 1) return deny('Replay detectado');

            // Resolve only inside the authenticated device's tenant. Do not
            // disclose whether a QR exists in another gym, or read its user.
            const credential = await tx.accessCredential.findFirst({
              where: { tokenHash: this.hash(params.qrToken), student: { gymId: device.gymId } },
              select: {
                studentId: true, active: true, expiresAt: true,
                student: { select: {
                  id: true, gymId: true, status: true, user: { select: { name: true } },
                } },
              },
            });
            if (!credential || credential.student.gymId !== device.gymId) {
              return deny('Credencial inválida');
            }

            let denialReason: string | null = null;
            if (!credential.active) denialReason = 'Credencial inativa';
            else if (credential.expiresAt && credential.expiresAt <= now) denialReason = 'Credencial expirada';
            else if (credential.student.status !== 'ACTIVE') denialReason = 'Matrícula inativa';
            else denialReason = await accessMembershipDenial(tx, device.gymId, credential.studentId, now);

            if (physical && denialReason === null) denialReason = physical.validate(device);
            const allowed = denialReason === null;
            const event = await this.recordEvent({
              gymId: device.gymId, deviceId: device.id, studentId: credential.studentId,
              allowed, denialReason,
            }, tx);
            const physicalAttempt = physical ? await tx.physicalAccessAttempt.create({
              data: {
                gymId: device.gymId, deviceId: device.id, studentId: credential.studentId,
                decisionEventId: event.id, authorizationId: event.id,
                manufacturer: device.manufacturer || 'UNKNOWN', direction: physical.direction,
                state: allowed ? nextPhysicalAccessState('REQUESTED', 'AUTHORIZE') : 'DENIED',
                denialReason, expiresAt: allowed ? new Date(now.getTime() + PHYSICAL_AUTHORIZATION_TTL_MS) : now,
              },
            }) : null;
            return {
              allowed, denialReason, eventId: event.id,
              student: allowed
                ? { id: credential.student.id, name: credential.student.user?.name ?? null }
                : null,
              ...(physicalAttempt ? { physicalAttempt: {
                authorizationId: physicalAttempt.authorizationId, expiresAt: physicalAttempt.expiresAt,
                gymId: physicalAttempt.gymId,
              } } : {}),
            };
          }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2034') throw error;
          if (attempt === 2) throw new ConflictException('Decisão concorrente; repita com o mesmo identificador');
        }
      }
      throw new ConflictException('Decisão de acesso não confirmada');
    });
  }
}
