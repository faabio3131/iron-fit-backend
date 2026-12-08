import { visibleWorkout } from '../exercises/visible-exercise-video';
import { Injectable, NotFoundException, BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { gymBookingCivilDay } from '../../common/time/booking-civil-day';
import { UpdateMyCommunicationPreferencesDto } from './dto/update-my-communication-preferences.dto';

@Injectable()
export class PortalService {
  constructor(private prisma: PrismaService, private audit: AuditService) {}

  private async getStudentByUserId(userId: string, gymId?: string | null) {
    if (!gymId) {
      throw new NotFoundException('Perfil de aluno não encontrado para este usuário');
    }

    const student = await this.prisma.student.findFirst({
      where: {
        userId,
        gymId,
      },
      include: { gym: true, user: true },
    });

    if (!student) {
      throw new NotFoundException('Perfil de aluno não encontrado para este usuário');
    }

    return student;
  }

  async getProfile(userId: string, gymId?: string | null) {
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

  async getWorkouts(userId: string, gymId?: string | null) {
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
    return workouts.map(visibleWorkout);
  }


  // Self-reported guided session results. Never equate this record with physical check-in.
  async getWorkoutExecutions(userId: string, gymId?: string | null) {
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

  async completeWorkoutSession(
    userId: string, gymId: string | null | undefined,
    workoutId: string, sessionId: string, requestId: string,
  ) {
    const student = await this.getStudentByUserId(userId, gymId);
    if (!/^[A-Za-z0-9_-]{20,96}$/.test(requestId)) {
      throw new BadRequestException('Identificador de execução inválido');
    }

    const response = (row: {
      id: string; workoutId: string; sessionId: string; sessionName: string;
      completedSets: number; completedAt: Date; source: string;
    }, replayed: boolean) => ({
      id: row.id, workoutId: row.workoutId, sessionId: row.sessionId,
      sessionName: row.sessionName, completedSets: row.completedSets,
      completedAt: row.completedAt, source: row.source, replayed,
    });

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          // Idempotency lookup comes first: an already-committed receipt remains
          // readable if the plan is subsequently expired or revised.
          const old = await tx.workoutExecution.findUnique({
            where: { studentId_requestId: { studentId: student.id, requestId } },
          });
          if (old) {
            if (old.workoutId !== workoutId || old.sessionId !== sessionId ||
                old.gymId !== student.gymId) {
              throw new ConflictException('Identificador já utilizado para outra sessão');
            }
            return response(old, true);
          }

          const activeStudent = await tx.student.findFirst({
            where: { id: student.id, userId, gymId: student.gymId, status: 'ACTIVE' },
            select: { id: true },
          });
          if (!activeStudent) throw new BadRequestException('Matrícula inativa não permite concluir treino');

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
          if (!session) throw new NotFoundException('Sessão ativa do aluno não encontrada');
          if (!session.exercises.length || session.exercises.some((ex) =>
            !Number.isInteger(ex.sets) || (ex.sets ?? 0) <= 0 || (ex.sets ?? 0) > 100
          )) {
            throw new BadRequestException('Prescrição incompleta; peca revisão ao professor');
          }

          // Derived exclusively from the approved server prescription. A browser
          // cannot claim more completed sets or change the workout plan.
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
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error: any) {
        if (error?.code !== 'P2002' && error?.code !== 'P2034') throw error;
        const existing = await this.prisma.workoutExecution.findUnique({
          where: { studentId_requestId: { studentId: student.id, requestId } },
        });
        if (existing) {
          if (existing.gymId !== student.gymId ||
              existing.workoutId !== workoutId || existing.sessionId !== sessionId) {
            throw new ConflictException('Identificador já utilizado para outra sessão');
          }
          return response(existing, true);
        }
        if (attempt === 2) {
          throw new ConflictException('Execução concorrente; tente novamente com o mesmo identificador');
        }
      }
    }
    throw new ConflictException('Não foi possível registrar a execução');
  }

  async getAssessments(userId: string, gymId?: string | null) {
    const s = await this.getStudentByUserId(userId, gymId);

    return this.prisma.assessment.findMany({
      where: {
        studentId: s.id,
        student: { gymId: s.gymId, userId },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getSchedules(userId: string, gymId?: string | null) {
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

  async getCommunicationPreferences(userId: string, gymId?: string | null) {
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

  async updateCommunicationPreferences(
    userId: string,
    dto: UpdateMyCommunicationPreferencesDto,
    gymId?: string | null,
  ) {
    if (!gymId) {
      throw new NotFoundException('Perfil de aluno não encontrado para este usuário');
    }

    // Only user-supplied fields are mutable. Reconstructing all seven values
    // from a stale read would undo concurrent student preference changes.
    const fields: (keyof UpdateMyCommunicationPreferencesDto)[] = [
      'pushEnabled', 'inAppEnabled', 'emailEnabled', 'whatsappEnabled',
      'trainingReminders', 'paymentReminders', 'marketing',
    ];
    const changes: Partial<UpdateMyCommunicationPreferencesDto> = {};
    for (const key of fields) {
      if (typeof dto[key] === 'boolean') {
        changes[key] = dto[key];
      }
    }
    if (Object.keys(changes).length === 0) {
      throw new BadRequestException('Informe ao menos uma preferência para atualizar');
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const s = await tx.student.findFirst({
            where: { userId, gymId },
            select: { id: true, gymId: true, consentComm: true },
          });
          if (!s) {
            throw new NotFoundException('Perfil de aluno não encontrado para este usuário');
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
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error: any) {
        // A concurrent insert or Serializable conflict may be retried; never
        // confirm a preference until the transaction and audit commit.
        if (error?.code === 'P2034' || error?.code === 'P2002') {
          if (attempt < 2) continue;
          throw new ConflictException('Preferências alteradas em outra operação; tente novamente');
        }
        throw error;
      }
    }
    throw new ConflictException('Preferências alteradas em outra operação; tente novamente');
  }

  async getCharges(userId: string, gymId?: string | null) {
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

  async checkIn(userId: string, gymId?: string | null) {
    const s = await this.getStudentByUserId(userId, gymId);
    if (s.status !== 'ACTIVE') {
      throw new BadRequestException('Matrícula inativa não permite check-in');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        // Resolve the tenant's current timezone within the same serializable
        // snapshot as the booking and audit. Never use the server's civil day.
        const gym = await tx.gym.findUnique({
          where: { id: s.gymId },
          select: { timezone: true },
        });
        if (!gym) throw new NotFoundException('Academia não encontrada');
        const now = new Date();
        const { start: startOfDay, end: nextDay } = gymBookingCivilDay(now, gym.timezone);
        const day = { gte: startOfDay, lt: nextDay };
        const booking = await tx.studentSchedule.findFirst({
          where: {
            studentId: s.id,
            student: { gymId: s.gymId, userId, status: 'ACTIVE' },
            slot: { gymId: s.gymId },
            status: 'SCHEDULED',
            date: day,
          },
          include: { slot: true },
        });

        if (!booking) {
          throw new BadRequestException('Nenhum agendamento para hoje');
        }

        // The canonical booking status and tenant membership are rechecked
        // on the write: concurrent requests cannot register twice.
        const updated = await tx.studentSchedule.update({
          where: {
            id: booking.id,
            studentId: s.id,
            status: 'SCHEDULED',
            student: { gymId: s.gymId, userId, status: 'ACTIVE' },
            slot: { gymId: s.gymId },
            date: day,
          },
          data: { status: 'CHECKED_IN', checkedInAt: now },
          include: { slot: true },
        });

        await this.audit.record({
          gymId: s.gymId,
          userId,
          action: 'STUDENT_SELF_CHECK_IN',
          entity: 'StudentSchedule',
          entityId: updated.id,
          previous: { status: 'SCHEDULED' },
          next: { status: updated.status, checkedInAt: now.toISOString(), civilDay: startOfDay.toISOString().slice(0, 10), timezone: gym.timezone },
        }, tx);

        return updated;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error: any) {
      if (error?.code === 'P2025' || error?.code === 'P2034') {
        throw new BadRequestException('Agendamento não pode receber check-in; atualize sua agenda');
      }
      throw error;
    }
  }

}
