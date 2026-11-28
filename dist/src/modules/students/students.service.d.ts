import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { CreateStudentDto } from './dto/create-student.dto';
import { AcceptStudentInviteDto } from './dto/accept-student-invite.dto';
import { UpdateConsentsDto } from './dto/update-consents.dto';
import { TenantProductEntitlementsService } from '../product-entitlements/tenant-product-entitlements.service';
export declare class StudentsService {
    private prisma;
    private audit;
    private entitlements;
    constructor(prisma: PrismaService, audit: AuditService, entitlements: TenantProductEntitlementsService);
    private activeStudentLimit;
    private retryable;
    create(dto: CreateStudentDto, userGymId?: string, actorUserId?: string): Promise<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        status: import(".prisma/client").$Enums.StudentStatus;
        enrollmentDate: Date;
        onboarding: {
            required: boolean;
            token: never;
            expiresAt: null;
        } | {
            required: boolean;
            token?: undefined;
            expiresAt?: undefined;
        };
    }>;
    reissueAccessInvite(studentId: string, userGymId: string | undefined, actorUserId?: string): Promise<{
        required: boolean;
        token: string;
        expiresAt: Date;
    }>;
    acceptInvite(dto: AcceptStudentInviteDto): Promise<{
        activated: boolean;
        userId: string;
    }>;
    findAll(gymId: string, canReadCpf?: boolean): Promise<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        cpf: string | null;
        photoUrl: string | null;
        birthDate: Date | null;
        status: import(".prisma/client").$Enums.StudentStatus;
        enrollmentDate: Date;
    }[]>;
    findOne(id: string, gymId: string, canReadCpf?: boolean): Promise<{
        id: string;
        name: string;
        email: string;
        phone: string | null;
        cpf: string | null;
        photoUrl: string | null;
        birthDate: Date | null;
        gender: string | null;
        goal: string | null;
        level: string | null;
        status: import(".prisma/client").$Enums.StudentStatus;
        enrollmentDate: Date;
        consentHealth: boolean;
        consentComm: boolean;
        consentBiometry: boolean;
    }>;
    getWorkoutExecutions(studentId: string, gymId?: string | null): Promise<{
        id: string;
        workoutId: string;
        sessionId: string;
        source: string;
        sessionName: string;
        workoutGoal: string | null;
        completedSets: number;
        completedAt: Date;
    }[]>;
    updateConsents(id: string, dto: UpdateConsentsDto, gymId?: string, actorUserId?: string): Promise<{
        id: string;
        consentHealth: boolean;
        consentComm: boolean;
        consentBiometry: boolean;
    }>;
}
