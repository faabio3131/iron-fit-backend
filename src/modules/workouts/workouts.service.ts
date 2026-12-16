import { visibleWorkout } from '../exercises/visible-exercise-video';
import { WORKOUT_TEMPLATES } from './workout-templates';
import { publicUserSelect } from '../../common/security/public-user-select';
import { Prisma } from '@prisma/client';
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { findEquipmentExerciseMapping } from '../../common/equipment/equipment-exercise-mapping';
import { CreateWorkoutDto } from './dto/create-workout.dto';

interface WorkoutCreateOptions {
  createdByAI?: boolean;
  status?: 'DRAFT' | 'PENDING_REVIEW';
  provenanceRequestId?: string;
}

@Injectable()
export class WorkoutsService {
  private readonly audit: AuditService;

  constructor(private prisma: PrismaService) {
    this.audit = new AuditService(prisma);
  }

  private requireGymId(userGymId?: string) {
    if (!userGymId) {
      throw new BadRequestException('Tenant ativo obrigatório');
    }
    return userGymId;
  }

  async templates(userGymId?: string) {
    const gymId = this.requireGymId(userGymId);
    const gym = await this.prisma.gym.findFirst({ where: { id: gymId, active: true } });
    if (!gym) throw new NotFoundException('Academia não encontrada');
    const names = [...new Set(WORKOUT_TEMPLATES.flatMap(template => template.sessions.flatMap(session => session.exercises.map(exercise => exercise.name))))];
    const [library, inventory] = await Promise.all([
      this.prisma.exercise.findMany({ where: { name: { in: names } }, select: { id: true, name: true } }),
      this.prisma.equipment.findMany({ where: { gymId, active: true, operationalStatus: 'OPERATIONAL', catalogItem: { active: true } }, include: { catalogItem: true }, orderBy: { name: 'asc' } }),
    ]);
    return WORKOUT_TEMPLATES.map(template => {
      const missingExercises: string[] = [], missingEquipment: string[] = [];
      const sessions = template.sessions.map((session, index) => ({ name: session.name, order: index + 1, exercises: session.exercises.flatMap((reference, exerciseIndex) => {
        const exercise = library.find(row => row.name === reference.name);
        if (!exercise) { missingExercises.push(reference.name); return []; }
        const equipment = reference.bodyweight ? null : inventory.find(item => { const mapping = findEquipmentExerciseMapping(item.catalogItem?.metadata, exercise.id, exercise.name); return mapping && mapping.compatibility !== 'OPTIONAL'; });
        if (!reference.bodyweight && !equipment) { missingEquipment.push(reference.name); return []; }
        return [{ exerciseId: exercise.id, ...(equipment ? { equipmentId: equipment.id } : {}), order: exerciseIndex + 1, sets: reference.sets ?? 3, reps: reference.reps ?? '10–12', restSeconds: reference.restSeconds ?? 60 }];
      }) }));
      return { id: template.id, name: template.name, version: 1, goal: template.goal, level: template.level, weeklyFrequency: template.weeklyFrequency,
        notes: 'Modelo inicial: revisar avaliação, restrições, carga, séries e aparelhos antes de aprovar para o aluno.',
        status: 'DRAFT', createdByAI: false, requiresHumanReview: true,
        ready: missingExercises.length === 0 && missingEquipment.length === 0, missingExercises, missingEquipment, sessions };
    });
  }

  async findAll(userGymId?: string) {
    const gymId = this.requireGymId(userGymId);
    const workouts = await this.prisma.workout.findMany({
      where: { student: { gymId } },
      orderBy: { createdAt: 'desc' },
      include: {
        student: { include: { user: { select: publicUserSelect } } },
        sessions: {
          include: {
            exercises: { include: { exercise: true, equipment: true } },
          },
        },
      },
    });
    return workouts.map(visibleWorkout);
  }

  async create(
    dto: CreateWorkoutDto,
    userGymId?: string,
    actorUserId?: string,
    options: WorkoutCreateOptions = {},
    outerTx?: Prisma.TransactionClient,
  ) {
    const gymId = this.requireGymId(userGymId);
    if (!dto.studentId?.trim()) throw new BadRequestException('Aluno obrigatório');
    try {
      const create = async (tx: Prisma.TransactionClient) => {
        const student = await tx.student.findFirst({
          where: {
            id: dto.studentId,
            gymId,
          },
        });

        if (!student) {
          throw new NotFoundException('Aluno não encontrado');
        }

        if (student.status !== 'ACTIVE') {
          throw new BadRequestException('Treino exige matrícula ativa');
        }

        if (dto.assessmentId) {
          const assessment = await tx.assessment.findFirst({
            where: {
              id: dto.assessmentId,
              studentId: dto.studentId,
              student: { gymId },
            },
          });
          if (!assessment) {
            throw new NotFoundException('Avaliação não encontrada');
          }
        }

        const sessions = dto.sessions || [];
        const exerciseIds = [
          ...new Set(
            sessions.flatMap((session) =>
              (session.exercises || []).map((exercise) => exercise.exerciseId),
            ),
          ),
        ];
        const equipmentIds = [
          ...new Set(
            sessions.flatMap((session) =>
              (session.exercises || [])
                .map((exercise) => exercise.equipmentId)
                .filter((id): id is string => Boolean(id)),
            ),
          ),
        ];

        const exercises = exerciseIds.length > 0
          ? await tx.exercise.findMany({
              where: { id: { in: exerciseIds } },
              select: { id: true, name: true },
            })
          : [];
        if (exercises.length !== exerciseIds.length) {
          throw new NotFoundException('Exercício não encontrado');
        }

        const exerciseById = new Map(exercises.map((exercise) => [exercise.id, exercise]));

        if (equipmentIds.length > 0) {
          const [scopedEquipment, canonicalCatalog] = await Promise.all([
            tx.equipment.findMany({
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
            tx.equipmentCatalogItem.findMany({
              where: { active: true },
              select: { id: true, metadata: true },
            }),
          ]);

          if (scopedEquipment.length !== equipmentIds.length) {
            throw new NotFoundException('Equipamento não encontrado');
          }

          const equipmentById = new Map(scopedEquipment.map((equipment) => [equipment.id, equipment]));
          const compatibleCatalogByExercise = new Map<string, Set<string>>();
          for (const exercise of exercises) {
            const compatibleCatalogIds = new Set(
              canonicalCatalog
                .filter((item) =>
                  Boolean(findEquipmentExerciseMapping(item.metadata, exercise.id, exercise.name)),
                )
                .map((item) => item.id),
            );
            compatibleCatalogByExercise.set(exercise.id, compatibleCatalogIds);
          }

          for (const session of sessions) {
            for (const workoutExercise of session.exercises || []) {
              if (!workoutExercise.equipmentId) continue;

              const equipment = equipmentById.get(workoutExercise.equipmentId);
              const exercise = exerciseById.get(workoutExercise.exerciseId);
              if (!equipment || !exercise) {
                throw new NotFoundException('Exercício ou equipamento não encontrado');
              }

              if (!equipment.catalogItemId) {
                continue;
              }

              if (!equipment.catalogItem?.active) {
                throw new BadRequestException('Capacidade canonica do equipamento esta inativa');
              }

              const knownCompatibleCatalog = compatibleCatalogByExercise.get(exercise.id) ?? new Set<string>();
              if (
                knownCompatibleCatalog.size > 0 &&
                !knownCompatibleCatalog.has(equipment.catalogItemId)
              ) {
                throw new BadRequestException(
                  `Equipamento incompatível com o exercício ${exercise.name}`,
                );
              }
            }
          }
        }

        const createdByAI = options.createdByAI === true;
        const status = options.status ?? 'DRAFT';
        if (createdByAI && status !== 'PENDING_REVIEW') {
          throw new BadRequestException('Treino criado por IA deve iniciar em PENDING_REVIEW');
        }
        if (!createdByAI && status !== 'DRAFT') {
          throw new BadRequestException('Fluxo humano de criação deve iniciar em DRAFT');
        }

        const workout = await tx.workout.create({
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
          } as any,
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
        }, tx);

        return visibleWorkout(workout);
      };
      return outerTx ? await create(outerTx) : await this.prisma.$transaction(create,
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2034') throw new ConflictException('Treino em conflito com outra operação; tente novamente');
      }
      throw error;
    }
  }

  async createAiCandidate(
    dto: CreateWorkoutDto,
    userGymId: string,
    actorUserId: string,
    provenanceRequestId: string,
    outerTx?: Prisma.TransactionClient,
  ) {
    if (!provenanceRequestId?.trim()) {
      throw new BadRequestException('Candidato AI exige requestId de proveniência');
    }
    return this.create(dto, userGymId, actorUserId, {
      createdByAI: true,
      status: 'PENDING_REVIEW',
      provenanceRequestId,
    }, outerTx);
  }

  async findAllByStudent(studentId: string, userGymId?: string) {
    const gymId = this.requireGymId(userGymId);
    const student = await this.prisma.student.findFirst({
      where: {
        id: studentId,
        gymId,
      },
    });

    if (!student) {
      throw new NotFoundException('Aluno não encontrado');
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
    return workouts.map(visibleWorkout);
  }

  async findOne(id: string, userGymId?: string) {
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
      throw new NotFoundException('Treino não encontrado');
    }

    return visibleWorkout(workout);
  }

  async updateStatus(id: string, status: string, userId: string, userGymId?: string) {
    const gymId = this.requireGymId(userGymId);
    const workout = await this.prisma.workout.findUnique({
      where: { id },
      include: { student: true },
    });

    if (!workout || workout.student.gymId !== gymId) {
      throw new NotFoundException('Treino não encontrado');
    }

    const allowed = ['DRAFT', 'PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'EXPIRED'];

    if (!allowed.includes(status)) {
      throw new BadRequestException('Status inválido');
    }

    const transitions: Record<string, string[]> = {
      DRAFT: ['APPROVED', 'EXPIRED'],
      PENDING_REVIEW: ['APPROVED', 'EXPIRED'],
      APPROVED: ['ACTIVE', 'EXPIRED'],
      ACTIVE: ['EXPIRED'],
      EXPIRED: [],
    };
    const nextAllowed = transitions[workout.status] ?? [];
    if (!nextAllowed.includes(status)) {
      throw new BadRequestException(
        `Transição de treino inválida: ${workout.status} -> ${status}`,
      );
    }

    // Human reviewer provenance is never overwritten by later activation.
    if (status === 'ACTIVE' && !workout.approvedById) {
      throw new BadRequestException('Treino sem revisor humano registrado');
    }

    const data: any = { status };
    if (status === 'APPROVED') {
      data.approvedById = userId;
    }

    // Keep the human-approval transition and its audit record in one
    // transaction: an audit failure must never leave an untracked approval.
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
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (
        error && typeof error === 'object' && 'code' in error &&
        (error.code === 'P2025' || error.code === 'P2034')
      ) {
        throw new ConflictException('Treino foi alterado por outra operação; atualize antes de continuar');
      }
      throw error;
    }
  }
}
