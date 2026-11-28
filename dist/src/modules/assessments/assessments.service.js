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
exports.AssessmentsService = void 0;
const public_user_select_1 = require("../../common/security/public-user-select");
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../prisma/prisma.service");
const audit_service_1 = require("../../common/audit/audit.service");
let AssessmentsService = class AssessmentsService {
    prisma;
    audit;
    constructor(prisma) {
        this.prisma = prisma;
        this.audit = new audit_service_1.AuditService(prisma);
    }
    requireGymId(userGymId) {
        if (!userGymId) {
            throw new common_1.BadRequestException('Tenant ativo obrigatório');
        }
        return userGymId;
    }
    async create(dto, userId, userGymId) {
        const gymId = this.requireGymId(userGymId);
        const student = await this.prisma.student.findFirst({
            where: {
                id: dto.studentId,
                gymId,
            },
            include: { user: { select: public_user_select_1.publicUserSelect } },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        if ((dto.weight !== undefined && (!Number.isFinite(dto.weight) || dto.weight <= 0)) ||
            (dto.height !== undefined && (!Number.isFinite(dto.height) || dto.height <= 0)) ||
            (dto.bmi !== undefined && (!Number.isFinite(dto.bmi) || dto.bmi <= 0)) ||
            (dto.bodyFatPercent !== undefined && (!Number.isFinite(dto.bodyFatPercent) ||
                dto.bodyFatPercent < 0 ||
                dto.bodyFatPercent > 100))) {
            throw new common_1.BadRequestException('Medidas da avaliação inválidas');
        }
        let calculatedBmi = dto.bmi;
        if (calculatedBmi === undefined && dto.weight !== undefined && dto.height !== undefined) {
            const heightInMeters = dto.height / 100;
            calculatedBmi = Math.round((dto.weight / (heightInMeters * heightInMeters)) * 10) / 10;
        }
        const assessment = await this.prisma.assessment.create({
            data: {
                studentId: dto.studentId,
                evaluatorId: userId,
                weight: dto.weight,
                height: dto.height,
                bmi: calculatedBmi,
                bodyFatPercent: dto.bodyFatPercent,
                measurements: dto.measurements,
                restrictions: dto.restrictions,
                notes: dto.notes,
            },
        });
        await this.audit.record({
            gymId,
            userId,
            action: 'ASSESSMENT_CREATED',
            entity: 'Assessment',
            entityId: assessment.id,
            next: {
                studentId: dto.studentId,
                bmi: assessment.bmi,
                bodyFatPercent: assessment.bodyFatPercent,
                restrictions: assessment.restrictions,
            },
        });
        const studentUser = student.user;
        return {
            id: assessment.id,
            studentName: studentUser ? studentUser.name : 'Sem usuário',
            studentEmail: studentUser ? studentUser.email : null,
            weight: assessment.weight,
            height: assessment.height,
            bmi: assessment.bmi,
            bodyFatPercent: assessment.bodyFatPercent,
            measurements: assessment.measurements,
            restrictions: assessment.restrictions,
            notes: assessment.notes,
            workoutCount: await this.prisma.workout.count({ where: { assessmentId: assessment.id } }),
            createdAt: assessment.createdAt,
        };
    }
    async findAllByStudent(studentId, userGymId) {
        const gymId = this.requireGymId(userGymId);
        const student = await this.prisma.student.findFirst({
            where: {
                id: studentId,
                gymId,
            },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        const assessments = await this.prisma.assessment.findMany({
            where: { studentId },
            include: {
                _count: { select: { workouts: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
        return assessments.map((a) => ({
            id: a.id,
            weight: a.weight,
            height: a.height,
            bmi: a.bmi,
            bodyFatPercent: a.bodyFatPercent,
            measurements: a.measurements,
            restrictions: a.restrictions,
            notes: a.notes,
            workoutCount: a._count.workouts,
            createdAt: a.createdAt,
        }));
    }
    async findOne(id, userGymId) {
        const gymId = this.requireGymId(userGymId);
        const assessment = await this.prisma.assessment.findUnique({
            where: { id },
            include: {
                student: {
                    include: { user: { select: public_user_select_1.publicUserSelect } },
                },
            },
        });
        if (!assessment || assessment.student.gymId !== gymId) {
            throw new common_1.NotFoundException('Avaliação não encontrada');
        }
        const studentUser = assessment.student.user;
        return {
            id: assessment.id,
            studentName: studentUser ? studentUser.name : 'Sem usuário',
            studentEmail: studentUser ? studentUser.email : null,
            weight: assessment.weight,
            height: assessment.height,
            bmi: assessment.bmi,
            bodyFatPercent: assessment.bodyFatPercent,
            measurements: assessment.measurements,
            restrictions: assessment.restrictions,
            notes: assessment.notes,
            workoutCount: await this.prisma.workout.count({ where: { assessmentId: assessment.id } }),
            createdAt: assessment.createdAt,
        };
    }
};
exports.AssessmentsService = AssessmentsService;
exports.AssessmentsService = AssessmentsService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], AssessmentsService);
//# sourceMappingURL=assessments.service.js.map