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
exports.WorkoutsService = void 0;
const visible_exercise_video_1 = require("../exercises/visible-exercise-video");
const workout_templates_1 = require("./workout-templates");
const public_user_select_1 = require("../../common/security/public-user-select");
const client_1 = require("@prisma/client");
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../prisma/prisma.service");
const audit_service_1 = require("../../common/audit/audit.service");
const equipment_exercise_mapping_1 = require("../../common/equipment/equipment-exercise-mapping");
let WorkoutsService = class WorkoutsService {
    prisma;
    audit;
    constructor(prisma) {
        this.prisma = prisma;
        this.audit = new audit_service_1.AuditService(prisma);
    }
    requireGymId(userGymId) {
        if (!userGymId) {
            throw new common_1.BadRequestException('Tenant ativo obrigatório');
        }
        return userGymId;
    }
    async templates(userGymId) {
        const gymId = this.requireGymId(userGymId);
        const gym = await this.prisma.gym.findFirst({ where: { id: gymId, active: true } });
        if (!gym)
            throw new common_1.NotFoundException('Academia não encontrada');
        const names = [...new Set(workout_templates_1.WORKOUT_TEMPLATES.flatMap(template => template.sessions.flatMap(session => session.exercises.map(exercise => exercise.name))))];
        const [library, inventory] = await Promise.all([
            this.prisma.exercise.findMany({ where: { name: { in: names } }, select: { id: true, name: true } }),
            this.prisma.equipment.findMany({ where: { gymId, active: true, operationalStatus: 'OPERATIONAL', catalogItem: { active: true } }, include: { catalogItem: true }, orderBy: { name: 'asc' } }),
        ]);
        return workout_templates_1.WORKOUT_TEMPLATES.map(template => {
            const missingExercises = [], missingEquipment = [];
            const sessions = template.sessions.map((session, index) => ({ name: session.name, order: index + 1, exercises: session.exercises.flatMap((reference, exerciseIndex) => {
                    const exercise = library.find(row => row.name === reference.name);
                    if (!exercise) {
                        missingExercises.push(reference.name);
                        return [];
                    }
                    const equipment = reference.bodyweight ? null : inventory.find(item => { const mapping = (0, equipment_exercise_mapping_1.findEquipmentExerciseMapping)(item.catalogItem?.metadata, exercise.id, exercise.name); return mapping && mapping.compatibility !== 'OPTIONAL'; });
                    if (!reference.bodyweight && !equipment) {
                        missingEquipment.push(reference.name);
                        return [];
                    }
                    return [{ exerciseId: exercise.id, ...(equipment ? { equipmentId: equipment.id } : {}), order: exerciseIndex + 1, sets: reference.sets ?? 3, reps: reference.reps ?? '10–12', restSeconds: reference.restSeconds ?? 60 }];
                }) }));
            return { id: template.id, name: template.name, version: 1, goal: template.goal, level: template.level, weeklyFrequency: template.weeklyFrequency,
                notes: 'Modelo inicial: revisar avaliação, restrições, carga, séries e aparelhos antes de aprovar para o aluno.',
                status: 'DRAFT', createdByAI: false, requiresHumanReview: true,
                ready: missingExercises.length === 0 && missingEquipment.length === 0, missingExercises, missingEquipment, sessions };
        });
    }
    async findAll(userGymId) {
        const gymId = this.requireGymId(userGymId);
        const workouts = await this.prisma.workout.findMany({
            where: { student: { gymId } },
            orderBy: { createdAt: 'desc' },
            include: {
                student: { include: { user: { select: public_user_select_1.publicUserSelect } } },
                sessions: {
                    include: {
                        exercises: { include: { exercise: true, equipment: true } },
                    },
                },
            },
        });
        return workouts.map(visible_exercise_video_1.visibleWorkout);
    }
    async create(dto, userGymId, actorUserId, options = {}) {
        const gymId = this.requireGymId(userGymId);
        const student = await this.prisma.student.findFirst({
            where: {
                id: dto.studentId,
                gymId,
            },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        if (dto.assessmentId) {
            const assessment = await this.prisma.assessment.findFirst({
                where: {
                    id: dto.assessmentId,
                    studentId: dto.studentId,
                    student: { gymId },
                },
            });
            if (!assessment) {
                throw new common_1.NotFoundException('Avaliação não encontrada');
            }
        }
        const sessions = dto.sessions || [];
        const exerciseIds = [
            ...new Set(sessions.flatMap((session) => (session.exercises || []).map((exercise) => exercise.exerciseId))),
        ];
        const equipmentIds = [
            ...new Set(sessions.flatMap((session) => (session.exercises || [])
                .map((exercise) => exercise.equipmentId)
                .filter((id) => Boolean(id)))),
        ];
        const exercises = exerciseIds.length > 0
            ? await this.prisma.exercise.findMany({
                where: { id: { in: exerciseIds } },
                select: { id: true, name: true },
            })
            : [];
        if (exercises.length !== exerciseIds.length) {
            throw new common_1.NotFoundException('Exercício não encontrado');
        }
        const exerciseById = new Map(exercises.map((exercise) => [exercise.id, exercise]));
        if (equipmentIds.length > 0) {
            const [scopedEquipment, canonicalCatalog] = await Promise.all([
                this.prisma.equipment.findMany({
                    where: { id: { in: equipmentIds }, gymId, active: true, operationalStatus: 'OPERATIONAL' },
                    select: {
                        id: true,
                        catalogItemId: true,
                        catalogItem: {
                            select: {
                                id: true,
                                active: true,
                                metadata: true,
                            },
                        },
                    },
                }),
                this.prisma.equipmentCatalogItem.findMany({
                    where: { active: true },
                    select: { id: true, metadata: true },
                }),
            ]);
            if (scopedEquipment.length !== equipmentIds.length) {
                throw new common_1.NotFoundException('Equipamento não encontrado');
            }
            const equipmentById = new Map(scopedEquipment.map((equipment) => [equipment.id, equipment]));
            const compatibleCatalogByExercise = new Map();
            for (const exercise of exercises) {
                const compatibleCatalogIds = new Set(canonicalCatalog
                    .filter((item) => Boolean((0, equipment_exercise_mapping_1.findEquipmentExerciseMapping)(item.metadata, exercise.id, exercise.name)))
                    .map((item) => item.id));
                compatibleCatalogByExercise.set(exercise.id, compatibleCatalogIds);
            }
            for (const session of sessions) {
                for (const workoutExercise of session.exercises || []) {
                    if (!workoutExercise.equipmentId)
                        continue;
                    const equipment = equipmentById.get(workoutExercise.equipmentId);
                    const exercise = exerciseById.get(workoutExercise.exerciseId);
                    if (!equipment || !exercise) {
                        throw new common_1.NotFoundException('Exercício ou equipamento não encontrado');
                    }
                    if (!equipment.catalogItemId) {
                        continue;
                    }
                    if (!equipment.catalogItem?.active) {
                        throw new common_1.BadRequestException('Capacidade canonica do equipamento esta inativa');
                    }
                    const knownCompatibleCatalog = compatibleCatalogByExercise.get(exercise.id) ?? new Set();
                    if (knownCompatibleCatalog.size > 0 &&
                        !knownCompatibleCatalog.has(equipment.catalogItemId)) {
                        throw new common_1.BadRequestException(`Equipamento incompatível com o exercício ${exercise.name}`);
                    }
                }
            }
        }
        const createdByAI = options.createdByAI === true;
        const status = options.status ?? 'DRAFT';
        if (createdByAI && status !== 'PENDING_REVIEW') {
            throw new common_1.BadRequestException('Treino criado por IA deve iniciar em PENDING_REVIEW');
        }
        if (!createdByAI && status !== 'DRAFT') {
            throw new common_1.BadRequestException('Fluxo humano de criação deve iniciar em DRAFT');
        }
        const workout = await this.prisma.workout.create({
            data: {
                studentId: dto.studentId,
                assessmentId: dto.assessmentId,
                goal: dto.goal,
                level: dto.level,
                weeklyFrequency: dto.weeklyFrequency,
                startDate: dto.startDate ? new Date(dto.startDate) : null,
                validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
                notes: dto.notes,
                createdByAI,
                approvedById: null,
                status,
                sessions: {
                    create: sessions.map((s, si) => ({
                        name: s.name,
                        sessionType: s.sessionType,
                        order: s.order ?? si + 1,
                        estimatedMinutes: s.estimatedMinutes,
                        exercises: {
                            create: (s.exercises || []).map((e, ei) => ({
                                exerciseId: e.exerciseId,
                                equipmentId: e.equipmentId,
                                order: e.order ?? ei + 1,
                                sets: e.sets,
                                reps: e.reps,
                                restSeconds: e.restSeconds,
                                suggestedLoad: e.suggestedLoad,
                                notes: e.notes,
                            })),
                        },
                    })),
                },
            },
            include: {
                sessions: {
                    include: {
                        exercises: {
                            include: { exercise: true, equipment: true },
                        },
                    },
                },
            },
        });
        await this.audit.record({
            gymId,
            userId: actorUserId ?? null,
            action: createdByAI ? 'AI_WORKOUT_CANDIDATE_CREATED' : 'WORKOUT_CREATED',
            entity: 'Workout',
            entityId: workout.id,
            next: {
                studentId: workout.studentId,
                assessmentId: workout.assessmentId,
                status: workout.status,
                createdByAI: workout.createdByAI,
                approvedById: workout.approvedById,
                weeklyFrequency: workout.weeklyFrequency,
                provenanceRequestId: options.provenanceRequestId ?? null,
            },
        });
        return (0, visible_exercise_video_1.visibleWorkout)(workout);
    }
    async createAiCandidate(dto, userGymId, actorUserId, provenanceRequestId) {
        if (!provenanceRequestId?.trim()) {
            throw new common_1.BadRequestException('Candidato AI exige requestId de proveniência');
        }
        return this.create(dto, userGymId, actorUserId, {
            createdByAI: true,
            status: 'PENDING_REVIEW',
            provenanceRequestId,
        });
    }
    async findAllByStudent(studentId, userGymId) {
        const gymId = this.requireGymId(userGymId);
        const student = await this.prisma.student.findFirst({
            where: {
                id: studentId,
                gymId,
            },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        const workouts = await this.prisma.workout.findMany({
            where: { studentId },
            orderBy: { createdAt: 'desc' },
            include: {
                sessions: {
                    include: {
                        exercises: { include: { exercise: true } },
                    },
                },
            },
        });
        return workouts.map(visible_exercise_video_1.visibleWorkout);
    }
    async findOne(id, userGymId) {
        const gymId = this.requireGymId(userGymId);
        const workout = await this.prisma.workout.findUnique({
            where: { id },
            include: {
                student: true,
                sessions: {
                    include: {
                        exercises: { include: { exercise: true, equipment: true } },
                    },
                },
            },
        });
        if (!workout || workout.student.gymId !== gymId) {
            throw new common_1.NotFoundException('Treino não encontrado');
        }
        return (0, visible_exercise_video_1.visibleWorkout)(workout);
    }
    async updateStatus(id, status, userId, userGymId) {
        const gymId = this.requireGymId(userGymId);
        const workout = await this.prisma.workout.findUnique({
            where: { id },
            include: { student: true },
        });
        if (!workout || workout.student.gymId !== gymId) {
            throw new common_1.NotFoundException('Treino não encontrado');
        }
        const allowed = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'EXPIRED'];
        if (!allowed.includes(status)) {
            throw new common_1.BadRequestException('Status inválido');
        }
        const transitions = {
            DRAFT: ['APPROVED', 'EXPIRED'],
            PENDING_REVIEW: ['APPROVED', 'EXPIRED'],
            APPROVED: ['ACTIVE', 'EXPIRED'],
            ACTIVE: ['EXPIRED'],
            EXPIRED: [],
        };
        const nextAllowed = transitions[workout.status] ?? [];
        if (!nextAllowed.includes(status)) {
            throw new common_1.BadRequestException(`Transição de treino inválida: ${workout.status} -> ${status}`);
        }
        if (status === 'ACTIVE' && !workout.approvedById) {
            throw new common_1.BadRequestException('Treino sem revisor humano registrado');
        }
        const data = { status };
        if (status === 'APPROVED') {
            data.approvedById = userId;
        }
        try {
            return await this.prisma.$transaction(async (tx) => {
                const updated = await tx.workout.update({
                    where: { id, status: workout.status },
                    data,
                });
                await this.audit.record({
                    gymId,
                    userId,
                    action: 'WORKOUT_STATUS_UPDATED',
                    entity: 'Workout',
                    entityId: id,
                    previous: {
                        status: workout.status,
                        approvedById: workout.approvedById,
                    },
                    next: {
                        status: updated.status,
                        approvedById: updated.approvedById,
                    },
                }, tx);
                return updated;
            }, { isolationLevel: client_1.Prisma.TransactionIsolationLevel.Serializable });
        }
        catch (error) {
            if (error && typeof error === 'object' && 'code' in error &&
                (error.code === 'P2025' || error.code === 'P2034')) {
                throw new common_1.ConflictException('Treino foi alterado por outra operação; atualize antes de continuar');
            }
            throw error;
        }
    }
};
exports.WorkoutsService = WorkoutsService;
exports.WorkoutsService = WorkoutsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], WorkoutsService);
//# sourceMappingURL=workouts.service.js.map