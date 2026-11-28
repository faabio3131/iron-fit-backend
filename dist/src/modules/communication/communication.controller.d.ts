import { CommunicationService } from './communication.service';
import { CreateTemplateDto } from './dto/create-template.dto';
import { SendMessageDto } from './dto/send-message.dto';
import { CreateAutomationDto } from './dto/create-automation.dto';
export declare class CommunicationController {
    private communicationService;
    constructor(communicationService: CommunicationService);
    createTemplate(dto: CreateTemplateDto, user: any): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        body: string;
        channel: import(".prisma/client").$Enums.MessageChannel;
        title: string | null;
        variables: import("@prisma/client/runtime/library").JsonValue | null;
    }>;
    findAllTemplates(user: any, requestedGymId?: string): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        body: string;
        channel: import(".prisma/client").$Enums.MessageChannel;
        title: string | null;
        variables: import("@prisma/client/runtime/library").JsonValue | null;
    }[]>;
    sendMessage(dto: SendMessageDto, user: any, requestedGymId?: string): Promise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        gymId: string;
        status: import(".prisma/client").$Enums.MessageStatus;
        studentId: string;
        deliveredAt: Date | null;
        attemptCount: number;
        nextAttemptAt: Date | null;
        lastAttemptAt: Date | null;
        dispatchLeaseOwner: string | null;
        dispatchLeaseUntil: Date | null;
        lastErrorCode: string | null;
        providerCode: string | null;
        providerConnectionId: string | null;
        body: string;
        channel: import(".prisma/client").$Enums.MessageChannel;
        title: string | null;
        templateId: string | null;
        dispatchKey: string;
        providerMessageRef: string | null;
        sentAt: Date | null;
        readAt: Date | null;
        errorMessage: string | null;
    }>;
    findAllMessages(user: any, requestedGymId?: string): Promise<({
        student: {
            user: {
                id: string;
                name: string;
                email: string;
                phone: string | null;
                active: boolean;
                createdAt: Date;
            } | null;
        } & {
            id: string;
            userId: string | null;
            gymId: string;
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
        };
        template: {
            id: string;
            name: string;
            active: boolean;
            gymId: string;
            body: string;
            channel: import(".prisma/client").$Enums.MessageChannel;
            title: string | null;
            variables: import("@prisma/client/runtime/library").JsonValue | null;
        } | null;
    } & {
        id: string;
        createdAt: Date;
        updatedAt: Date;
        gymId: string;
        status: import(".prisma/client").$Enums.MessageStatus;
        studentId: string;
        deliveredAt: Date | null;
        attemptCount: number;
        nextAttemptAt: Date | null;
        lastAttemptAt: Date | null;
        dispatchLeaseOwner: string | null;
        dispatchLeaseUntil: Date | null;
        lastErrorCode: string | null;
        providerCode: string | null;
        providerConnectionId: string | null;
        body: string;
        channel: import(".prisma/client").$Enums.MessageChannel;
        title: string | null;
        templateId: string | null;
        dispatchKey: string;
        providerMessageRef: string | null;
        sentAt: Date | null;
        readAt: Date | null;
        errorMessage: string | null;
    })[]>;
    createAutomation(dto: CreateAutomationDto, user: any): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        triggerEvent: string;
        conditions: import("@prisma/client/runtime/library").JsonValue | null;
        actions: import("@prisma/client/runtime/library").JsonValue | null;
    }>;
    findAllAutomations(user: any, requestedGymId?: string): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        triggerEvent: string;
        conditions: import("@prisma/client/runtime/library").JsonValue | null;
        actions: import("@prisma/client/runtime/library").JsonValue | null;
    }[]>;
}
