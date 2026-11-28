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
exports.SchedulesService = void 0;
const public_user_select_1 = require("../../common/security/public-user-select");
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../prisma/prisma.service");
let SchedulesService = class SchedulesService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    async createSlot(dto, gymId) {
        const gym = await this.prisma.gym.findFirst({
            where: { id: gymId, active: true },
        });
        if (!gym) {
            throw new common_1.NotFoundException('Academia não encontrada');
        }
        if (dto.startTime >= dto.endTime) {
            throw new common_1.BadRequestException('Horário inicial deve ser anterior ao horário final');
        }
        return this.prisma.scheduleSlot.create({
            data: {
                gymId,
                weekday: dto.weekday,
                startTime: dto.startTime,
                endTime: dto.endTime,
                capacity: dto.capacity,
                active: dto.active ?? true,
            },
        });
    }
    async findAllSlots(gymId) {
        return this.prisma.scheduleSlot.findMany({
            where: {
                gymId,
                active: true,
            },
            orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
        });
    }
    async findAllSchedules(gymId, filters = {}) {
        const allowedStatuses = new Set([
            'SCHEDULED',
            'CHECKED_IN',
            'NO_SHOW',
            'CANCELED',
        ]);
        if (filters.status && !allowedStatuses.has(filters.status)) {
            throw new common_1.BadRequestException('Status de agendamento inválido');
        }
        const parseBoundary = (value, label) => {
            if (!value)
                return undefined;
            const parsed = new Date(value);
            if (Number.isNaN(parsed.getTime())) {
                throw new common_1.BadRequestException(`Data ${label} inválida para consulta da agenda`);
            }
            return parsed;
        };
        const from = parseBoundary(filters.from, 'inicial');
        const to = parseBoundary(filters.to, 'final');
        if (from && to && from.getTime() > to.getTime()) {
            throw new common_1.BadRequestException('Data inicial não pode ser posterior a data final');
        }
        const date = from || to
            ? {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
            }
            : undefined;
        return this.prisma.studentSchedule.findMany({
            where: {
                student: { gymId },
                slot: { gymId },
                ...(filters.studentId ? { studentId: filters.studentId } : {}),
                ...(filters.status ? { status: filters.status } : {}),
                ...(date ? { date } : {}),
            },
            include: {
                student: { include: { user: { select: public_user_select_1.publicUserSelect } } },
                slot: true,
            },
            orderBy: { date: 'asc' },
            take: 500,
        });
    }
    async findByStudent(studentId, gymId) {
        const student = await this.prisma.student.findFirst({
            where: { id: studentId, gymId },
            select: { id: true },
        });
        if (!student) {
            throw new common_1.NotFoundException('Aluno não encontrado');
        }
        return this.prisma.studentSchedule.findMany({
            where: {
                studentId,
                student: { gymId },
                slot: { gymId },
            },
            include: { slot: true },
            orderBy: { date: 'desc' },
            take: 100,
        });
    }
    async book(dto, gymId) {
        const bookingDate = new Date(dto.date);
        for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
                return await this.prisma.$transaction(async (tx) => {
                    const student = await tx.student.findFirst({
                        where: { id: dto.studentId, gymId },
                    });
                    if (!student) {
                        throw new common_1.NotFoundException('Aluno não encontrado');
                    }
                    const slot = await tx.scheduleSlot.findFirst({
                        where: { id: dto.slotId, gymId, active: true },
                    });
                    if (!slot) {
                        throw new common_1.NotFoundException('Horário não encontrado');
                    }
                    const calendarDate = new Date(`${dto.date.slice(0, 10)}T00:00:00.000Z`);
                    if (calendarDate.getUTCDay() !== slot.weekday) {
                        throw new common_1.BadRequestException('Data escolhida não corresponde ao dia da semana do horário');
                    }
                    const existing = await tx.studentSchedule.findFirst({
                        where: {
                            studentId: dto.studentId,
                            slotId: dto.slotId,
                            date: bookingDate,
                            status: { in: ['SCHEDULED', 'CHECKED_IN'] },
                        },
                    });
                    if (existing) {
                        throw new common_1.BadRequestException('Aluno já agendado neste horário');
                    }
                    const booked = await tx.studentSchedule.count({
                        where: {
                            slotId: dto.slotId,
                            date: bookingDate,
                            status: { in: ['SCHEDULED', 'CHECKED_IN'] },
                        },
                    });
                    if (booked >= slot.capacity) {
                        throw new common_1.BadRequestException('Slot lotado');
                    }
                    return tx.studentSchedule.create({
                        data: {
                            studentId: dto.studentId,
                            slotId: dto.slotId,
                            date: bookingDate,
                        },
                        include: {
                            student: { include: { user: { select: public_user_select_1.publicUserSelect } } },
                            slot: true,
                        },
                    });
                }, { isolationLevel: 'Serializable' });
            }
            catch (error) {
                if (error?.code === 'P2034' && attempt < 2) {
                    continue;
                }
                throw error;
            }
        }
        throw new common_1.BadRequestException('Não foi possível concluir o agendamento');
    }
    async checkIn(id, gymId) {
        const schedule = await this.prisma.studentSchedule.findFirst({
            where: {
                id,
                student: { gymId },
                slot: { gymId },
            },
            include: { slot: true, student: { include: { user: { select: public_user_select_1.publicUserSelect } } } },
        });
        if (!schedule) {
            throw new common_1.NotFoundException('Agendamento não encontrado');
        }
        if (schedule.status !== 'SCHEDULED') {
            throw new common_1.BadRequestException('Agendamento não pode receber check-in');
        }
        try {
            return await this.prisma.studentSchedule.update({
                where: { id, status: 'SCHEDULED' },
                data: { status: 'CHECKED_IN', checkedInAt: new Date() },
                include: { student: { include: { user: { select: public_user_select_1.publicUserSelect } } }, slot: true },
            });
        }
        catch (error) {
            if (error?.code === 'P2025') {
                throw new common_1.BadRequestException('Agendamento não pode receber check-in');
            }
            throw error;
        }
    }
};
exports.SchedulesService = SchedulesService;
exports.SchedulesService = SchedulesService = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], SchedulesService);
//# sourceMappingURL=schedules.service.js.map