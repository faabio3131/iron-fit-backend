import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
export declare class AccessService {
    private prisma;
    private readonly audit;
    constructor(prisma: PrismaService);
    private hash;
    private hashesEqual;
    recordEvent(params: {
        gymId: string;
        deviceId: string | null;
        studentId?: string | null;
        allowed: boolean;
        denialReason?: string | null;
        warning?: string | null;
        source?: string;
        actorUserId?: string;
        requestId?: string;
        requestFingerprint?: string;
    }, db?: PrismaService | Prisma.TransactionClient): Promise<{
        id: string;
        gymId: string;
        studentId: string | null;
        source: string;
        requestId: string | null;
        requestFingerprint: string | null;
        allowed: boolean;
        actorUserId: string | null;
        warning: string | null;
        denialReason: string | null;
        occurredAt: Date;
        deviceId: string | null;
    }>;
    private parseBooleanFilter;
    private parseDateFilter;
    findRecentEvents(gymId: string, filters?: {
        studentId?: string;
        deviceId?: string;
        allowed?: string;
        from?: string;
        to?: string;
    }): Promise<{
        id: string;
        student: {
            id: string;
            user: {
                name: string;
                email: string;
            } | null;
        } | null;
        studentId: string | null;
        allowed: boolean;
        denialReason: string | null;
        occurredAt: Date;
        device: {
            id: string;
            name: string;
            active: boolean;
            type: import(".prisma/client").$Enums.AccessType;
        } | null;
        deviceId: string | null;
    }[]>;
    findCredentials(gymId: string, filters?: {
        studentId?: string;
        active?: string;
    }): Promise<{
        status: string;
        id: string;
        active: boolean;
        student: {
            id: string;
            user: {
                name: string;
                email: string;
            } | null;
            status: import(".prisma/client").$Enums.StudentStatus;
        };
        studentId: string;
        expiresAt: Date | null;
        type: import(".prisma/client").$Enums.AccessType;
    }[]>;
    revokeCredential(id: string, gymId: string, actorUserId?: string): Promise<{
        status: string;
        id: string;
        active: boolean;
        studentId: string;
        expiresAt: Date | null;
        type: import(".prisma/client").$Enums.AccessType;
    }>;
    findDevices(gymId: string, filters?: {
        active?: string;
    }): Promise<{
        id: string;
        name: string;
        active: boolean;
        type: import(".prisma/client").$Enums.AccessType;
        protocol: string | null;
        manufacturer: string | null;
        model: string | null;
        firmwareVersion: string | null;
        certificationStatus: string;
        certificationRef: string | null;
        lastSyncAt: Date | null;
        tokenRotatedAt: Date | null;
    }[]>;
    createCredential(dto: CreateCredentialDto, gymId: string, actorUserId?: string, transaction?: Prisma.TransactionClient, selfService?: boolean): Promise<{
        credentialId: string;
        qrToken: string;
        type: import(".prisma/client").$Enums.AccessType;
        active: boolean;
        aviso: string;
    }>;
    provisionDeviceToken(deviceId: string, gymId: string, actorUserId?: string, allowInactiveEnrollment?: boolean): Promise<{
        deviceId: string;
        deviceToken: string;
        aviso: string;
    }>;
    scan(params: {
        qrToken: string;
        deviceId: string;
        deviceToken: string;
        nonce: string;
        timestamp: number;
    }): Promise<{
        allowed: boolean;
        denialReason: string;
        eventId: null;
        student: null;
    } | {
        allowed: boolean;
        denialReason: string | null;
        eventId: string;
        student: {
            id: string;
            name: string | null;
        } | null;
    }>;
}
