import { publicUserSelect } from '../../common/security/public-user-select';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { CreateAssessmentDto } from './dto/create-assessment.dto';

@Injectable()
export class AssessmentsService {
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

  async create(dto: CreateAssessmentDto, userId: string, userGymId?: string) {
    const gymId = this.requireGymId(userGymId);
    if (!dto.studentId?.trim()) throw new BadRequestException('Aluno obrigatório');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const student = await tx.student.findFirst({
          where: {
            id: dto.studentId,
            gymId,
          },
          include: { user: { select: publicUserSelect } },
        });

        if (!student) {
          throw new NotFoundException('Aluno não encontrado');
        }

        if (student.status !== 'ACTIVE') {
          throw new BadRequestException('Avaliação exige matrícula ativa');
        }

        if (
          (dto.weight !== undefined && (!Number.isFinite(dto.weight) || dto.weight <= 0)) ||
          (dto.height !== undefined && (!Number.isFinite(dto.height) || dto.height <= 0)) ||
          (dto.bmi !== undefined && (!Number.isFinite(dto.bmi) || dto.bmi <= 0)) ||
          (dto.bodyFatPercent !== undefined && (
            !Number.isFinite(dto.bodyFatPercent) ||
            dto.bodyFatPercent < 0 ||
            dto.bodyFatPercent > 100
          ))
        ) {
          throw new BadRequestException('Medidas da avaliação inválidas');
        }

        let calculatedBmi = dto.bmi;
        if (calculatedBmi === undefined && dto.weight !== undefined && dto.height !== undefined) {
          const heightInMeters = dto.height / 100;
          calculatedBmi = Math.round((dto.weight / (heightInMeters * heightInMeters)) * 10) / 10;
        }

        const assessment = await tx.assessment.create({
          data: {
            studentId: dto.studentId,
            evaluatorId: userId,
            weight: dto.weight,
            height: dto.height,
            bmi: calculatedBmi,
            bodyFatPercent: dto.bodyFatPercent,
            measurements: dto.measurements,
            restrictions: dto.restrictions,
            notes: dto.notes,
          } as any,
        });

        await this.audit.record({
          gymId,
          userId,
          action: 'ASSESSMENT_CREATED',
          entity: 'Assessment',
          entityId: assessment.id,
          next: {
            studentId: dto.studentId,
            bmi: assessment.bmi,
            bodyFatPercent: assessment.bodyFatPercent,
            restrictions: assessment.restrictions,
          },
        }, tx);

        const studentUser = student.user;

        return {
          id: assessment.id,
          studentName: studentUser ? studentUser.name : 'Sem usuário',
          studentEmail: studentUser ? studentUser.email : null,
          weight: assessment.weight,
          height: assessment.height,
          bmi: assessment.bmi,
          bodyFatPercent: assessment.bodyFatPercent,
          measurements: assessment.measurements,
          restrictions: assessment.restrictions,
          notes: assessment.notes,
          workoutCount: await tx.workout.count({ where: { assessmentId: assessment.id } }),
          createdAt: assessment.createdAt,
        };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2034') throw new ConflictException('Avaliação em conflito com outra operação; tente novamente');
      }
      throw error;
    }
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

    const assessments = await this.prisma.assessment.findMany({
      where: { studentId },
      include: {
        _count: { select: { workouts: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return assessments.map((a) => ({
      id: a.id,
      weight: a.weight,
      height: a.height,
      bmi: a.bmi,
      bodyFatPercent: a.bodyFatPercent,
      measurements: a.measurements,
      restrictions: a.restrictions,
      notes: a.notes,
      workoutCount: a._count.workouts,
      createdAt: a.createdAt,
    }));
  }

  async findOne(id: string, userGymId?: string) {
    const gymId = this.requireGymId(userGymId);
    const assessment = await this.prisma.assessment.findUnique({
      where: { id },
      include: {
        student: {
          include: { user: { select: publicUserSelect } },
        },
      },
    });

    if (!assessment || assessment.student.gymId !== gymId) {
      throw new NotFoundException('Avaliação não encontrada');
    }

    const studentUser = assessment.student.user;

    return {
      id: assessment.id,
      studentName: studentUser ? studentUser.name : 'Sem usuário',
      studentEmail: studentUser ? studentUser.email : null,
      weight: assessment.weight,
      height: assessment.height,
      bmi: assessment.bmi,
      bodyFatPercent: assessment.bodyFatPercent,
      measurements: assessment.measurements,
      restrictions: assessment.restrictions,
      notes: assessment.notes,
      workoutCount: await this.prisma.workout.count({ where: { assessmentId: assessment.id } }),
      createdAt: assessment.createdAt,
    };
  }
}
