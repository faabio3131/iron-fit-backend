import { publicUserSelect } from '../../common/security/public-user-select';
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { tenantChargeReadSelect } from '../financial/charge-read-model';

// At most one civil year per dashboard query; reject invalid windows before any DB read.
const MAX_DASHBOARD_DAYS = 366;

export function validateDashboardDays(days: number): number {
  if (!Number.isSafeInteger(days) || days < 1 || days > MAX_DASHBOARD_DAYS) {
    throw new BadRequestException('Período do painel inválido; informe de 1 a 366 dias');
  }
  return days;
}

export function parseDashboardDays(value: string): number {
  if (typeof value !== 'string' || !/^[0-9]{1,3}$/.test(value)) {
    throw new BadRequestException('Período do painel inválido; informe de 1 a 366 dias');
  }
  return validateDashboardDays(Number(value));
}

@Injectable()
export class DashboardService {
  constructor(private prisma: PrismaService) {}

  /** Dia civil (AAAA-MM-DD) de um instante no fuso da academia. */
  static dayKey(instant: Date, timeZone: string): string {
    try {
      return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
    } catch {
      return instant.toISOString().slice(0, 10);
    }
  }

  /** Últimos `days` dias civis no fuso da academia, do mais antigo ao de hoje. */
  static dayWindow(now: Date, days: number, timeZone: string): string[] {
    const keys = new Set<string>();
    for (let offsetHours = 0; keys.size < days && offsetHours < (days + 2) * 24; offsetHours += 12) {
      keys.add(DashboardService.dayKey(new Date(now.getTime() - offsetHours * 3_600_000), timeZone));
    }
    return [...keys].slice(0, days).sort();
  }

  private async gymTimeZone(userGymId?: string): Promise<string> {
    if (!userGymId) return 'America/Sao_Paulo';
    const gym = await (this.prisma as any).gym?.findUnique?.({ where: { id: userGymId }, select: { timezone: true } }).catch(() => null);
    return typeof gym?.timezone === 'string' && gym.timezone ? gym.timezone : 'America/Sao_Paulo';
  }

  private gymFilter(userGymId?: string) {
    if (!userGymId) throw new ForbiddenException('Selecione uma academia para consultar o painel.');
    return { gymId: userGymId };
  }

  async getSummary(userGymId?: string, options: { includeFinancial?: boolean } = {}) {
    const includeFinancial = options.includeFinancial !== false;
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    const studentWhere: any = { ...this.gymFilter(userGymId) };
    const activeStudentWhere: any = { status: 'ACTIVE', ...this.gymFilter(userGymId) };
    const equipmentWhere: any = { active: true, ...this.gymFilter(userGymId) };

    const revenueWhere: any = {
      type: 'INCOME',
      status: 'PAID',
      paidAt: { gte: startOfMonth, lte: endOfMonth },
      ...this.gymFilter(userGymId),
    };

    const chargePendingWhere: any = { status: 'PENDING', ...this.gymFilter(userGymId) };
    const chargeOverdueWhere: any = {
      status: 'PENDING',
      dueDate: { lt: now },
      ...this.gymFilter(userGymId),
    };

    const workoutWhere: any = userGymId ? { student: { gymId: userGymId } } : {};
    const workoutApprovedWhere: any = {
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

  async getRevenueByDay(userGymId?: string, days: number = 30) {
    validateDashboardDays(days);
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
    const byDay: Record<string, number> = {};
    for (const key of DashboardService.dayWindow(new Date(), days, timeZone)) byDay[key] = 0;

    for (const t of transactions) {
      if (t.paidAt) {
        const key = DashboardService.dayKey(t.paidAt, timeZone);
        if (byDay[key] !== undefined) byDay[key] += t.amount;
      }
    }

    return Object.entries(byDay)
      .map(([date, amount]) => ({ date, amount }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async getAttendance(userGymId?: string, days: number = 7) {
    const gym = this.gymFilter(userGymId);
    validateDashboardDays(days);
    const since = new Date();
    since.setDate(since.getDate() - days - 1);

    const checkins = await this.prisma.studentSchedule.findMany({
      where: {
        status: 'CHECKED_IN',
        checkedInAt: { gte: since },
        student: gym,
        slot: gym,
      },
      select: { checkedInAt: true },
    });

    const timeZone = await this.gymTimeZone(userGymId);
    const byDay: Record<string, number> = {};
    for (const key of DashboardService.dayWindow(new Date(), days, timeZone)) byDay[key] = 0;

    for (const c of checkins) {
      if (c.checkedInAt) {
        const key = DashboardService.dayKey(c.checkedInAt, timeZone);
        if (byDay[key] !== undefined) byDay[key] += 1;
      }
    }

    return Object.entries(byDay)
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  async getOverdueCharges(userGymId?: string) {
    const now = new Date();
    return this.prisma.charge.findMany({
      where: {
        status: 'PENDING',
        dueDate: { lt: now },
        ...this.gymFilter(userGymId),
      },
      select: tenantChargeReadSelect,
      orderBy: { dueDate: 'asc' },
      take: 20,
    });
  }

  async getUpcomingBirthdays(userGymId?: string, days: number = 30) {
    validateDashboardDays(days);
    const now = new Date();
    const students = await this.prisma.student.findMany({
      where: {
        birthDate: { not: null },
        status: 'ACTIVE',
        ...this.gymFilter(userGymId),
      },
      include: { user: { select: publicUserSelect } },
    });

    const result: any[] = [];
    for (const s of students) {
      if (!s.birthDate) continue;
      const birth = new Date(s.birthDate);
      const next = new Date(now.getFullYear(), birth.getMonth(), birth.getDate());
      if (next < now) next.setFullYear(now.getFullYear() + 1);
      const diffDays = Math.ceil(
        (next.getTime() - now.getTime()) / (1000 * 60 * 60 * 24),
      );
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
}
