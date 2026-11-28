import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { UpdateMyCommunicationPreferencesDto } from './dto/update-my-communication-preferences.dto';
export declare class PortalService {
    private prisma;
    private audit;
    constructor(prisma: PrismaService, audit: AuditService);
    private getStudentByUserId;
    getProfile(userId: string, gymId?: string | null): Promise<{
        id: string;
        name: string | null;
        email: string | null;
        phone: string | null;
        gym: {
            id: string;
            name: string;
            slug: string;
            logoUrl: string | null;
        };
        status: import(".prisma/client").$Enums.StudentStatus;
        enrollmentDate: Date;
        goal: string | null;
        level: string | null;
    }>;
    getWorkouts(userId: string, gymId?: string | null): Promise<({
        sessions: ({
            exercises: ({
                exercise: {
                    id: string;
                    name: string;
                    level: string | null;
                    muscleGroup: string | null;
                    movement: string | null;
                    videoUrl: string | null;
                    contraindications: Prisma.JsonValue | null;
                };
                equipment: {
                    id: string;
                    name: string;
                    active: boolean;
                    gymId: string;
                    videoUrl: string | null;
                    contraindications: Prisma.JsonValue | null;
                    standardName: string | null;
                    type: string | null;
                    primaryMuscle: string | null;
                    secondaryMuscles: Prisma.JsonValue | null;
                    movementPattern: string | null;
                    difficulty: string | null;
                    catalogItemId: string | null;
                    operationalStatus: string;
                    operationalStatusChangedAt: Date | null;
                } | null;
            } & {
                id: string;
                notes: string | null;
                order: number;
                sessionId: string;
                exerciseId: string;
                equipmentId: string | null;
                sets: number | null;
                reps: string | null;
                restSeconds: number | null;
                suggestedLoad: string | null;
            })[];
        } & {
            id: string;
            name: string;
            workoutId: string;
            sessionType: string | null;
            order: number;
            estimatedMinutes: number | null;
        })[];
    } & {
        id: string;
        createdAt: Date;
        goal: string | null;
        level: string | null;
        status: import(".prisma/client").$Enums.WorkoutStatus;
        studentId: string;
        notes: string | null;
        assessmentId: string | null;
        createdByAI: boolean;
        approvedById: string | null;
        weeklyFrequency: number | null;
        startDate: Date | null;
        validUntil: Date | null;
    })[]>;
    getWorkoutExecutions(userId: string, gymId?: string | null): Promise<{
        id: string;
        workoutId: string;
        sessionId: string;
        source: string;
        sessionName: string;
        workoutGoal: string | null;
        completedSets: number;
        completedAt: Date;
    }[]>;
    completeWorkoutSession(userId: string, gymId: string | null | undefined, workoutId: string, sessionId: string, requestId: string): Promise<{
        id: string;
        workoutId: string;
        sessionId: string;
        sessionName: string;
        completedSets: number;
        completedAt: Date;
        source: string;
        replayed: boolean;
    }>;
    getAssessments(userId: string, gymId?: string | null): Promise<{
        id: string;
        createdAt: Date;
        studentId: string;
        evaluatorId: string | null;
        weight: number | null;
        height: number | null;
        bmi: number | null;
        bodyFatPercent: number | null;
        measurements: Prisma.JsonValue | null;
        restrictions: Prisma.JsonValue | null;
        notes: string | null;
    }[]>;
    getSchedules(userId: string, gymId?: string | null): Promise<({
        slot: {
            id: string;
            active: boolean;
            gymId: string;
            weekday: number;
            startTime: string;
            endTime: string;
            capacity: number;
        };
    } & {
        id: string;
        status: import(".prisma/client").$Enums.ScheduleStatus;
        studentId: string;
        slotId: string;
        date: Date;
        checkedInAt: Date | null;
    })[]>;
    getCommunicationPreferences(userId: string, gymId?: string | null): Promise<{
        studentId: string;
        consentComm: boolean;
        configured: boolean;
        pushEnabled: boolean;
        inAppEnabled: boolean;
        emailEnabled: boolean;
        whatsappEnabled: boolean;
        trainingReminders: boolean;
        paymentReminders: boolean;
        marketing: boolean;
    }>;
    updateCommunicationPreferences(userId: string, dto: UpdateMyCommunicationPreferencesDto, gymId?: string | null): Promise<{
        studentId: string;
        consentComm: boolean;
        configured: boolean;
        pushEnabled: boolean;
        inAppEnabled: boolean;
        emailEnabled: boolean;
        whatsappEnabled: boolean;
        trainingReminders: boolean;
        paymentReminders: boolean;
        marketing: boolean;
    }>;
    getCharges(userId: string, gymId?: string | null): Promise<{
        id: string;
        gymId: string;
        status: import(".prisma/client").$Enums.ChargeStatus;
        studentId: string;
        gatewayRequestId: string | null;
        subscriptionId: string | null;
        gatewayProviderCode: string | null;
        gatewayConnectionId: string | null;
        gatewayChargeId: string | null;
        gatewayCheckoutExpiresAt: Date | null;
        amount: number;
        dueDate: Date | null;
        paidAt: Date | null;
        paymentMethod: string | null;
        pixQrCode: string | null;
        paymentLink: string | null;
    }[]>;
    checkIn(userId: string, gymId?: string | null): Promise<{
        slot: {
            id: string;
            active: boolean;
            gymId: string;
            weekday: number;
            startTime: string;
            endTime: string;
            capacity: number;
        };
    } & {
        id: string;
        status: import(".prisma/client").$Enums.ScheduleStatus;
        studentId: string;
        slotId: string;
        date: Date;
        checkedInAt: Date | null;
    }>;
}
