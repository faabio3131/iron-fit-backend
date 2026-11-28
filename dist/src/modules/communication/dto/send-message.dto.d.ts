import { MessageChannel } from '@prisma/client';
export declare class SendMessageDto {
    studentId: string;
    templateId?: string;
    channel: MessageChannel;
    title?: string;
    body: string;
}
