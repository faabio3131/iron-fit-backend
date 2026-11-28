import { ExercisesService } from './exercises.service';
import { CreateExerciseDto } from './dto/create-exercise.dto';
import { ExerciseQueryDto } from './dto/exercise-query.dto';
export declare class ExercisesController {
    private exercisesService;
    constructor(exercisesService: ExercisesService);
    create(dto: CreateExerciseDto): Promise<{
        id: string;
        name: string;
        level: string | null;
        muscleGroup: string | null;
        movement: string | null;
        videoUrl: string | null;
        contraindications: import("@prisma/client/runtime/library").JsonValue | null;
    }>;
    findAll(query: ExerciseQueryDto): Promise<({
        _count: {
            workoutExercises: number;
        };
    } & {
        id: string;
        name: string;
        level: string | null;
        muscleGroup: string | null;
        movement: string | null;
        videoUrl: string | null;
        contraindications: import("@prisma/client/runtime/library").JsonValue | null;
    })[]>;
}
