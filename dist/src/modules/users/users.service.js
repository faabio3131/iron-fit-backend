"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.UsersService = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../prisma/prisma.service");
const client_1 = require("@prisma/client");
const audit_service_1 = require("../../common/audit/audit.service");
const bcrypt = require("bcrypt");
const crypto_1 = require("crypto");
const auth_security_1 = require("../auth/auth-security");
const auth_service_1 = require("../auth/auth.service");
const rbac_policy_1 = require("../../common/security/rbac-policy");
let UsersService = class UsersService {
    prisma;
    authService;
    audit;
    constructor(prisma, authService) {
        this.prisma = prisma;
        this.authService = authService;
        this.audit = new audit_service_1.AuditService(prisma);
    }
    async create(dto, actor) {
        if ((0, auth_security_1.passwordPolicyViolations)(dto.password).length > 0) {
            throw new common_1.BadRequestException('Senha deve ter 12-128 caracteres com maiúscula, minúscula, número e símbolo');
        }
        const existingUser = await this.prisma.user.findUnique({
            where: { email: dto.email },
        });
        if (existingUser) {
            throw new common_1.ConflictException('Email já cadastrado');
        }
        let role = null;
        let assignmentGymId;
        if (dto.roleName || dto.gymId) {
            if (!dto.roleName) {
                throw new common_1.BadRequestException('Role obrigatória para vínculo com academia');
            }
            if (!(0, rbac_policy_1.canAssignRole)(actor.roles ?? [], dto.roleName, actor.isSuperAdmin === true)) {
                throw new common_1.ForbiddenException('Role não permitida para o usuário autenticado');
            }
            try {
                assignmentGymId = (0, rbac_policy_1.resolveAssignmentGymId)({
                    actorGymId: actor.activeGymId ?? actor.gymId,
                    requestedGymId: dto.gymId,
                    targetRole: dto.roleName,
                    isSuperAdmin: actor.isSuperAdmin === true,
                });
            }
            catch {
                throw new common_1.ForbiddenException('Tenant não permitido para atribuição');
            }
            if (assignmentGymId) {
                const gym = await this.prisma.gym.findFirst({
                    where: { id: assignmentGymId, active: true },
                });
                if (!gym) {
                    throw new common_1.NotFoundException('Academia não encontrada');
                }
            }
            role = await this.prisma.role.findUnique({
                where: { name: dto.roleName },
            });
            if (!role) {
                throw new common_1.NotFoundException('Role não encontrado');
            }
        }
        const passwordHash = await bcrypt.hash(dto.password, 10);
        const user = await this.prisma.user.create({
            data: {
                email: dto.email,
                name: dto.name,
                phone: dto.phone,
                passwordHash,
            },
        });
        await this.audit.record({
            gymId: assignmentGymId ?? actor.activeGymId ?? actor.gymId ?? null,
            userId: actor.id ?? null,
            action: 'USER_CREATED',
            entity: 'User',
            entityId: user.id,
            next: { active: user.active },
        });
        if (role) {
            const userRole = await this.prisma.userRole.create({
                data: {
                    userId: user.id,
                    roleId: role.id,
                    gymId: assignmentGymId ?? null,
                    assignedBy: actor.id,
                },
            });
            await this.audit.record({
                gymId: assignmentGymId ?? null,
                userId: actor.id ?? null,
                action: 'USER_ROLE_ASSIGNED',
                entity: 'UserRole',
                entityId: userRole.id,
                next: {
                    targetUserId: user.id,
                    role: role.name,
                    gymId: assignmentGymId ?? null,
                },
            });
        }
        return {
            id: user.id,
            email: user.email,
            name: user.name,
        };
    }
    async invite(dto, actor) {
        const normalizedEmail = dto.email.trim().toLowerCase();
        const temporaryPassword = `${(0, crypto_1.randomBytes)(24).toString('base64url')}Aa1!`;
        const user = await this.create({
            email: normalizedEmail,
            name: dto.name.trim(),
            phone: dto.phone?.trim() || undefined,
            gymId: dto.gymId,
            roleName: dto.roleName,
            password: temporaryPassword,
        }, actor);
        await this.authService.requestPasswordReset(normalizedEmail);
        await this.audit.record({
            gymId: dto.gymId ?? actor.activeGymId ?? actor.gymId ?? null,
            userId: actor.id ?? null,
            action: 'USER_INVITE_REQUESTED',
            entity: 'User',
            entityId: user.id,
            next: {
                targetUserId: user.id,
                role: dto.roleName,
                delivery: 'PASSWORD_SETUP_EMAIL',
            },
        });
        return {
            ...user,
            invitation: {
                accepted: true,
                delivery: 'PASSWORD_SETUP_EMAIL',
            },
        };
    }
    async findManagedMembership(userId, actor) {
        const gymId = actor.activeGymId ?? actor.gymId;
        if (!gymId) {
            throw new common_1.BadRequestException('Selecione uma academia para administrar a equipe');
        }
        const membership = await this.prisma.userRole.findFirst({
            where: { userId, gymId },
            include: { role: true, user: true },
        });
        if (!membership) {
            throw new common_1.NotFoundException('Membro da equipe não encontrado');
        }
        if (!(0, rbac_policy_1.canAssignRole)(actor.roles ?? [], membership.role.name, actor.isSuperAdmin === true)) {
            throw new common_1.ForbiddenException('Membro fora da sua autoridade de gestao');
        }
        return { gymId, membership };
    }
    async updateMembershipStatus(userId, active, actor) {
        const { gymId, membership } = await this.findManagedMembership(userId, actor);
        if (membership.active === active) {
            return { userId, active, roleName: membership.role.name };
        }
        try {
            await this.prisma.$transaction(async (tx) => {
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
                            deviceName: (0, auth_security_1.refreshSessionName)(gymId),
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
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (error instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                (error.code === 'P2025' || error.code === 'P2034')) {
                throw new common_1.ConflictException('Vínculo foi alterado; atualize a equipe e tente novamente');
            }
            throw error;
        }
        return { userId, active, roleName: membership.role.name };
    }
    async updateMembershipRole(userId, roleName, actor) {
        const { gymId, membership } = await this.findManagedMembership(userId, actor);
        if (!(0, rbac_policy_1.canAssignRole)(actor.roles ?? [], roleName, actor.isSuperAdmin === true)) {
            throw new common_1.ForbiddenException('Role não permitida para o usuário autenticado');
        }
        const role = await this.prisma.role.findUnique({ where: { name: roleName } });
        if (!role) {
            throw new common_1.NotFoundException('Role não encontrado');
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
                }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
            }
            catch (error) {
                if (error instanceof client_1.Prisma.PrismaClientKnownRequestError &&
                    (error.code === 'P2025' || error.code === 'P2034')) {
                    throw new common_1.ConflictException('Vínculo foi alterado; atualize a equipe e tente novamente');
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
    async findAll(actor) {
        const isGlobalSuperAdmin = actor.isSuperAdmin === true && actor.scope === 'global';
        const activeGymId = actor.activeGymId ?? actor.gymId;
        const isManagerOnly = !isGlobalSuperAdmin &&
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
                            role: { name: { in: roleNames } },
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
                        ? { role: { name: { in: roleNames } } }
                        : { gymId: activeGymId, role: { name: { in: roleNames } } },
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
                    ? (0, rbac_policy_1.canAssignRole)(actor.roles ?? [], roleName, actor.isSuperAdmin === true)
                    : false,
            };
        });
    }
};
exports.UsersService = UsersService;
exports.UsersService = UsersService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        auth_service_1.AuthService])
], UsersService);
//# sourceMappingURL=users.service.js.map