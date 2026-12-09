import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { CreateGymDto } from './dto/create-gym.dto';

@Injectable()
export class GymsService {
  private readonly audit: AuditService;

  constructor(private prisma: PrismaService) {
    this.audit = new AuditService(prisma);
  }

  async create(dto: CreateGymDto, actorUserId?: string) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const existing = await tx.gym.findUnique({
          where: { slug: dto.slug },
        });

        if (existing) {
          throw new ConflictException('Slug já existe');
        }

        const gym = await tx.gym.create({
          data: {
            name: dto.name,
            slug: dto.slug,
            logoUrl: dto.logoUrl,
            timezone: dto.timezone || 'America/Sao_Paulo',
          },
        });

        await this.audit.record({
          gymId: gym.id,
          userId: actorUserId ?? null,
          action: 'GYM_CREATED',
          entity: 'Gym',
          entityId: gym.id,
          next: {
            slug: gym.slug,
            timezone: gym.timezone,
            active: gym.active,
          },
        }, tx);

        return gym;
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') throw new ConflictException('Slug já existe');
        if (error.code === 'P2034') throw new ConflictException('Academia alterada por outra operação; tente novamente');
      }
      throw error;
    }
  }

  async findAll() {
    return this.prisma.gym.findMany({
      where: { active: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(
    id: string,
    activeGymId?: string | null,
    isSuperAdmin = false,
  ) {
    if (!isSuperAdmin && (!activeGymId || id !== activeGymId)) {
      throw new NotFoundException('Academia não encontrada');
    }

    const gym = await this.prisma.gym.findUnique({
      where: { id },
    });

    if (!gym) {
      throw new NotFoundException('Academia não encontrada');
    }

    return gym;
  }
}
