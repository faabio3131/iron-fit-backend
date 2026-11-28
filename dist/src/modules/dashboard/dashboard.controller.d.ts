import { DashboardService } from './dashboard.service';
import { StepUpService } from '../auth/step-up.service';
export declare class DashboardController {
    private dashboardService;
    private readonly stepUp;
    constructor(dashboardService: DashboardService, stepUp: StepUpService);
    getSummary(user: any): Promise<{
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
    getRevenue(user: any, days?: string): Promise<{
        date: string;
        amount: number;
    }[]>;
    getAttendance(user: any, days?: string): Promise<{
        date: string;
        count: number;
    }[]>;
    getOverdue(user: any): Promise<{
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
    getBirthdays(user: any, days?: string): Promise<any[]>;
}
