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
var DashboardService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.DashboardService = void 0;
const public_user_select_1 = require("../../common/security/public-user-select");
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("../../prisma/prisma.service");
const charge_read_model_1 = require("../financial/charge-read-model");
let DashboardService = DashboardService_1 = class DashboardService {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    static dayKey(instant, timeZone) {
        try {
            return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
        }
        catch {
            return instant.toISOString().slice(0, 10);
        }
    }
    static dayWindow(now, days, timeZone) {
        const keys = new Set();
        for (let offsetHours = 0; keys.size < days && offsetHours < (days + 2) * 24; offsetHours += 12) {
            keys.add(DashboardService_1.dayKey(new Date(now.getTime() - offsetHours * 3_600_000), timeZone));
        }
        return [...keys].slice(0, days).sort();
    }
    async gymTimeZone(userGymId) {
        if (!userGymId)
            return 'America/Sao_Paulo';
        const gym = await this.prisma.gym?.findUnique?.({ where: { id: userGymId }, select: { timezone: true } }).catch(() => null);
        return typeof gym?.timezone === 'string' && gym.timezone ? gym.timezone : 'America/Sao_Paulo';
    }
    gymFilter(userGymId) {
        if (!userGymId)
            throw new common_1.ForbiddenException('Selecione uma academia para consultar o painel.');
        return { gymId: userGymId };
    }
    async getSummary(userGymId, options = {}) {
        const includeFinancial = options.includeFinancial !== false;
        const now = new Date();
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);
        const studentWhere = { ...this.gymFilter(userGymId) };
        const activeStudentWhere = { status: 'ACTIVE', ...this.gymFilter(userGymId) };
        const equipmentWhere = { active: true, ...this.gymFilter(userGymId) };
        const revenueWhere = {
            type: 'INCOME',
            status: 'PAID',
            paidAt: { gte: startOfMonth, lte: endOfMonth },
            ...this.gymFilter(userGymId),
        };
        const chargePendingWhere = { status: 'PENDING', ...this.gymFilter(userGymId) };
        const chargeOverdueWhere = {
            status: 'PENDING',
            dueDate: { lt: now },
            ...this.gymFilter(userGymId),
        };
        const workoutWhere = userGymId ? { student: { gymId: userGymId } } : {};
        const workoutApprovedWhere = {
            status: { in: ['APPROVED', 'ACTIVE'] },
            ...(userGymId ? { student: { gymId: userGymId } } : {}),
        };
        const totalStudents = await this.prisma.student.count({ where: studentWhere });
        const activeStudents = await this.prisma.student.count({ where: activeStudentWhere });
        const totalEquipments = await this.prisma.equipment.count({ where: equipmentWhere });
        const revenueThisMonth = includeFinancial
            ? await this.prisma.financialTransaction.aggregate({
                where: revenueWhere,
                _sum: { amount: true },
            })
            : null;
        const pendingCharges = includeFinancial
            ? await this.prisma.charge.count({ where: chargePendingWhere })
            : null;
        const overdueCharges = includeFinancial
            ? await this.prisma.charge.count({ where: chargeOverdueWhere })
            : null;
        const totalWorkouts = await this.prisma.workout.count({ where: workoutWhere });
        const approvedWorkouts = await this.prisma.workout.count({ where: workoutApprovedWhere });
        return {
            students: {
                total: totalStudents,
                active: activeStudents,
                inactive: totalStudents - activeStudents,
            },
            equipments: { total: totalEquipments },
            ...(includeFinancial
                ? {
                    revenue: { thisMonth: revenueThisMonth?._sum.amount || 0 },
                    charges: { pending: pendingCharges ?? 0, overdue: overdueCharges ?? 0 },
                }
                : {}),
            workouts: {
                total: totalWorkouts,
                approved: approvedWorkouts,
                drafts: totalWorkouts - approvedWorkouts,
            },
            generatedAt: now,
        };
    }
    async getRevenueByDay(userGymId, days = 30) {
        const since = new Date();
        since.setDate(since.getDate() - days - 1);
        const transactions = await this.prisma.financialTransaction.findMany({
            where: {
                type: 'INCOME',
                status: 'PAID',
                paidAt: { gte: since },
                ...this.gymFilter(userGymId),
            },
            select: { paidAt: true, amount: true },
        });
        const timeZone = await this.gymTimeZone(userGymId);
        const byDay = {};
        for (const key of DashboardService_1.dayWindow(new Date(), days, timeZone))
            byDay[key] = 0;
        for (const t of transactions) {
            if (t.paidAt) {
                const key = DashboardService_1.dayKey(t.paidAt, timeZone);
                if (byDay[key] !== undefined)
                    byDay[key] += t.amount;
            }
        }
        return Object.entries(byDay)
            .map(([date, amount]) => ({ date, amount }))
            .sort((a, b) => a.date.localeCompare(b.date));
    }
    async getAttendance(userGymId, days = 7) {
        const since = new Date();
        since.setDate(since.getDate() - days - 1);
        const checkins = await this.prisma.studentSchedule.findMany({
            where: {
                status: 'CHECKED_IN',
                checkedInAt: { gte: since },
                ...(userGymId ? { student: { gymId: userGymId } } : {}),
            },
            select: { checkedInAt: true },
        });
        const timeZone = await this.gymTimeZone(userGymId);
        const byDay = {};
        for (const key of DashboardService_1.dayWindow(new Date(), days, timeZone))
            byDay[key] = 0;
        for (const c of checkins) {
            if (c.checkedInAt) {
                const key = DashboardService_1.dayKey(c.checkedInAt, timeZone);
                if (byDay[key] !== undefined)
                    byDay[key] += 1;
            }
        }
        return Object.entries(byDay)
            .map(([date, count]) => ({ date, count }))
            .sort((a, b) => a.date.localeCompare(b.date));
    }
    async getOverdueCharges(userGymId) {
        const now = new Date();
        return this.prisma.charge.findMany({
            where: {
                status: 'PENDING',
                dueDate: { lt: now },
                ...this.gymFilter(userGymId),
            },
            select: charge_read_model_1.tenantChargeReadSelect,
            orderBy: { dueDate: 'asc' },
            take: 20,
        });
    }
    async getUpcomingBirthdays(userGymId, days = 30) {
        const now = new Date();
        const students = await this.prisma.student.findMany({
            where: {
                birthDate: { not: null },
                status: 'ACTIVE',
                ...this.gymFilter(userGymId),
            },
            include: { user: { select: public_user_select_1.publicUserSelect } },
        });
        const result = [];
        for (const s of students) {
            if (!s.birthDate)
                continue;
            const birth = new Date(s.birthDate);
            const next = new Date(now.getFullYear(), birth.getMonth(), birth.getDate());
            if (next < now)
                next.setFullYear(now.getFullYear() + 1);
            const diffDays = Math.ceil((next.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
            if (diffDays <= days) {
                result.push({
                    studentId: s.id,
                    name: s.user ? s.user.name : 'Sem nome',
                    birthDate: s.birthDate,
                    nextBirthday: next,
                    daysUntil: diffDays,
                    age: next.getFullYear() - birth.getFullYear(),
                });
            }
        }
        return result.sort((a, b) => a.daysUntil - b.daysUntil);
    }
};
exports.DashboardService = DashboardService;
exports.DashboardService = DashboardService = DashboardService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], DashboardService);
//# sourceMappingURL=dashboard.service.js.map