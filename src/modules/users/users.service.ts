import {
  Injectable,
  ConflictException,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthActionTokenKind, Prisma } from '@prisma/client';
import { AuditService } from '../../common/audit/audit.service';
import { CreateUserDto } from './dto/create-user.dto';
import * as bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { passwordPolicyViolations, refreshSessionName } from '../auth/auth-security';
import { AuthSecurityService } from '../auth/auth-security.service';
import { resolveActiveTenantContext } from '../auth/tenant-context';
import { resolveBcryptCost } from '../../config/runtime-environment';
import { InviteUserDto } from './dto/invite-user.dto';
import {
  canAssignRole,
  resolveAssignmentGymId,
} from '../../common/security/rbac-policy';

@Injectable()
export class UsersService {
  private readonly audit: AuditService;

  constructor(
    private prisma: PrismaService,
    private readonly security: AuthSecurityService,
  ) {
    this.audit = new AuditService(prisma);
  }

  private creationAssignment(dto: CreateUserDto, actor: any): string | null {
    if (!actor?.id || !Array.isArray(actor.roles) ||
        !actor.roles.some((role: string) => ['SUPER_ADMIN', 'OWNER', 'MANAGER'].includes(role))) {
      throw new ForbiddenException('Autoridade de criação de usuário necessária');
    }
    if (!dto.roleName) {
      // Preserve only the explicit global administrative create-without-role
      // path. Tenant team creation must always produce a tenant membership.
      if (dto.gymId || actor.scope !== 'global' || actor.isSuperAdmin !== true) {
        throw new BadRequestException('Role obrigatória para vínculo com academia');
      }
      return null;
    }
    if (!canAssignRole(actor.roles, dto.roleName, actor.isSuperAdmin === true)) {
      throw new ForbiddenException('Role não permitida para o usuário autenticado');
    }
    try {
      return resolveAssignmentGymId({
        actorGymId: actor.activeGymId ?? actor.gymId,
        requestedGymId: dto.gymId,
        targetRole: dto.roleName,
        isSuperAdmin: actor.isSuperAdmin === true,
      });
    } catch {
      throw new ForbiddenException('Tenant não permitido para atribuição');
    }
  }

  private async currentCreationActor(tx: Prisma.TransactionClient, actor: any) {
    // Recheck the canonical authority in the same database snapshot as the
    // write, including deactivation or role changes since JWT validation.
    const current = await tx.user.findUnique({
      where: { id: actor.id },
      select: {
        active: true,
        userRoles: {
          where: { active: true },
          include: {
            gym: { select: { id: true, name: true, active: true } },
            role: { include: { rolePermissions: { include: { permission: true } } } },
          },
        },
      },
    });
    if (!current?.active) throw new ForbiddenException('Autoridade de criação indisponível');
    try {
      const requestedGymId = actor.activeGymId ?? actor.gymId ?? null;
      const context = resolveActiveTenantContext(current.userRoles, requestedGymId);
      if (context.requiresTenantSelection || context.activeGymId !== requestedGymId ||
          (actor.scope && context.scope !== actor.scope)) {
        throw new Error('INVALID_CONTEXT');
      }
      return { id: actor.id, ...context };
    } catch {
      throw new ForbiddenException('Autoridade de criação indisponível');
    }
  }

  private async persistUser(dto: CreateUserDto, actor: any, invite: boolean) {
    if (passwordPolicyViolations(dto.password).length > 0) {
      throw new BadRequestException(
        'Senha deve ter 12-128 caracteres com maiúscula, minúscula, número e símbolo',
      );
    }
    const email = dto.email.trim().toLowerCase();
    const name = dto.name.trim();
    if (!email || !name) throw new BadRequestException('Nome e email obrigatórios');
    const assignmentGymId = this.creationAssignment(dto, actor);

    // Keep the existing recovery abuse limits durable and outside the
    // business transaction. Rate-limit rejection must precede any user write.
    if (invite) await this.security.assertRecoveryRequestAllowed(email);
    const passwordHash = await bcrypt.hash(dto.password, resolveBcryptCost());

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
          const currentActor = await this.currentCreationActor(tx, actor);
          if (this.creationAssignment(dto, currentActor) !== assignmentGymId) {
            throw new ForbiddenException('Tenant não permitido para atribuição');
          }
          const existingUser = await tx.user.findFirst({
            where: { email: { equals: email, mode: 'insensitive' } },
            select: { id: true },
          });
          if (existingUser) throw new ConflictException('Email já cadastrado');

          let role: { id: string; name: string } | null = null;
          if (assignmentGymId) {
            const gym = await tx.gym.findFirst({
              where: { id: assignmentGymId, active: true },
              select: { id: true },
            });
            if (!gym) throw new NotFoundException('Academia não encontrada');
          }
          if (dto.roleName) {
            role = await tx.role.findUnique({
              where: { name: dto.roleName as any },
              select: { id: true, name: true },
            });
            if (!role) throw new NotFoundException('Role não encontrado');
          }

          const user = await tx.user.create({
            data: { email, name, phone: dto.phone?.trim() || undefined, passwordHash },
            select: { id: true, email: true, name: true, active: true },
          });
          await this.audit.record({
            gymId: assignmentGymId,
            userId: actor.id,
            action: 'USER_CREATED',
            entity: 'User',
            entityId: user.id,
            next: { active: user.active },
          }, tx);

          if (role) {
            const userRole = await tx.userRole.create({
              data: { userId: user.id, roleId: role.id, gymId: assignmentGymId, assignedBy: actor.id },
            });
            await this.audit.record({
              gymId: assignmentGymId,
              userId: actor.id,
              action: 'USER_ROLE_ASSIGNED',
              entity: 'UserRole',
              entityId: userRole.id,
              next: { targetUserId: user.id, role: role.name, gymId: assignmentGymId },
            }, tx);
          }

          if (invite) {
            // Do not call the public anti-enumeration recovery endpoint: it
            // deliberately masks issuance errors. The canonical action record
            // is the durable delivery queue, committed atomically with identity.
            const issued = await this.security.issueActionToken(
              user.id, AuthActionTokenKind.PASSWORD_RESET, user.email, tx,
            );
            await this.audit.record({
              gymId: assignmentGymId,
              userId: user.id,
              action: 'AUTH_PASSWORD_RESET_REQUESTED',
              entity: 'AuthActionToken',
              entityId: issued.record.id,
              next: { expiresAt: issued.record.expiresAt.toISOString(), deliveryStatus: 'PENDING' },
            }, tx);
            await this.audit.record({
              gymId: assignmentGymId,
              userId: actor.id,
              action: 'USER_INVITE_REQUESTED',
              entity: 'User',
              entityId: user.id,
              next: {
                targetUserId: user.id,
                role: role!.name,
                delivery: 'PASSWORD_SETUP_EMAIL',
                deliveryStatus: 'PENDING',
                actionId: issued.record.id,
              },
            }, tx);
          }

          return { id: user.id, email: user.email, name: user.name };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError) {
          if (error.code === 'P2002') {
            throw new ConflictException('Email já cadastrado ou criação concorrente');
          }
          if (error.code === 'P2034') {
            if (attempt < 3) continue;
            throw new ConflictException('Criação concorrente; atualize a equipe e tente novamente');
          }
        }
        throw error;
      }
    }
    throw new ConflictException('Criação concorrente; atualize a equipe e tente novamente');
  }

  async create(dto: CreateUserDto, actor: any) {
    return this.persistUser(dto, actor, false);
  }

  async invite(dto: InviteUserDto, actor: any) {
    if (!['MANAGER', 'RECEPTION', 'TRAINER'].includes(dto.roleName)) {
      throw new BadRequestException('Role inválida para convite');
    }
    const temporaryPassword = `${randomBytes(24).toString('base64url')}Aa1!`;
    const user = await this.persistUser({ ...dto, password: temporaryPassword }, actor, true);
    return {
      ...user,
      invitation: {
        accepted: true,
        delivery: 'PASSWORD_SETUP_EMAIL',
      },
    };
  }

  private async findManagedMembership(userId: string, actor: any) {
    const gymId = actor.activeGymId ?? actor.gymId;
    if (!gymId) {
      throw new BadRequestException('Selecione uma academia para administrar a equipe');
    }

    const membership = await this.prisma.userRole.findFirst({
      where: { userId, gymId },
      include: { role: true, user: true },
    });

    if (!membership) {
      throw new NotFoundException('Membro da equipe não encontrado');
    }

    if (
      !canAssignRole(
        actor.roles ?? [],
        membership.role.name,
        actor.isSuperAdmin === true,
      )
    ) {
      throw new ForbiddenException('Membro fora da sua autoridade de gestao');
    }

    return { gymId, membership };
  }

  async updateMembershipStatus(userId: string, active: boolean, actor: any) {
    const { gymId, membership } = await this.findManagedMembership(userId, actor);
    if (membership.active === active) {
      return { userId, active, roleName: membership.role.name };
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // An authorized actor must not mutate a role that changed after the
        // policy check (for example, a manager just promoted to OWNER).
        await tx.userRole.update({
          where: {
            id: membership.id,
            gymId,
            roleId: membership.roleId,
            active: membership.active,
          },
          data: { active },
        });

        if (!active) {
          await tx.session.updateMany({
            where: {
              userId,
              deviceName: refreshSessionName(gymId),
              revokedAt: null,
            },
            data: { revokedAt: new Date() },
          });
        }

        await this.audit.record({
          gymId,
          userId: actor.id ?? null,
          action: active ? 'USER_MEMBERSHIP_ENABLED' : 'USER_MEMBERSHIP_DISABLED',
          entity: 'UserRole',
          entityId: membership.id,
          previous: { active: membership.active, role: membership.role.name },
          next: { active, role: membership.role.name, targetUserId: userId },
        }, tx);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2025' || error.code === 'P2034')
      ) {
        throw new ConflictException('Vínculo foi alterado; atualize a equipe e tente novamente');
      }
      throw error;
    }

    return { userId, active, roleName: membership.role.name };
  }

  async updateMembershipRole(userId: string, roleName: string, actor: any) {
    const { gymId, membership } = await this.findManagedMembership(userId, actor);

    if (!canAssignRole(actor.roles ?? [], roleName, actor.isSuperAdmin === true)) {
      throw new ForbiddenException('Role não permitida para o usuário autenticado');
    }

    const role = await this.prisma.role.findUnique({ where: { name: roleName as any } });
    if (!role) {
      throw new NotFoundException('Role não encontrado');
    }

    if (membership.roleId !== role.id) {
      try {
        await this.prisma.$transaction(async (tx) => {
          await tx.userRole.update({
            where: {
              id: membership.id,
              gymId,
              roleId: membership.roleId,
              active: membership.active,
            },
            data: { roleId: role.id, assignedBy: actor.id },
          });

          await this.audit.record({
            gymId,
            userId: actor.id ?? null,
            action: 'USER_ROLE_CHANGED',
            entity: 'UserRole',
            entityId: membership.id,
            previous: { role: membership.role.name },
            next: { role: role.name, targetUserId: userId },
          }, tx);
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          (error.code === 'P2025' || error.code === 'P2034')
        ) {
          throw new ConflictException('Vínculo foi alterado; atualize a equipe e tente novamente');
        }
        throw error;
      }
    }

    return {
      userId,
      roleName: role.name,
      active: membership.active,
    };
  }

  async findAll(actor: any) {
    const isGlobalSuperAdmin =
      actor.isSuperAdmin === true && actor.scope === 'global';
    const activeGymId = actor.activeGymId ?? actor.gymId;
    const isManagerOnly =
      !isGlobalSuperAdmin &&
      Array.isArray(actor.roles) &&
      actor.roles.includes('MANAGER') &&
      !actor.roles.includes('OWNER');

    const roleNames = isManagerOnly
      ? ['RECEPTION', 'TRAINER']
      : ['OWNER', 'MANAGER', 'RECEPTION', 'TRAINER'];

    const users = await this.prisma.user.findMany({
      where: isGlobalSuperAdmin
        ? undefined
        : {
            userRoles: {
              some: {
                gymId: activeGymId,
                role: { name: { in: roleNames as any } },
              },
            },
          },
      select: {
        id: true,
        email: true,
        name: true,
        phone: true,
        active: true,
        createdAt: true,
        userRoles: {
          where: isGlobalSuperAdmin
            ? { role: { name: { in: roleNames as any } } }
            : { gymId: activeGymId, role: { name: { in: roleNames as any } } },
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
      orderBy: [{ name: 'asc' }, { email: 'asc' }],
    });

    return users.map((user) => {
      const membership = user.userRoles[0];
      const roleName = membership?.role.name ?? null;
      const permissions = membership
        ? membership.role.rolePermissions.map((item) => item.permission.name)
        : [];
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        phone: user.phone,
        accountActive: user.active,
        createdAt: user.createdAt,
        roleName,
        membershipActive: membership?.active ?? false,
        permissions,
        canManage: roleName
          ? canAssignRole(
              actor.roles ?? [],
              roleName,
              actor.isSuperAdmin === true,
            )
          : false,
      };
    });
  }
}
