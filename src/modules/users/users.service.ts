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

const TEAM_ROLE_NAMES = ['OWNER', 'MANAGER', 'RECEPTION', 'TRAINER'];
const EDITABLE_TEAM_ROLE_NAMES = ['MANAGER', 'RECEPTION', 'TRAINER'];

function isTeamRole(name: string): boolean {
  return TEAM_ROLE_NAMES.includes(name);
}

function isValidTenantRole(name: string): boolean {
  return isTeamRole(name) || name === 'STUDENT';
}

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

  /**
   * The team API identifies a user in the selected academy, not an arbitrary
   * UserRole row. Never infer a tenant from an unscoped or conflicting context.
   */
  private teamScope(actor: any, requireTenant = false): string | null {
    if (!actor?.id || !Array.isArray(actor.roles) ||
        !actor.roles.some((role: string) => ['SUPER_ADMIN', 'OWNER', 'MANAGER'].includes(role))) {
      throw new ForbiddenException('Autoridade de gestão da equipe necessária');
    }
    if (actor.activeGymId != null && actor.gymId != null && actor.activeGymId !== actor.gymId) {
      throw new ForbiddenException('Contexto de academia inconsistente');
    }
    const gymId = actor.activeGymId ?? actor.gymId ?? null;
    if (gymId !== null && (typeof gymId !== 'string' || !gymId.trim() || actor.scope !== 'tenant')) {
      throw new ForbiddenException('Contexto de academia inválido');
    }
    if (gymId === null) {
      if (requireTenant) throw new BadRequestException('Selecione uma academia para administrar a equipe');
      if (actor.scope !== 'global' || actor.isSuperAdmin !== true || !actor.roles.includes('SUPER_ADMIN')) {
        throw new ForbiddenException('Academia ativa obrigatória');
      }
    }
    return gymId;
  }

  private async findManagedMembership(tx: Prisma.TransactionClient, userId: string, actor: any) {
    const gymId = this.teamScope(actor, true);
    if (!gymId) throw new BadRequestException('Selecione uma academia para administrar a equipe');

    // Re-read the actor and all assignments of the target within the same
    // Serializable snapshot as the mutation, even for a no-op request.
    const currentActor = await this.currentCreationActor(tx, actor);
    if (this.teamScope(currentActor, true) !== gymId) {
      throw new ForbiddenException('Contexto de academia inconsistente');
    }
    const memberships = await tx.userRole.findMany({
      where: { userId, gymId },
      include: { role: true },
    });
    const teamMemberships = memberships.filter((membership) => isTeamRole(membership.role.name));
    if (teamMemberships.length === 0) {
      throw new NotFoundException('Membro da equipe não encontrado');
    }

    // Include inactive and otherwise hidden local assignments in the policy
    // check. A lower-role row must never conceal a protected assignment.
    if (memberships.some((membership) => !canAssignRole(
      currentActor.roles, membership.role.name, currentActor.isSuperAdmin,
    ))) {
      throw new ForbiddenException('Membro fora da sua autoridade de gestao');
    }
    if (teamMemberships.length !== 1 ||
        memberships.some((membership) => !isValidTenantRole(membership.role.name))) {
      throw new ConflictException('Vínculo de equipe ambíguo; regularização administrativa necessária');
    }
    // A distinct STUDENT assignment is legitimate and remains untouched.
    return { gymId, membership: teamMemberships[0], currentActor };
  }

  private rethrowMembershipConflict(error: unknown): never {
    if (error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2025', 'P2034', 'P2002'].includes(error.code)) {
      throw new ConflictException('Vínculo foi alterado; atualize a equipe e tente novamente');
    }
    throw error;
  }

  async updateMembershipStatus(userId: string, active: boolean, actor: any) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { gymId, membership } = await this.findManagedMembership(tx, userId, actor);
        if (membership.active === active) {
          return { userId, active, roleName: membership.role.name };
        }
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
          userId: actor.id,
          action: active ? 'USER_MEMBERSHIP_ENABLED' : 'USER_MEMBERSHIP_DISABLED',
          entity: 'UserRole',
          entityId: membership.id,
          previous: { active: membership.active, role: membership.role.name },
          next: { active, role: membership.role.name, targetUserId: userId },
        }, tx);
        return { userId, active, roleName: membership.role.name };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      this.rethrowMembershipConflict(error);
    }
  }

  async updateMembershipRole(userId: string, roleName: string, actor: any) {
    if (!EDITABLE_TEAM_ROLE_NAMES.includes(roleName)) {
      throw new BadRequestException('Role inválida para gestão de equipe');
    }
    try {
      return await this.prisma.$transaction(async (tx) => {
        const { gymId, membership, currentActor } = await this.findManagedMembership(tx, userId, actor);
        if (!canAssignRole(currentActor.roles, roleName, currentActor.isSuperAdmin)) {
          throw new ForbiddenException('Role não permitida para o usuário autenticado');
        }
        const role = await tx.role.findUnique({ where: { name: roleName as any } });
        if (!role) throw new NotFoundException('Role não encontrado');

        if (membership.roleId !== role.id) {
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
            userId: actor.id,
            action: 'USER_ROLE_CHANGED',
            entity: 'UserRole',
            entityId: membership.id,
            previous: { role: membership.role.name },
            next: { role: role.name, targetUserId: userId },
          }, tx);
        }
        return { userId, roleName: role.name, active: membership.active };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      this.rethrowMembershipConflict(error);
    }
  }

  async findAll(actor: any) {
    const gymId = this.teamScope(actor);
    try {
      return await this.prisma.$transaction(async (tx) => {
        const currentActor = await this.currentCreationActor(tx, actor);
        if (this.teamScope(currentActor) !== gymId) {
          throw new ForbiddenException('Contexto de academia inconsistente');
        }
        const isGlobal = gymId === null;
        const isManagerOnly = !isGlobal && !currentActor.isSuperAdmin &&
          currentActor.roles.includes('MANAGER') && !currentActor.roles.includes('OWNER');
        const roleNames = isManagerOnly ? ['RECEPTION', 'TRAINER'] : TEAM_ROLE_NAMES;

        const users = await tx.user.findMany({
          where: isGlobal ? undefined : {
            userRoles: {
              some: { gymId, role: { name: { in: roleNames as any } } },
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
              // Do not filter roles here: the authority check needs the complete
              // local set, including protected and inactive assignments.
              where: isGlobal ? undefined : { gymId },
              orderBy: { id: 'asc' },
              include: {
                role: {
                  include: { rolePermissions: { include: { permission: true } } },
                },
              },
            },
          },
          orderBy: [{ name: 'asc' }, { email: 'asc' }],
        });

        return users.flatMap((user) => {
          const scoped = isGlobal ? user.userRoles :
            user.userRoles.filter((membership) => membership.gymId === gymId);
          const staff = scoped.filter((membership) => membership.gymId !== null && isTeamRole(membership.role.name));
          const canAssignAll = scoped.every((membership) => canAssignRole(
            currentActor.roles, membership.role.name, currentActor.isSuperAdmin,
          ));
          if (!isGlobal && (staff.length === 0 || (isManagerOnly && !canAssignAll))) return [];
          const membership = staff.length === 1 ? staff[0] : null;
          const permissions = !isGlobal && user.active
            ? [...new Set(scoped.filter((item) => item.active && isValidTenantRole(item.role.name))
              .flatMap((item) => item.role.rolePermissions.map((entry) => entry.permission.name)))]
            : [];

          return [{
            id: user.id,
            email: user.email,
            name: user.name,
            phone: user.phone,
            accountActive: user.active,
            createdAt: user.createdAt,
            roleName: membership?.role.name ?? null,
            membershipActive: staff.some((item) => item.active),
            permissions,
            canManage: !isGlobal && membership !== null && canAssignAll &&
              scoped.every((item) => isValidTenantRole(item.role.name)),
          }];
        });
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      this.rethrowMembershipConflict(error);
    }
  }
}
