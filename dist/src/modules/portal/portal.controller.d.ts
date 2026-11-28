import { PortalService } from './portal.service';
import { UpdateMyCommunicationPreferencesDto } from './dto/update-my-communication-preferences.dto';
import { CompleteWorkoutSessionDto } from './dto/complete-workout-session.dto';
export declare class PortalController {
    private portalService;
    constructor(portalService: PortalService);
    profile(user: any): Promise<{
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
    workouts(user: any): Promise<({
        sessions: ({
            exercises: ({
                exercise: {
                    id: string;
                    name: string;
                    level: string | null;
                    muscleGroup: string | null;
                    movement: string | null;
                    videoUrl: string | null;
                    contraindications: import("@prisma/client/runtime/library").JsonValue | null;
                };
                equipment: {
                    id: string;
                    name: string;
                    active: boolean;
                    gymId: string;
                    videoUrl: string | null;
                    contraindications: import("@prisma/client/runtime/library").JsonValue | null;
                    standardName: string | null;
                    type: string | null;
                    primaryMuscle: string | null;
                    secondaryMuscles: import("@prisma/client/runtime/library").JsonValue | null;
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
    workoutExecutions(user: any): Promise<{
        id: string;
        workoutId: string;
        sessionId: string;
        source: string;
        sessionName: string;
        workoutGoal: string | null;
        completedSets: number;
        completedAt: Date;
    }[]>;
    completeWorkoutSession(user: any, workoutId: string, sessionId: string, dto: CompleteWorkoutSessionDto): Promise<{
        id: string;
        workoutId: string;
        sessionId: string;
        sessionName: string;
        completedSets: number;
        completedAt: Date;
        source: string;
        replayed: boolean;
    }>;
    assessments(user: any): Promise<{
        id: string;
        createdAt: Date;
        studentId: string;
        evaluatorId: string | null;
        weight: number | null;
        height: number | null;
        bmi: number | null;
        bodyFatPercent: number | null;
        measurements: import("@prisma/client/runtime/library").JsonValue | null;
        restrictions: import("@prisma/client/runtime/library").JsonValue | null;
        notes: string | null;
    }[]>;
    schedules(user: any): Promise<({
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
    preferences(user: any): Promise<{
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
    updatePreferences(user: any, dto: UpdateMyCommunicationPreferencesDto): Promise<{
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
    charges(user: any): Promise<{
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
    checkIn(user: any): Promise<{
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
