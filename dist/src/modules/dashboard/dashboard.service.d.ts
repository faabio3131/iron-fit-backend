import { PrismaService } from '../../prisma/prisma.service';
export declare class DashboardService {
    private prisma;
    constructor(prisma: PrismaService);
    static dayKey(instant: Date, timeZone: string): string;
    static dayWindow(now: Date, days: number, timeZone: string): string[];
    private gymTimeZone;
    private gymFilter;
    getSummary(userGymId?: string, options?: {
        includeFinancial?: boolean;
    }): Promise<{
        workouts: {
            total: number;
            approved: number;
            drafts: number;
        };
        generatedAt: Date;
        revenue?: {
            thisMonth: number;
        } | undefined;
        charges?: {
            pending: number;
            overdue: number;
        } | undefined;
        students: {
            total: number;
            active: number;
            inactive: number;
        };
        equipments: {
            total: number;
        };
    }>;
    getRevenueByDay(userGymId?: string, days?: number): Promise<{
        date: string;
        amount: number;
    }[]>;
    getAttendance(userGymId?: string, days?: number): Promise<{
        date: string;
        count: number;
    }[]>;
    getOverdueCharges(userGymId?: string): Promise<{
        id: string;
        gymId: string;
        status: import(".prisma/client").$Enums.ChargeStatus;
        student: {
            id: string;
            user: {
                id: string;
                name: string;
                email: string;
                phone: string | null;
            } | null;
            gymId: string;
        };
        studentId: string;
        subscriptionId: string | null;
        gatewayProviderCode: string | null;
        gatewayConnectionId: string | null;
        amount: number;
        dueDate: Date | null;
        paidAt: Date | null;
        paymentMethod: string | null;
        subscription: {
            id: string;
            gymId: string;
            status: import(".prisma/client").$Enums.SubscriptionStatus;
            studentId: string;
            amount: number;
            planName: string;
            nextBillingAt: Date | null;
        } | null;
    }[]>;
    getUpcomingBirthdays(userGymId?: string, days?: number): Promise<any[]>;
}
