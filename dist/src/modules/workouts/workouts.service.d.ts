import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateWorkoutDto } from './dto/create-workout.dto';
interface WorkoutCreateOptions {
    createdByAI?: boolean;
    status?: 'DRAFT' | 'PENDING_REVIEW';
    provenanceRequestId?: string;
}
export declare class WorkoutsService {
    private prisma;
    private readonly audit;
    constructor(prisma: PrismaService);
    private requireGymId;
    templates(userGymId?: string): Promise<{
        id: string;
        name: string;
        version: number;
        goal: string;
        level: string;
        weeklyFrequency: number;
        notes: string;
        status: string;
        createdByAI: boolean;
        requiresHumanReview: boolean;
        ready: boolean;
        missingExercises: string[];
        missingEquipment: string[];
        sessions: {
            name: string;
            order: number;
            exercises: {
                order: number;
                sets: number;
                reps: string;
                restSeconds: number;
                equipmentId?: string | undefined;
                exerciseId: string;
            }[];
        }[];
    }[]>;
    findAll(userGymId?: string): Promise<({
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
    create(dto: CreateWorkoutDto, userGymId?: string, actorUserId?: string, options?: WorkoutCreateOptions): Promise<{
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
    }>;
    createAiCandidate(dto: CreateWorkoutDto, userGymId: string, actorUserId: string, provenanceRequestId: string): Promise<{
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
    }>;
    findAllByStudent(studentId: string, userGymId?: string): Promise<({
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
    findOne(id: string, userGymId?: string): Promise<{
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
        student: {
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
    }>;
    updateStatus(id: string, status: string, userId: string, userGymId?: string): Promise<{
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
    }>;
}
export {};
