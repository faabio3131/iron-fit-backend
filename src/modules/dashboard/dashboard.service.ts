import { publicUserSelect } from '../../common/security/public-user-select';
import { BadRequestException, ForbiddenException, Injectable, ServiceUnavailableException } from '@nestjs/common';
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

  /**
   * FinancialTransaction.paidAt is an actual UTC instant stored as TIMESTAMP(3),
   * unlike the UTC-encoded civil label used by StudentSchedule.date.
   * Compare the local wall-clock month in PostgreSQL using the tenant's current
   * timezone in the same statement. This covers repeated/skipped midnights
   * and changing DST offsets without assuming a fixed UTC offset.
   */
  private async monthlyRevenue(gymId: string, now: Date): Promise<number> {
    const rows = await this.prisma.$queryRaw<{ amount: bigint }[]>`
      WITH valid_gym AS MATERIALIZED (
        SELECT g."id", g."timezone"
        FROM "Gym" g
        WHERE g."id" = ${gymId}
          AND EXISTS (
            SELECT 1 FROM pg_timezone_names z
            WHERE lower(z.name) = lower(g."timezone")
          )
      ), month_window AS MATERIALIZED (
        SELECT "id", "timezone",
          date_trunc('month', timezone("timezone", ${now.toISOString()}::timestamptz)) AS month_start
        FROM valid_gym
      )
      SELECT COALESCE(SUM(t."amount"), 0)::bigint AS amount
      FROM month_window m
      LEFT JOIN "FinancialTransaction" t
        ON t."gymId" = m."id"
        AND t."type" = 'INCOME'
        AND t."status" = 'PAID'
        -- Conservative UTC bounds avoid considering unrelated historical rows;
        -- the exact local predicates below are the accounting authority.
        AND t."paidAt" >= m.month_start - interval '2 days'
        AND t."paidAt" < m.month_start + interval '1 month 2 days'
        AND timezone(m."timezone", t."paidAt" AT TIME ZONE 'UTC') >= m.month_start
        AND timezone(m."timezone", t."paidAt" AT TIME ZONE 'UTC') < m.month_start + interval '1 month'
      GROUP BY m."id"
    `;
    // A missing/invalid timezone must never silently substitute the host zone
    // or claim zero revenue. Preserve the exact integer-cent public contract.
    if (rows.length !== 1 || typeof rows[0].amount !== 'bigint' ||
        !Number.isSafeInteger(Number(rows[0].amount))) {
      throw new ServiceUnavailableException('Receita mensal indisponível; verifique o fuso e os dados da academia');
    }
    return Number(rows[0].amount);
  }

  async getSummary(userGymId?: string, options: { includeFinancial?: boolean } = {}) {
    const includeFinancial = options.includeFinancial !== false;
    const now = new Date();
    const gym = this.gymFilter(userGymId);

    const studentWhere: any = { ...gym };
    const activeStudentWhere: any = { status: 'ACTIVE', ...this.gymFilter(userGymId) };
    const equipmentWhere: any = { active: true, ...this.gymFilter(userGymId) };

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
      ? await this.monthlyRevenue(gym.gymId, now)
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
            revenue: { thisMonth: revenueThisMonth ?? 0 },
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
