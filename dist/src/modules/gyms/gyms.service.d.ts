import { PrismaService } from '../../prisma/prisma.service';
import { CreateGymDto } from './dto/create-gym.dto';
export declare class GymsService {
    private prisma;
    private readonly audit;
    constructor(prisma: PrismaService);
    create(dto: CreateGymDto, actorUserId?: string): Promise<{
        id: string;
        name: string;
        active: boolean;
        createdAt: Date;
        slug: string;
        logoUrl: string | null;
        timezone: string;
    }>;
    findAll(): Promise<{
        id: string;
        name: string;
        active: boolean;
        createdAt: Date;
        slug: string;
        logoUrl: string | null;
        timezone: string;
    }[]>;
    findOne(id: string, activeGymId?: string | null, isSuperAdmin?: boolean): Promise<{
        id: string;
        name: string;
        active: boolean;
        createdAt: Date;
        slug: string;
        logoUrl: string | null;
        timezone: string;
    }>;
}
