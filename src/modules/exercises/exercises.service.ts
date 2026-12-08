import { visibleExercise } from './visible-exercise-video';
import { Injectable, ConflictException, ForbiddenException, BadRequestException } from '@nestjs/common';
import { AuditService } from '../../common/audit/audit.service';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateExerciseDto } from './dto/create-exercise.dto';
import { ExerciseQueryDto } from './dto/exercise-query.dto';

export interface ExerciseCatalogActor {
  id: string;
  roles: string[];
  scope: 'global' | 'tenant';
  activeGymId: string | null;
  isSuperAdmin: boolean;
}

function isGlobalCatalogAdmin(actor?: ExerciseCatalogActor): boolean {
  return actor?.scope === 'global' && actor.activeGymId === null && actor.isSuperAdmin === true &&
    Array.isArray(actor.roles) && actor.roles.includes('SUPER_ADMIN') && Boolean(actor.id);
}

@Injectable()
export class ExercisesService {
  private readonly audit: AuditService;
  constructor(private prisma: PrismaService) { this.audit = new AuditService(prisma); }

  async create(dto: CreateExerciseDto, actor?: ExerciseCatalogActor) {
    if (!actor || !isGlobalCatalogAdmin(actor)) {
      throw new ForbiddenException('Publicação global de exercícios exige administração FM');
    }
    const name = dto.name?.trim();
    if (!name || name.length > 120) throw new BadRequestException('Nome de exercício inválido');
    const videoUrl = dto.videoUrl?.trim();
    if (videoUrl) {
      try {
        const url = new URL(videoUrl);
        if (url.protocol !== 'https:' || !url.hostname || url.username || url.password || videoUrl.length > 2048) throw new Error('invalid');
      } catch {
        throw new BadRequestException('Vídeo deve usar URL HTTPS válida sem credenciais');
      }
    }

    try {
      return await this.prisma.$transaction(async tx => {
        const existing = await tx.exercise.findUnique({ where: { name } });
        if (existing) throw new ConflictException('Exercício já existe no catálogo');
        const exercise = await tx.exercise.create({
          data: {
            name, muscleGroup: dto.muscleGroup?.trim(), movement: dto.movement?.trim(),
            level: dto.level?.trim(), videoUrl: videoUrl || undefined,
            contraindications: dto.contraindications,
          },
        });
        await this.audit.record({
          gymId: null, userId: actor.id, action: 'EXERCISE_CATALOG_CREATED',
          entity: 'Exercise', entityId: exercise.id,
          next: { name: exercise.name, muscleGroup: exercise.muscleGroup, movement: exercise.movement,
            level: exercise.level, hasVideo: Boolean(exercise.videoUrl) },
        }, tx);
        return visibleExercise(exercise);
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code)) {
        throw new ConflictException('Catálogo alterado por outra operação; atualize e tente novamente');
      }
      throw error;
    }
  }

  async findAll(query: ExerciseQueryDto = {}, actor?: ExerciseCatalogActor) {
    const global = isGlobalCatalogAdmin(actor);
    const gymId = actor?.scope === 'tenant' ? actor.activeGymId : null;
    if (!global && !gymId) throw new ForbiddenException('Academia autenticada obrigatória');
    const search = query.search?.trim();
    const where: Prisma.ExerciseWhereInput = {
        ...(search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { muscleGroup: { contains: search, mode: 'insensitive' } },
                { movement: { contains: search, mode: 'insensitive' } },
              ],
            }
          : {}),
        ...(query.muscleGroup
          ? { muscleGroup: { equals: query.muscleGroup.trim(), mode: 'insensitive' } }
          : {}),
        ...(query.movement
          ? { movement: { equals: query.movement.trim(), mode: 'insensitive' } }
          : {}),
        ...(query.level
          ? { level: { equals: query.level.trim(), mode: 'insensitive' } }
          : {}),
      };
    // The definitions are global; workout usage is operational tenant data.
    // A platform read intentionally omits all tenant counts.
    if (global) {
      return (await this.prisma.exercise.findMany({ where, orderBy: { name: 'asc' } })).map(visibleExercise);
    }
    const exercises = await this.prisma.exercise.findMany({
      where,
      include: {
        _count: { select: { workoutExercises: { where: { session: { workout: { student: { gymId: gymId! } } } } } } },
      },
      orderBy: { name: 'asc' },
    });
    return exercises.map(visibleExercise);
  }
}
