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
exports.PortalService = void 0;
const visible_exercise_video_1 = require("../exercises/visible-exercise-video");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../prisma/prisma.service");
const audit_service_1 = require("../../common/audit/audit.service");
let PortalService = class PortalService {
    prisma;
    audit;
    constructor(prisma, audit) {
        this.prisma = prisma;
        this.audit = audit;
    }
    async getStudentByUserId(userId, gymId) {
        if (!gymId) {
            throw new common_1.NotFoundException('Perfil de aluno não encontrado para este usuário');
        }
        const student = await this.prisma.student.findFirst({
            where: {
                userId,
                gymId,
            },
            include: { gym: true, user: true },
        });
        if (!student) {
            throw new common_1.NotFoundException('Perfil de aluno não encontrado para este usuário');
        }
        return student;
    }
    async getProfile(userId, gymId) {
        const s = await this.getStudentByUserId(userId, gymId);
        return {
            id: s.id,
            name: s.user ? s.user.name : null,
            email: s.user ? s.user.email : null,
            phone: s.user ? s.user.phone : null,
            gym: { id: s.gym.id, name: s.gym.name, slug: s.gym.slug, logoUrl: s.gym.logoUrl },
            status: s.status,
            enrollmentDate: s.enrollmentDate,
            goal: s.goal,
            level: s.level,
        };
    }
    async getWorkouts(userId, gymId) {
        const s = await this.getStudentByUserId(userId, gymId);
        const workouts = await this.prisma.workout.findMany({
            where: {
                studentId: s.id,
                student: { gymId: s.gymId, userId },
                status: { in: ['APPROVED', 'ACTIVE'] },
            },
            orderBy: { createdAt: 'desc' },
            include: {
                sessions: {
                    orderBy: { order: 'asc' },
                    include: {
                        exercises: {
                            orderBy: { order: 'asc' },
                            include: { exercise: true, equipment: true },
                        },
                    },
                },
            },
        });
        return workouts.map(visible_exercise_video_1.visibleWorkout);
    }
    async getWorkoutExecutions(userId, gymId) {
        const student = await this.getStudentByUserId(userId, gymId);
        return this.prisma.workoutExecution.findMany({
            where: { studentId: student.id, gymId: student.gymId },
            orderBy: { completedAt: 'desc' },
            take: 30,
            select: {
                id: true, workoutId: true, sessionId: true, sessionName: true,
                workoutGoal: true, completedSets: true, completedAt: true, source: true,
            },
        });
    }
    async completeWorkoutSession(userId, gymId, workoutId, sessionId, requestId) {
        const student = await this.getStudentByUserId(userId, gymId);
        if (!/^[A-Za-z0-9_-]{20,96}$/.test(requestId)) {
            throw new common_1.BadRequestException('Identificador de execução inválido');
        }
        const response = (row, replayed) => ({
            id: row.id, workoutId: row.workoutId, sessionId: row.sessionId,
            sessionName: row.sessionName, completedSets: row.completedSets,
            completedAt: row.completedAt, source: row.source, replayed,
        });
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                return await this.prisma.$transaction(async (tx) => {
                    const old = await tx.workoutExecution.findUnique({
                        where: { studentId_requestId: { studentId: student.id, requestId } },
                    });
                    if (old) {
                        if (old.workoutId !== workoutId || old.sessionId !== sessionId ||
                            old.gymId !== student.gymId) {
                            throw new common_1.ConflictException('Identificador já utilizado para outra sessão');
                        }
                        return response(old, true);
                    }
                    const activeStudent = await tx.student.findFirst({
                        where: { id: student.id, userId, gymId: student.gymId, status: 'ACTIVE' },
                        select: { id: true },
                    });
                    if (!activeStudent)
                        throw new common_1.BadRequestException('Matrícula inativa não permite concluir treino');
                    const workout = await tx.workout.findFirst({
                        where: {
                            id: workoutId, studentId: student.id,
                            student: { gymId: student.gymId, userId },
                            status: 'ACTIVE',
                            OR: [{ validUntil: null }, { validUntil: { gte: new Date() } }],
                        },
                        select: {
                            goal: true,
                            sessions: {
                                where: { id: sessionId },
                                select: {
                                    id: true, name: true,
                                    exercises: { select: { sets: true } },
                                },
                            },
                        },
                    });
                    const session = workout?.sessions[0];
                    if (!session)
                        throw new common_1.NotFoundException('Sessão ativa do aluno não encontrada');
                    if (!session.exercises.length || session.exercises.some((ex) => !Number.isInteger(ex.sets) || (ex.sets ?? 0) <= 0 || (ex.sets ?? 0) > 100)) {
                        throw new common_1.BadRequestException('Prescrição incompleta; peca revisão ao professor');
                    }
                    const completedSets = session.exercises.reduce((sum, ex) => sum + (ex.sets ?? 0), 0);
                    const saved = await tx.workoutExecution.create({
                        data: {
                            gymId: student.gymId, studentId: student.id,
                            workoutId, sessionId, sessionName: session.name,
                            workoutGoal: workout?.goal ?? null, completedSets, requestId,
                        },
                    });
                    await this.audit.record({
                        gymId: student.gymId, userId,
                        action: 'STUDENT_WORKOUT_SESSION_SELF_REPORTED',
                        entity: 'WorkoutExecution', entityId: saved.id,
                        next: { workoutId, sessionId, completedSets, source: 'STUDENT_SELF_REPORTED' },
                    }, tx);
                    return response(saved, false);
                }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
            }
            catch (error) {
                if (error?.code !== 'P2002' && error?.code !== 'P2034')
                    throw error;
                const existing = await this.prisma.workoutExecution.findUnique({
                    where: { studentId_requestId: { studentId: student.id, requestId } },
                });
                if (existing) {
                    if (existing.gymId !== student.gymId ||
                        existing.workoutId !== workoutId || existing.sessionId !== sessionId) {
                        throw new common_1.ConflictException('Identificador já utilizado para outra sessão');
                    }
                    return response(existing, true);
                }
                if (attempt === 2) {
                    throw new common_1.ConflictException('Execução concorrente; tente novamente com o mesmo identificador');
                }
            }
        }
        throw new common_1.ConflictException('Não foi possível registrar a execução');
    }
    async getAssessments(userId, gymId) {
        const s = await this.getStudentByUserId(userId, gymId);
        return this.prisma.assessment.findMany({
            where: {
                studentId: s.id,
                student: { gymId: s.gymId, userId },
            },
            orderBy: { createdAt: 'desc' },
        });
    }
    async getSchedules(userId, gymId) {
        const s = await this.getStudentByUserId(userId, gymId);
        return this.prisma.studentSchedule.findMany({
            where: {
                studentId: s.id,
                student: { gymId: s.gymId, userId },
                slot: { gymId: s.gymId },
            },
            orderBy: { date: 'desc' },
            take: 30,
            include: { slot: true },
        });
    }
    async getCommunicationPreferences(userId, gymId) {
        const s = await this.getStudentByUserId(userId, gymId);
        const existing = await this.prisma.communicationPreference.findUnique({
            where: { studentId: s.id },
        });
        return {
            studentId: s.id,
            consentComm: s.consentComm,
            configured: existing !== null,
            pushEnabled: existing?.pushEnabled ?? true,
            inAppEnabled: existing?.inAppEnabled ?? true,
            emailEnabled: existing?.emailEnabled ?? false,
            whatsappEnabled: existing?.whatsappEnabled ?? false,
            trainingReminders: existing?.trainingReminders ?? true,
            paymentReminders: existing?.paymentReminders ?? true,
            marketing: existing?.marketing ?? false,
        };
    }
    async updateCommunicationPreferences(userId, dto, gymId) {
        if (!gymId) {
            throw new common_1.NotFoundException('Perfil de aluno não encontrado para este usuário');
        }
        const fields = [
            'pushEnabled', 'inAppEnabled', 'emailEnabled', 'whatsappEnabled',
            'trainingReminders', 'paymentReminders', 'marketing',
        ];
        const changes = {};
        for (const key of fields) {
            if (typeof dto[key] === 'boolean') {
                changes[key] = dto[key];
            }
        }
        if (Object.keys(changes).length === 0) {
            throw new common_1.BadRequestException('Informe ao menos uma preferência para atualizar');
        }
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                return await this.prisma.$transaction(async (tx) => {
                    const s = await tx.student.findFirst({
                        where: { userId, gymId },
                        select: { id: true, gymId: true, consentComm: true },
                    });
                    if (!s) {
                        throw new common_1.NotFoundException('Perfil de aluno não encontrado para este usuário');
                    }
                    const previous = await tx.communicationPreference.findUnique({
                        where: { studentId: s.id },
                    });
                    const updated = await tx.communicationPreference.upsert({
                        where: { studentId: s.id },
                        create: {
                            studentId: s.id,
                            pushEnabled: true,
                            inAppEnabled: true,
                            emailEnabled: false,
                            whatsappEnabled: false,
                            trainingReminders: true,
                            paymentReminders: true,
                            marketing: false,
                            ...changes,
                        },
                        update: changes,
                    });
                    const previousValues = previous ? {
                        pushEnabled: previous.pushEnabled,
                        inAppEnabled: previous.inAppEnabled,
                        emailEnabled: previous.emailEnabled,
                        whatsappEnabled: previous.whatsappEnabled,
                        trainingReminders: previous.trainingReminders,
                        paymentReminders: previous.paymentReminders,
                        marketing: previous.marketing,
                    } : null;
                    await this.audit.record({
                        gymId: s.gymId,
                        userId,
                        action: 'STUDENT_COMMUNICATION_PREFERENCES_UPDATED',
                        entity: 'CommunicationPreference',
                        entityId: updated.id,
                        previous: previousValues,
                        next: {
                            pushEnabled: updated.pushEnabled,
                            inAppEnabled: updated.inAppEnabled,
                            emailEnabled: updated.emailEnabled,
                            whatsappEnabled: updated.whatsappEnabled,
                            trainingReminders: updated.trainingReminders,
                            paymentReminders: updated.paymentReminders,
                            marketing: updated.marketing,
                        },
                    }, tx);
                    return {
                        studentId: s.id,
                        consentComm: s.consentComm,
                        configured: true,
                        pushEnabled: updated.pushEnabled,
                        inAppEnabled: updated.inAppEnabled,
                        emailEnabled: updated.emailEnabled,
                        whatsappEnabled: updated.whatsappEnabled,
                        trainingReminders: updated.trainingReminders,
                        paymentReminders: updated.paymentReminders,
                        marketing: updated.marketing,
                    };
                }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
            }
            catch (error) {
                if (error?.code === 'P2034' || error?.code === 'P2002') {
                    if (attempt < 2)
                        continue;
                    throw new common_1.ConflictException('Preferências alteradas em outra operação; tente novamente');
                }
                throw error;
            }
        }
        throw new common_1.ConflictException('Preferências alteradas em outra operação; tente novamente');
    }
    async getCharges(userId, gymId) {
        const s = await this.getStudentByUserId(userId, gymId);
        return this.prisma.charge.findMany({
            where: {
                studentId: s.id,
                gymId: s.gymId,
                student: { userId },
            },
            orderBy: { dueDate: 'desc' },
            take: 30,
        });
    }
    async checkIn(userId, gymId) {
        const s = await this.getStudentByUserId(userId, gymId);
        if (s.status !== 'ACTIVE') {
            throw new common_1.BadRequestException('Matrícula inativa não permite check-in');
        }
        const now = new Date();
        const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const endOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);
        try {
            return await this.prisma.$transaction(async (tx) => {
                const booking = await tx.studentSchedule.findFirst({
                    where: {
                        studentId: s.id,
                        student: { gymId: s.gymId, userId, status: 'ACTIVE' },
                        slot: { gymId: s.gymId },
                        status: 'SCHEDULED',
                        date: { gte: startOfDay, lte: endOfDay },
                    },
                    include: { slot: true },
                });
                if (!booking) {
                    throw new common_1.BadRequestException('Nenhum agendamento para hoje');
                }
                const updated = await tx.studentSchedule.update({
                    where: {
                        id: booking.id,
                        studentId: s.id,
                        status: 'SCHEDULED',
                        student: { gymId: s.gymId, userId, status: 'ACTIVE' },
                        slot: { gymId: s.gymId },
                    },
                    data: { status: 'CHECKED_IN', checkedInAt: new Date() },
                    include: { slot: true },
                });
                await this.audit.record({
                    gymId: s.gymId,
                    userId,
                    action: 'STUDENT_SELF_CHECK_IN',
                    entity: 'StudentSchedule',
                    entityId: updated.id,
                    previous: { status: 'SCHEDULED' },
                    next: { status: updated.status, checkedInAt: updated.checkedInAt },
                }, tx);
                return updated;
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (error?.code === 'P2025' || error?.code === 'P2034') {
                throw new common_1.BadRequestException('Agendamento não pode receber check-in; atualize sua agenda');
            }
            throw error;
        }
    }
};
exports.PortalService = PortalService;
exports.PortalService = PortalService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService, audit_service_1.AuditService])
], PortalService);
//# sourceMappingURL=portal.service.js.map