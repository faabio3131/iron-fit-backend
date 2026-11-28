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
exports.CommunicationService = void 0;
const public_user_select_1 = require("../../common/security/public-user-select");
const common_1 = require("@nestjs/common");
const node_crypto_1 = require("node:crypto");
const prisma_service_1 = require("../../prisma/prisma.service");
let CommunicationService = class CommunicationService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async createTemplate(dto, gymId) {
        const gym = await this.prisma.gym.findFirst({
            where: { id: gymId, active: true },
        });
        if (!gym) {
            throw new common_1.NotFoundException('Academia não encontrada');
        }
        return this.prisma.communicationTemplate.create({
            data: {
                gymId,
                name: dto.name,
                channel: dto.channel,
                title: dto.title,
                body: dto.body,
                variables: dto.variables,
            },
        });
    }
    async findAllTemplates(gymId) {
        return this.prisma.communicationTemplate.findMany({
            where: { gymId, active: true },
            orderBy: { name: 'asc' },
        });
    }
    async sendMessage(dto, gymId) {
        const student = await this.prisma.student.findFirst({
            where: { id: dto.studentId, gymId },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        if (student.status !== 'ACTIVE' || student.consentComm !== true) {
            throw new common_1.BadRequestException('Aluno sem matrícula ativa ou consentimento para comunicação');
        }
        if (dto.templateId) {
            const template = await this.prisma.communicationTemplate.findFirst({
                where: { id: dto.templateId, gymId, active: true },
            });
            if (!template) {
                throw new common_1.NotFoundException('Template não encontrado');
            }
        }
        return this.prisma.communicationMessage.create({
            data: {
                gymId,
                studentId: dto.studentId,
                templateId: dto.templateId,
                channel: dto.channel,
                title: dto.title,
                body: dto.body,
                status: 'QUEUED',
                dispatchKey: (0, node_crypto_1.randomUUID)(),
            },
        });
    }
    async findAllMessages(gymId) {
        return this.prisma.communicationMessage.findMany({
            where: { gymId },
            include: {
                student: { include: { user: { select: public_user_select_1.publicUserSelect } } },
                template: true,
            },
            orderBy: { createdAt: 'desc' },
        });
    }
    async createAutomation(dto, gymId) {
        const gym = await this.prisma.gym.findFirst({
            where: { id: gymId, active: true },
        });
        if (!gym) {
            throw new common_1.NotFoundException('Academia não encontrada');
        }
        return this.prisma.communicationAutomation.create({
            data: {
                gymId,
                name: dto.name,
                triggerEvent: dto.triggerEvent,
                conditions: dto.conditions,
                actions: dto.actions,
            },
        });
    }
    async findAllAutomations(gymId) {
        return this.prisma.communicationAutomation.findMany({
            where: { gymId, active: true },
            orderBy: { name: 'asc' },
        });
    }
};
exports.CommunicationService = CommunicationService;
exports.CommunicationService = CommunicationService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], CommunicationService);
//# sourceMappingURL=communication.service.js.map