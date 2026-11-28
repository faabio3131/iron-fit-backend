import { AccessService } from './access.service';
import { CreateCredentialDto } from './dto/create-credential.dto';
import { ConfigurePhysicalFirmwareDto, RegisterPhysicalDeviceDto, SetPhysicalDeviceActiveDto } from './dto/register-physical-device.dto';
import { PhysicalDeviceAdminService } from './hardware/physical-device-admin.service';
import { ScanDto } from './dto/scan.dto';
export declare class AccessController {
    private accessService;
    private physicalDevices;
    constructor(accessService: AccessService, physicalDevices: PhysicalDeviceAdminService);
    findRecentEvents(user: any, requestedGymId?: string, studentId?: string, deviceId?: string, allowed?: string, from?: string, to?: string): Promise<{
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
    findCredentials(user: any, studentId?: string, active?: string, requestedGymId?: string): Promise<{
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
    revokeCredential(id: string, user: any, requestedGymId?: string): Promise<{
        status: string;
        id: string;
        active: boolean;
        studentId: string;
        expiresAt: Date | null;
        type: import(".prisma/client").$Enums.AccessType;
    }>;
    findDevices(user: any, active?: string, requestedGymId?: string): Promise<{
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
    createCredential(dto: CreateCredentialDto, user: any, requestedGymId?: string): Promise<{
        credentialId: string;
        qrToken: string;
        type: import(".prisma/client").$Enums.AccessType;
        active: boolean;
        aviso: string;
    }>;
    provisionDeviceToken(deviceId: string, user: any, requestedGymId?: string): Promise<{
        deviceId: string;
        deviceToken: string;
        aviso: string;
    }>;
    registerPhysicalDevice(user: any, dto: RegisterPhysicalDeviceDto, requestedGymId?: string): Promise<{
        id: string;
        name: string;
        active: boolean;
        type: import(".prisma/client").$Enums.AccessType;
        manufacturer: string | null;
        model: string | null;
    }>;
    configurePhysicalFirmware(user: any, deviceId: string, dto: ConfigurePhysicalFirmwareDto, requestedGymId?: string): Promise<{
        id: string;
        firmwareVersion: string;
        certificationStatus?: undefined;
    } | {
        id: string;
        firmwareVersion: string;
        certificationStatus: string;
    }>;
    setPhysicalDeviceActive(user: any, deviceId: string, dto: SetPhysicalDeviceActiveDto, requestedGymId?: string): Promise<{
        id: string;
        active: boolean;
    }>;
    provisionInactivePhysicalDevice(deviceId: string, user: any, requestedGymId?: string): Promise<{
        deviceId: string;
        deviceToken: string;
        aviso: string;
    }>;
    scan(dto: ScanDto): Promise<{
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
