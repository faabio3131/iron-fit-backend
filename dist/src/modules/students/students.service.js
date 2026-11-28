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
exports.StudentsService = void 0;
const cpf_1 = require("../../common/security/cpf");
const public_user_select_1 = require("../../common/security/public-user-select");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../prisma/prisma.service");
const audit_service_1 = require("../../common/audit/audit.service");
const bcrypt = require("bcrypt");
const node_crypto_1 = require("node:crypto");
const auth_security_1 = require("../auth/auth-security");
const tenant_product_entitlements_service_1 = require("../product-entitlements/tenant-product-entitlements.service");
const STUDENT_ONBOARDING_SESSION = 'STUDENT_ONBOARDING';
const INVITE_TTL_MS = 24 * 60 * 60 * 1000;
const ACCESS_INVITE_REISSUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TRIAL_STUDENT_LIMIT_FEATURE = 'commercial.trial_students_max';
const PAID_STUDENT_LIMIT_FEATURE = 'commercial.students_max';
const METERED_PAID_PLANS = new Set(['IRON_START', 'IRON_GROWTH', 'IRON_SCALE', 'IRON_ENTERPRISE']);
const SERIALIZABLE_ATTEMPTS = 3;
let StudentsService = class StudentsService {
    prisma;
    audit;
    entitlements;
    constructor(prisma, audit, entitlements) {
        this.prisma = prisma;
        this.audit = audit;
        this.entitlements = entitlements;
    }
    async activeStudentLimit(gymId) {
        const now = new Date();
        const active = await this.prisma.tenantProductSubscription.findFirst({
            where: {
                gymId, status: 'ACTIVE', effectiveFrom: { lte: now },
                OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }],
            },
            include: { planVersion: { include: { productPlan: true } } },
            orderBy: { effectiveFrom: 'desc' },
        });
        if (METERED_PAID_PLANS.has(active?.planVersion?.productPlan?.code ?? '')) {
            const paid = await this.entitlements.resolveFeature(gymId, PAID_STUDENT_LIMIT_FEATURE);
            if (paid.kind !== 'LIMIT' || paid.source !== 'PLAN_ENTITLEMENT' ||
                typeof paid.value !== 'number' || !Number.isSafeInteger(paid.value) ||
                paid.value < 1) {
                throw new common_1.ServiceUnavailableException('Limite de alunos do plano não configurado');
            }
            return { max: paid.value, isTrial: false };
        }
        const provisioning = await this.prisma.commercialTrialProvisioning.findFirst({
            where: {
                gymId,
                trialEndsAt: { gt: now },
            },
            orderBy: { createdAt: 'desc' },
            select: { subscriptionId: true },
        });
        if (!provisioning)
            return null;
        const subscription = await this.prisma.tenantProductSubscription.findFirst({
            where: {
                id: provisioning.subscriptionId,
                gymId,
                status: 'ACTIVE',
                effectiveFrom: { lte: now },
                effectiveUntil: { gt: now },
            },
            select: { id: true },
        });
        if (!subscription)
            return null;
        const resolution = await this.entitlements.resolveFeature(gymId, TRIAL_STUDENT_LIMIT_FEATURE);
        if (resolution.kind !== 'LIMIT' ||
            typeof resolution.value !== 'number' ||
            !Number.isInteger(resolution.value) ||
            resolution.value < 1) {
            throw new common_1.ServiceUnavailableException('Limite de alunos do trial não configurado');
        }
        return { max: resolution.value, isTrial: true };
    }
    retryable(error) {
        return (error instanceof client_1.Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2034');
    }
    async create(dto, userGymId, actorUserId) {
        if (!userGymId) {
            throw new common_1.BadRequestException('Tenant ativo obrigatório');
        }
        if (dto.gymId && dto.gymId !== userGymId) {
            throw new common_1.NotFoundException('Academia não encontrada');
        }
        const cpf = (0, cpf_1.normalizeCpf)(dto.cpf);
        const gym = await this.prisma.gym.findFirst({
            where: { id: userGymId, active: true },
        });
        if (!gym) {
            throw new common_1.NotFoundException('Academia não encontrada');
        }
        const existingStudent = await this.prisma.student.findFirst({
            where: {
                gymId: userGymId,
                user: { email: dto.email },
            },
            include: { user: { select: public_user_select_1.publicUserSelect } },
        });
        if (existingStudent) {
            throw new common_1.ConflictException('Aluno já cadastrado nesta academia');
        }
        const existingUser = await this.prisma.user.findUnique({
            where: { email: dto.email },
        });
        const studentRole = await this.prisma.role.findUnique({
            where: { name: 'STUDENT' },
        });
        if (!studentRole) {
            throw new common_1.NotFoundException('Role de aluno não encontrada');
        }
        const studentLimit = await this.activeStudentLimit(userGymId);
        for (let attempt = 1; attempt <= SERIALIZABLE_ATTEMPTS; attempt += 1) {
            let onboardingToken = null;
            let onboardingExpiresAt = null;
            try {
                const student = await this.prisma.$transaction(async (tx) => {
                    if (studentLimit !== null) {
                        const currentStudents = await tx.student.count({
                            where: {
                                gymId: userGymId,
                                status: { not: 'CANCELED' },
                            },
                        });
                        if (currentStudents >= studentLimit.max) {
                            throw new common_1.ConflictException(studentLimit.isTrial
                                ? `Trial limitado a ${studentLimit.max} alunos`
                                : `Plano limitado a ${studentLimit.max} alunos ativos`);
                        }
                    }
                    let user = existingUser;
                    if (!user) {
                        const provisionalSecret = (0, node_crypto_1.randomBytes)(48).toString('base64url');
                        const passwordHash = await bcrypt.hash(provisionalSecret, 12);
                        user = await tx.user.create({
                            data: {
                                email: dto.email,
                                name: dto.name,
                                phone: dto.phone,
                                passwordHash,
                                active: false,
                            },
                        });
                    }
                    const existingRole = await tx.userRole.findFirst({
                        where: {
                            userId: user.id,
                            roleId: studentRole.id,
                            gymId: userGymId,
                        },
                    });
                    if (!existingRole) {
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
                        include: { user: { select: public_user_select_1.publicUserSelect } },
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
                        onboardingToken = (0, node_crypto_1.randomBytes)(32).toString('base64url');
                        const tokenHash = (0, node_crypto_1.createHash)('sha256')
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
                }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
                return {
                    id: student.id,
                    name: student.user.name,
                    email: student.user.email,
                    phone: student.user.phone,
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
            }
            catch (error) {
                if (this.retryable(error) && attempt < SERIALIZABLE_ATTEMPTS)
                    continue;
                if (error instanceof client_1.Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                    throw new common_1.ConflictException('Cadastro já existente para estes dados');
                }
                throw error;
            }
        }
        throw new common_1.ConflictException('Falha de concorrência ao cadastrar aluno');
    }
    async reissueAccessInvite(studentId, userGymId, actorUserId) {
        if (!userGymId)
            throw new common_1.NotFoundException('Academia não encontrada');
        const student = await this.prisma.student.findFirst({
            where: { id: studentId, gymId: userGymId },
            include: { user: { select: { id: true, active: true, email: true } } },
        });
        if (!student?.user)
            throw new common_1.NotFoundException('Aluno não encontrado nesta academia');
        if (student.user.active) {
            throw new common_1.ConflictException('O aluno já ativou o acesso. Para trocar a senha, use "Esqueci minha senha" no login.');
        }
        const token = (0, node_crypto_1.randomBytes)(32).toString('base64url');
        const tokenHash = (0, node_crypto_1.createHash)('sha256').update(token).digest('hex');
        const expiresAt = new Date(Date.now() + ACCESS_INVITE_REISSUE_TTL_MS);
        await this.prisma.$transaction(async (tx) => {
            await tx.session.updateMany({
                where: { userId: student.user.id, deviceName: STUDENT_ONBOARDING_SESSION, revokedAt: null },
                data: { revokedAt: new Date() },
            });
            await tx.session.create({
                data: { userId: student.user.id, refreshTokenHash: tokenHash, deviceName: STUDENT_ONBOARDING_SESSION, expiresAt },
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
    async acceptInvite(dto) {
        if ((0, auth_security_1.passwordPolicyViolations)(dto.password).length > 0) {
            throw new common_1.BadRequestException('Senha deve ter 12-128 caracteres com maiúscula, minúscula, número e símbolo');
        }
        const tokenHash = (0, node_crypto_1.createHash)('sha256').update(dto.token).digest('hex');
        const now = new Date();
        const invite = await this.prisma.session.findFirst({
            where: {
                refreshTokenHash: tokenHash,
                deviceName: STUDENT_ONBOARDING_SESSION,
                revokedAt: null,
                expiresAt: { gt: now },
            },
            include: { user: { select: public_user_select_1.publicUserSelect } },
        });
        if (!invite) {
            throw new common_1.UnauthorizedException('Convite inválido ou expirado');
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
                throw new common_1.UnauthorizedException('Convite inválido ou expirado');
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
    async findAll(gymId, canReadCpf = false) {
        const students = await this.prisma.student.findMany({
            where: { gymId },
            include: { user: { select: public_user_select_1.publicUserSelect } },
            orderBy: { enrollmentDate: 'desc' },
        });
        return students.map((s) => ({
            id: s.id,
            name: s.user.name,
            email: s.user.email,
            phone: s.user.phone,
            cpf: canReadCpf ? s.cpf : null,
            photoUrl: s.photoUrl,
            birthDate: s.birthDate,
            status: s.status,
            enrollmentDate: s.enrollmentDate,
        }));
    }
    async findOne(id, gymId, canReadCpf = false) {
        const student = await this.prisma.student.findFirst({
            where: { id, gymId },
            include: { user: { select: public_user_select_1.publicUserSelect } },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        return {
            id: student.id,
            name: student.user.name,
            email: student.user.email,
            phone: student.user.phone,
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
    async getWorkoutExecutions(studentId, gymId) {
        if (!gymId)
            throw new common_1.NotFoundException('Aluno não encontrado');
        const student = await this.prisma.student.findFirst({
            where: { id: studentId, gymId },
            select: { id: true },
        });
        if (!student)
            throw new common_1.NotFoundException('Aluno não encontrado');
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
    async updateConsents(id, dto, gymId, actorUserId) {
        if (!gymId) {
            throw new common_1.BadRequestException('Tenant ativo obrigatório');
        }
        const changes = {
            ...(typeof dto.consentHealth === 'boolean' ? { consentHealth: dto.consentHealth } : {}),
            ...(typeof dto.consentComm === 'boolean' ? { consentComm: dto.consentComm } : {}),
            ...(typeof dto.consentBiometry === 'boolean' ? { consentBiometry: dto.consentBiometry } : {}),
        };
        if (Object.keys(changes).length === 0) {
            throw new common_1.BadRequestException('Informe um consentimento para atualizar');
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
                        throw new common_1.NotFoundException('Aluno não encontrado');
                    }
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
                }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
            }
            catch (error) {
                if (this.retryable(error) && attempt < SERIALIZABLE_ATTEMPTS)
                    continue;
                if (error instanceof client_1.Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
                    throw new common_1.NotFoundException('Aluno não encontrado');
                }
                throw error;
            }
        }
        throw new common_1.ConflictException('Falha de concorrência ao atualizar consentimentos');
    }
};
exports.StudentsService = StudentsService;
exports.StudentsService = StudentsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService,
        audit_service_1.AuditService,
        tenant_product_entitlements_service_1.TenantProductEntitlementsService])
], StudentsService);
//# sourceMappingURL=students.service.js.map