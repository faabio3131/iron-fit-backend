import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateExerciseDto } from './dto/create-exercise.dto';
import { ExerciseQueryDto } from './dto/exercise-query.dto';
export declare class ExercisesService {
    private prisma;
    constructor(prisma: PrismaService);
    create(dto: CreateExerciseDto): Promise<{
        id: string;
        name: string;
        level: string | null;
        muscleGroup: string | null;
        movement: string | null;
        videoUrl: string | null;
        contraindications: Prisma.JsonValue | null;
    }>;
    findAll(query?: ExerciseQueryDto): Promise<({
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
        contraindications: Prisma.JsonValue | null;
    })[]>;
}
