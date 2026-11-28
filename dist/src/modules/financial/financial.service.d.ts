import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateFinancialAccountDto } from './dto/create-financial-account.dto';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { CreateChargeDto } from './dto/create-charge.dto';
import { PayChargeDto } from './dto/pay-charge.dto';
export declare class FinancialService {
    private prisma;
    private readonly audit;
    constructor(prisma: PrismaService);
    private withSerializableRetry;
    private parseBooleanFilter;
    private parseDateFilter;
    private parseEnumFilter;
    createAccount(dto: CreateFinancialAccountDto, gymId: string, actorUserId?: string): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        type: string;
        initialBalance: number;
    }>;
    findAllAccounts(gymId: string): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        type: string;
        initialBalance: number;
    }[]>;
    createSubscription(dto: CreateSubscriptionDto, gymId: string, actorUserId?: string): Promise<{
        student: {
            user: {
                id: string;
                name: string;
                email: string;
                phone: string | null;
                active: boolean;
                createdAt: Date;
            } | null;
        } & {
            id: string;
            userId: string | null;
            gymId: string;
            cpf: string | null;
            photoUrl: string | null;
            birthDate: Date | null;
            gender: string | null;
            goal: string | null;
            level: string | null;
            status: import(".prisma/client").$Enums.StudentStatus;
            enrollmentDate: Date;
            consentHealth: boolean;
            consentComm: boolean;
            consentBiometry: boolean;
        };
    } & {
        id: string;
        gymId: string;
        status: import(".prisma/client").$Enums.SubscriptionStatus;
        studentId: string;
        amount: number;
        planName: string;
        gatewaySubId: string | null;
        nextBillingAt: Date | null;
        startedAt: Date;
    }>;
    findSubscriptions(gymId: string, filters?: string | {
        studentId?: string;
        status?: string;
    }): Promise<({
        student: {
            user: {
                id: string;
                name: string;
                email: string;
                phone: string | null;
                active: boolean;
                createdAt: Date;
            } | null;
        } & {
            id: string;
            userId: string | null;
            gymId: string;
            cpf: string | null;
            photoUrl: string | null;
            birthDate: Date | null;
            gender: string | null;
            goal: string | null;
            level: string | null;
            status: import(".prisma/client").$Enums.StudentStatus;
            enrollmentDate: Date;
            consentHealth: boolean;
            consentComm: boolean;
            consentBiometry: boolean;
        };
    } & {
        id: string;
        gymId: string;
        status: import(".prisma/client").$Enums.SubscriptionStatus;
        studentId: string;
        amount: number;
        planName: string;
        gatewaySubId: string | null;
        nextBillingAt: Date | null;
        startedAt: Date;
    })[]>;
    createCharge(dto: CreateChargeDto, gymId: string, actorUserId?: string): Promise<{
        id: string;
        gymId: string;
        status: import(".prisma/client").$Enums.ChargeStatus;
        studentId: string;
        gatewayRequestId: string | null;
        subscriptionId: string | null;
        gatewayProviderCode: string | null;
        gatewayConnectionId: string | null;
        gatewayChargeId: string | null;
        gatewayCheckoutExpiresAt: Date | null;
        amount: number;
        dueDate: Date | null;
        paidAt: Date | null;
        paymentMethod: string | null;
        pixQrCode: string | null;
        paymentLink: string | null;
    }>;
    payCharge(chargeId: string, dto: PayChargeDto, gymId: string, actorUserId?: string, verifiedProviderEvidence?: {
        connectionId: string;
        paymentRef: string;
    }, transaction?: Prisma.TransactionClient): Promise<{
        charge: {
            id: string;
            gymId: string;
            status: import(".prisma/client").$Enums.ChargeStatus;
            studentId: string;
            gatewayRequestId: string | null;
            subscriptionId: string | null;
            gatewayProviderCode: string | null;
            gatewayConnectionId: string | null;
            gatewayChargeId: string | null;
            gatewayCheckoutExpiresAt: Date | null;
            amount: number;
            dueDate: Date | null;
            paidAt: Date | null;
            paymentMethod: string | null;
            pixQrCode: string | null;
            paymentLink: string | null;
        } | null;
        transaction: {
            id: string;
            description: string;
            createdAt: Date;
            gymId: string;
            status: import(".prisma/client").$Enums.TransactionStatus;
            studentId: string | null;
            amount: number;
            dueDate: Date | null;
            paidAt: Date | null;
            paymentMethod: string | null;
            source: string | null;
            type: import(".prisma/client").$Enums.TransactionType;
            accountId: string | null;
            categoryId: string | null;
            sourceId: string | null;
            supplierId: string | null;
            receiptUrl: string | null;
            createdBy: string | null;
        };
        fiscalHandoff: {
            readonly contractVersion: "v1";
            readonly hostNamespace: "fm.iron";
            readonly packId: "iron";
            readonly useCaseId: "recurring-membership-billing" | "membership-billing";
            readonly operationKind: "membership" | "recurring_charge";
            readonly documentKind: "nfse";
            readonly state: "PENDING_CAPABILITY";
            readonly capabilitiesPath: "/v1/capabilities/query";
            readonly issuancePath: "/v1/issuances";
            readonly readinessRequiredBeforeIssuance: true;
            readonly fiscalScopeBindingRequired: true;
            readonly idempotencyKey: `iron:charge:${string}:nfse:v1`;
            readonly source: {
                readonly gymId: string;
                readonly chargeId: string;
                readonly transactionId: string;
                readonly studentId: string;
                readonly subscriptionId: string | null;
                readonly amountMinor: number;
                readonly paidAt: string | null;
                readonly paymentMethod: string | null;
            };
        };
        fiscalHandoffRecordId: string;
        idempotent: boolean;
    }>;
    refundVerifiedGatewayCharge(chargeId: string, gymId: string, actorUserId: string | undefined, evidence: {
        connectionId: string;
        paymentRef: string;
        refundedAmount: number;
    }): Promise<{
        chargeId: string;
        reversalTransactionId: string;
        idempotent: boolean;
    }>;
    findAllCharges(gymId: string, filters?: string | {
        studentId?: string;
        status?: string;
        dueFrom?: string;
        dueTo?: string;
        overdue?: string;
    }): Promise<{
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
    findTransactions(gymId: string, filters?: {
        studentId?: string;
        accountId?: string;
        status?: string;
        type?: string;
        from?: string;
        to?: string;
    }): Promise<{
        id: string;
        description: string;
        createdAt: Date;
        status: import(".prisma/client").$Enums.TransactionStatus;
        studentId: string | null;
        amount: number;
        dueDate: Date | null;
        paidAt: Date | null;
        paymentMethod: string | null;
        source: string | null;
        type: import(".prisma/client").$Enums.TransactionType;
        accountId: string | null;
        sourceId: string | null;
        receiptUrl: string | null;
        account: {
            id: string;
            name: string;
            type: string;
        } | null;
    }[]>;
}
