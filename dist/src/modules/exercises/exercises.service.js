"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ExercisesService = void 0;
const visible_exercise_video_1 = require("./visible-exercise-video");
const common_1 = require("@nestjs/common");
const client_1 = require("@prisma/client");
const prisma_service_1 = require("../../prisma/prisma.service");
let ExercisesService = class ExercisesService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async create(dto) {
        const existing = await this.prisma.exercise.findUnique({
            where: { name: dto.name },
        });
        if (existing) {
            throw new common_1.ConflictException('Exercício já existe no catalogo');
        }
        try {
            return (0, visible_exercise_video_1.visibleExercise)(await this.prisma.exercise.create({
                data: {
                    name: dto.name,
                    muscleGroup: dto.muscleGroup,
                    movement: dto.movement,
                    level: dto.level,
                    videoUrl: dto.videoUrl,
                    contraindications: dto.contraindications,
                },
            }));
        }
        catch (error) {
            if (error instanceof client_1.Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
                throw new common_1.ConflictException('Exercício já existe no catalogo');
            }
            throw error;
        }
    }
    async findAll(query = {}) {
        const search = query.search?.trim();
        const exercises = await this.prisma.exercise.findMany({
            where: {
                ...(search
                    ? {
                        OR: [
                            { name: { contains: search, mode: 'insensitive' } },
                            { muscleGroup: { contains: search, mode: 'insensitive' } },
                            { movement: { contains: search, mode: 'insensitive' } },
                        ],
                    }
                    : {}),
                ...(query.muscleGroup
                    ? { muscleGroup: { equals: query.muscleGroup.trim(), mode: 'insensitive' } }
                    : {}),
                ...(query.movement
                    ? { movement: { equals: query.movement.trim(), mode: 'insensitive' } }
                    : {}),
                ...(query.level
                    ? { level: { equals: query.level.trim(), mode: 'insensitive' } }
                    : {}),
            },
            include: {
                _count: { select: { workoutExercises: true } },
            },
            orderBy: { name: 'asc' },
        });
        return exercises.map(visible_exercise_video_1.visibleExercise);
    }
};
exports.ExercisesService = ExercisesService;
exports.ExercisesService = ExercisesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], ExercisesService);
//# sourceMappingURL=exercises.service.js.map