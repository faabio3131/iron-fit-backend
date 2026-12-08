import { publicUserSelect } from '../../common/security/public-user-select';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateScheduleSlotDto } from './dto/create-schedule-slot.dto';
import { BookStudentDto } from './dto/book-student.dto';

// A reservation belongs to a civil date, not to the time of an HTTP request.
// The calendar clients use YYYY-MM-DD or a UTC ISO representation of that day.
// Never reinterpret a non-UTC offset as a different calendar occurrence.
export function bookingCivilDay(value: string): { start: Date; end: Date } {
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|\+00:00))?$/.test(value)) {
    throw new BadRequestException('Data de agendamento inválida; informe AAAA-MM-DD ou data ISO UTC');
  }
  const day = value.slice(0, 10);
  const start = new Date(day + 'T00:00:00.000Z');
  if (!Number.isFinite(start.getTime()) || start.toISOString().slice(0, 10) !== day) {
    throw new BadRequestException('Data de agendamento inválida');
  }
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 1);
  return { start, end };
}

@Injectable()
export class SchedulesService {
  constructor(private prisma: PrismaService) {}

  async createSlot(dto: CreateScheduleSlotDto, gymId: string) {
    const gym = await this.prisma.gym.findFirst({
      where: { id: gymId, active: true },
    });

    if (!gym) {
      throw new NotFoundException('Academia não encontrada');
    }

    if (dto.startTime >= dto.endTime) {
      throw new BadRequestException(
        'Horário inicial deve ser anterior ao horário final',
      );
    }

    return this.prisma.scheduleSlot.create({
      data: {
        gymId,
        weekday: dto.weekday,
        startTime: dto.startTime,
        endTime: dto.endTime,
        capacity: dto.capacity,
        active: dto.active ?? true,
      } as any,
    });
  }

  async findAllSlots(gymId: string) {
    return this.prisma.scheduleSlot.findMany({
      where: {
        gymId,
        active: true,
      },
      orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
    });
  }


  async findAllSchedules(
    gymId: string,
    filters: {
      from?: string;
      to?: string;
      status?: string;
      studentId?: string;
    } = {},
  ) {
    const allowedStatuses = new Set([
      'SCHEDULED',
      'CHECKED_IN',
      'NO_SHOW',
      'CANCELED',
    ]);
    if (filters.status && !allowedStatuses.has(filters.status)) {
      throw new BadRequestException('Status de agendamento inválido');
    }

    const parseBoundary = (value: string | undefined, label: string) => {
      if (!value) return undefined;
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        throw new BadRequestException(
          `Data ${label} inválida para consulta da agenda`,
        );
      }
      return parsed;
    };

    const from = parseBoundary(filters.from, 'inicial');
    const to = parseBoundary(filters.to, 'final');
    if (from && to && from.getTime() > to.getTime()) {
      throw new BadRequestException(
        'Data inicial não pode ser posterior a data final',
      );
    }

    const date =
      from || to
        ? {
            ...(from ? { gte: from } : {}),
            ...(to ? { lte: to } : {}),
          }
        : undefined;

    return this.prisma.studentSchedule.findMany({
      where: {
        student: { gymId },
        slot: { gymId },
        ...(filters.studentId ? { studentId: filters.studentId } : {}),
        ...(filters.status ? { status: filters.status as any } : {}),
        ...(date ? { date } : {}),
      },
      include: {
        student: { include: { user: { select: publicUserSelect } } },
        slot: true,
      },
      orderBy: { date: 'asc' },
      take: 500,
    });
  }

  async findByStudent(studentId: string, gymId: string) {
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, gymId },
      select: { id: true },
    });
    if (!student) {
      throw new NotFoundException('Aluno não encontrado');
    }

    return this.prisma.studentSchedule.findMany({
      where: {
        studentId,
        student: { gymId },
        slot: { gymId },
      },
      include: { slot: true },
      orderBy: { date: 'desc' },
      take: 100,
    });
  }

  async book(dto: BookStudentDto, gymId: string) {
    if (!gymId) throw new ForbiddenException('Academia autenticada obrigatória');
    const { start: bookingDate, end: nextDate } = bookingCivilDay(dto.date);

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(
          async (tx) => {
            const student = await tx.student.findFirst({
              where: { id: dto.studentId, gymId },
            });

            if (!student) {
              throw new NotFoundException('Aluno não encontrado');
            }

            const slot = await tx.scheduleSlot.findFirst({
              where: { id: dto.slotId, gymId, active: true },
            });

            if (!slot) {
              throw new NotFoundException('Horário não encontrado');
            }

            if (bookingDate.getUTCDay() !== slot.weekday) {
              throw new BadRequestException(
                'Data escolhida não corresponde ao dia da semana do horário',
              );
            }

            // Include legacy non-midnight records in the same occurrence.
            // Both predicates run in this Serializable transaction, so a
            // conflicting insertion cannot silently exceed the capacity.
            const occurrence = {
              slotId: slot.id,
              slot: { gymId },
              student: { gymId },
              date: { gte: bookingDate, lt: nextDate },
              status: { in: ['SCHEDULED', 'CHECKED_IN'] as ('SCHEDULED' | 'CHECKED_IN')[] },
            };
            const existing = await tx.studentSchedule.findFirst({
              where: { ...occurrence, studentId: student.id },
            });

            if (existing) {
              throw new BadRequestException('Aluno já agendado neste horário');
            }

            const booked = await tx.studentSchedule.count({
              where: occurrence,
            });

            if (booked >= slot.capacity) {
              throw new BadRequestException('Slot lotado');
            }

            return tx.studentSchedule.create({
              data: {
                studentId: dto.studentId,
                slotId: dto.slotId,
                date: bookingDate,
              } as any,
              include: {
                student: { include: { user: { select: publicUserSelect } } },
                slot: true,
              },
            });
          },
          { isolationLevel: 'Serializable' as any },
        );
      } catch (error: any) {
        if (error?.code === 'P2034') {
          if (attempt < 2) continue;
          throw new ConflictException('Agendamento concorrente; atualize a agenda e tente novamente');
        }
        throw error;
      }
    }

    throw new BadRequestException('Não foi possível concluir o agendamento');
  }

  async checkIn(id: string, gymId: string) {
    const schedule = await this.prisma.studentSchedule.findFirst({
      where: {
        id,
        student: { gymId },
        slot: { gymId },
      },
      include: { slot: true, student: { include: { user: { select: publicUserSelect } } } },
    });

    if (!schedule) {
      throw new NotFoundException('Agendamento não encontrado');
    }

    if (schedule.status !== 'SCHEDULED') {
      throw new BadRequestException('Agendamento não pode receber check-in');
    }

    // Compare the status at write time: concurrent check-ins must not both
    // succeed or overwrite the original checkedInAt timestamp.
    try {
      return await this.prisma.studentSchedule.update({
        where: { id, status: 'SCHEDULED' },
        data: { status: 'CHECKED_IN', checkedInAt: new Date() } as any,
        include: { student: { include: { user: { select: publicUserSelect } } }, slot: true },
      });
    } catch (error: any) {
      if (error?.code === 'P2025') {
        throw new BadRequestException('Agendamento não pode receber check-in');
      }
      throw error;
    }
  }
}
