import { WorkoutsService } from './workouts.service';
import { CreateWorkoutDto } from './dto/create-workout.dto';
export declare class WorkoutsController {
    private workoutsService;
    constructor(workoutsService: WorkoutsService);
    findAll(user: any, requestedGymId?: string): Promise<({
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
    create(dto: CreateWorkoutDto, user: any, requestedGymId?: string): Promise<{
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
    }>;
    templates(user: any): Promise<{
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
    findOne(id: string, user: any, requestedGymId?: string): Promise<{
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
    updateStatus(id: string, status: string, user: any, requestedGymId?: string): Promise<{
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
export declare class StudentWorkoutsController {
    private workoutsService;
    constructor(workoutsService: WorkoutsService);
    findAllByStudent(studentId: string, user: any, requestedGymId?: string): Promise<({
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
}
