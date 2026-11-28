import { FinancialService } from './financial.service';
import { StripePaymentWebhookInboxService } from './stripe-payment-webhook-inbox.service';
import { CreateFinancialAccountDto } from './dto/create-financial-account.dto';
import { CreateSubscriptionDto } from './dto/create-subscription.dto';
import { CreateChargeDto } from './dto/create-charge.dto';
import { PayChargeDto } from './dto/pay-charge.dto';
import { CreateChargePaymentSessionDto } from './dto/create-charge-payment-session.dto';
import { TenantPaymentCheckoutService } from './tenant-payment-checkout.service';
import { TenantPaymentReconciliationService } from './tenant-payment-reconciliation.service';
import { TenantPaymentWebhookReconcileService } from './tenant-payment-webhook-reconcile.service';
import { TenantPaymentReconciliationAutomationService } from './tenant-payment-reconciliation-automation.service';
import { ConfigurePaymentAutomationDto } from './dto/configure-payment-automation.dto';
import { ReconcileWebhookEventDto } from './dto/reconcile-webhook-event.dto';
import { ReconcileChargePaymentDto } from './dto/reconcile-charge-payment.dto';
import { FiscalScopeBindingService } from './fiscal-scope-binding.service';
import { UpsertFiscalScopeBindingDto } from './dto/upsert-fiscal-scope-binding.dto';
import { CancelFiscalHandoffDto } from './dto/cancel-fiscal-handoff.dto';
import { FiscalReconciliationCancellationService } from './fiscal-reconciliation-cancellation.service';
import { FiscalBridgeDispatchService } from './fiscal-bridge-dispatch.service';
import { FiscalA1DelegationService } from './fiscal-a1-delegation.service';
declare class WithdrawFiscalA1Dto {
    requestId: string;
}
export declare class FinancialController {
    private financialService;
    private webhookInbox;
    private tenantPaymentCheckout;
    private tenantPaymentReconciliation;
    private webhookReconciliation;
    private paymentAutomation;
    private fiscalScopeBinding;
    private fiscalLifecycle;
    private fiscalBridgeDispatch;
    private fiscalA1Delegation;
    constructor(financialService: FinancialService, webhookInbox: StripePaymentWebhookInboxService, tenantPaymentCheckout: TenantPaymentCheckoutService, tenantPaymentReconciliation: TenantPaymentReconciliationService, webhookReconciliation: TenantPaymentWebhookReconcileService, paymentAutomation: TenantPaymentReconciliationAutomationService, fiscalScopeBinding: FiscalScopeBindingService, fiscalLifecycle: FiscalReconciliationCancellationService, fiscalBridgeDispatch: FiscalBridgeDispatchService, fiscalA1Delegation: FiscalA1DelegationService);
    private resolveGymId;
    createAccount(dto: CreateFinancialAccountDto, user: any): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        type: string;
        initialBalance: number;
    }>;
    findAllAccounts(user: any, requestedGymId?: string): Promise<{
        id: string;
        name: string;
        active: boolean;
        gymId: string;
        type: string;
        initialBalance: number;
    }[]>;
    createSubscription(dto: CreateSubscriptionDto, user: any, requestedGymId?: string): Promise<{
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
    findSubscriptions(user: any, requestedGymId?: string, studentId?: string, status?: string): Promise<({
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
    createCharge(dto: CreateChargeDto, user: any, requestedGymId?: string): Promise<{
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
    findAllCharges(user: any, requestedGymId?: string, studentId?: string, status?: string, dueFrom?: string, dueTo?: string, overdue?: string): Promise<{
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
    findTransactions(user: any, requestedGymId?: string, studentId?: string, accountId?: string, status?: string, type?: string, from?: string, to?: string): Promise<{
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
    getPaymentAutomationPolicy(user: any, requestedGymId?: string): Promise<{
        gymId: string;
        enabled: boolean;
        accountId: string | null;
    }>;
    configurePaymentAutomation(dto: ConfigurePaymentAutomationDto, user: any, requestedGymId?: string): Promise<{
        gymId: string;
        accountId: string;
        enabled: boolean;
    }>;
    reconcileWebhookEvent(eventId: string, dto: ReconcileWebhookEventDto, user: any, requestedGymId?: string): Promise<{
        eventId: string;
        status: string;
        idempotent: boolean;
        processed?: undefined;
    } | {
        eventId: string;
        status: string;
        processed: boolean;
        idempotent?: undefined;
    }>;
    listGatewayEvents(user: any, requestedGymId?: string): Promise<{
        id: string;
        status: string;
        chargeId: string | null;
        providerCode: string;
        providerEventId: string;
        eventType: string;
        providerObjectRef: string | null;
        receivedAt: Date;
    }[]>;
    listPaymentProviders(user: any, requestedGymId?: string): Promise<{
        connectionId: string;
        providerCode: string;
    }[]>;
    reconcileProviderPayment(id: string, dto: ReconcileChargePaymentDto, user: any, requestedGymId?: string): Promise<{
        chargeId: string;
        providerCode: string;
        status: string;
        booked: boolean;
        reversalBooked: boolean;
        fiscalReviewRequired: boolean;
        idempotent: boolean;
        reversalTransactionId: string;
        requiresReview?: undefined;
        providerPaymentRef?: undefined;
    } | {
        chargeId: string;
        providerCode: string;
        status: string;
        booked: boolean;
        requiresReview: boolean;
        fiscalReviewRequired: boolean;
        reversalBooked?: undefined;
        idempotent?: undefined;
        reversalTransactionId?: undefined;
        providerPaymentRef?: undefined;
    } | {
        chargeId: string;
        providerCode: string;
        status: "PENDING" | "REVERSED";
        booked: boolean;
        reversalBooked?: undefined;
        fiscalReviewRequired?: undefined;
        idempotent?: undefined;
        reversalTransactionId?: undefined;
        requiresReview?: undefined;
        providerPaymentRef?: undefined;
    } | {
        chargeId: string;
        providerCode: string;
        providerPaymentRef: string;
        status: string;
        booked: boolean;
        idempotent: boolean;
        reversalBooked?: undefined;
        fiscalReviewRequired?: undefined;
        reversalTransactionId?: undefined;
        requiresReview?: undefined;
    }>;
    createPaymentSession(id: string, dto: CreateChargePaymentSessionDto, user: any, requestedGymId?: string): Promise<{
        chargeId: string;
        providerCode: string | null;
        providerChargeRef: string;
        checkoutUrl: string | null;
        pixQrCode: string | null;
        expiresAt: Date | null;
        idempotent: boolean;
    }>;
    upsertFiscalScopeBinding(dto: UpsertFiscalScopeBindingDto, user: any, requestedGymId?: string): Promise<{
        id: string;
        gymId: string;
        environment: import(".prisma/client").$Enums.IntegrationEnvironment;
        externalTenantId: string;
        externalUnitId: string;
        active: boolean;
        updatedAt: Date;
    }>;
    getFiscalScopeBinding(user: any, requestedGymId?: string): Promise<{
        id: string;
        gymId: string;
        environment: import(".prisma/client").$Enums.IntegrationEnvironment;
        externalTenantId: string;
        externalUnitId: string;
        active: boolean;
        updatedAt: Date;
    }>;
    prepareFiscalA1Delegation(user: any): Promise<{
        status: "PENDING_UPLOAD";
        delegationToken: string;
        expiresAt: string;
        uploadUrl: string;
        credentialCustody: "NFCORE_DIRECT_VAULT";
        officialHomologation: "NOT_VERIFIED";
    }>;
    withdrawFiscalA1(user: any, dto: WithdrawFiscalA1Dto): Promise<{
        status: "WITHDRAWN";
        officialRevocation: "NOT_PERFORMED";
        officialHomologation: "NOT_VERIFIED";
    }>;
    fiscalA1Status(user: any): Promise<{
        status: string;
        expiresAt: unknown;
        source: "NFCORE_VAULT_READBACK";
        officialHomologation: "NOT_VERIFIED";
    }>;
    fiscalActivationReadiness(user: any, requestedGymId?: string): Promise<{
        status: "SCOPE_BINDING_REQUIRED";
        environment: import(".prisma/client").$Enums.IntegrationEnvironment;
        documentKind: "nfse";
        bindingConfigured: boolean;
        bridgeReachable: boolean;
        certificateStatus: "NOT_VERIFIED";
        municipalityStatus: "NOT_VERIFIED";
        capabilityReadiness: string | null;
        capabilityVersion: string | null;
        checkedAt: string | null;
    } | {
        bindingConfigured: boolean;
        status: "BRIDGE_UNAVAILABLE";
        environment: import(".prisma/client").$Enums.IntegrationEnvironment;
        documentKind: "nfse";
        bridgeReachable: boolean;
        certificateStatus: "NOT_VERIFIED";
        municipalityStatus: "NOT_VERIFIED";
        capabilityReadiness: string | null;
        capabilityVersion: string | null;
        checkedAt: string | null;
    } | {
        bindingConfigured: boolean;
        bridgeReachable: boolean;
        status: "CAPABILITY_READY" | "CAPABILITY_NOT_READY";
        capabilityReadiness: "CONTRACT_ONLY" | "HOMOLOGATION_READY" | "PRODUCTION_APPROVED";
        capabilityVersion: string;
        checkedAt: string;
        environment: import(".prisma/client").$Enums.IntegrationEnvironment;
        documentKind: "nfse";
        certificateStatus: "NOT_VERIFIED";
        municipalityStatus: "NOT_VERIFIED";
    } | {
        bindingConfigured: boolean;
        status: "CAPABILITY_UNAVAILABLE";
        environment: import(".prisma/client").$Enums.IntegrationEnvironment;
        documentKind: "nfse";
        bridgeReachable: boolean;
        certificateStatus: "NOT_VERIFIED";
        municipalityStatus: "NOT_VERIFIED";
        capabilityReadiness: string | null;
        capabilityVersion: string | null;
        checkedAt: string | null;
    }>;
    fiscalOperationalUsage(user: any, requestedGymId?: string): Promise<{
        periodStart: string;
        periodEndExclusive: string;
        timezone: "UTC";
        authorizedCount: number;
        cancelledCount: number;
        source: "IRON_FISCAL_HANDOFF";
        billingStatus: "NOT_A_COMMERCIAL_METER";
    }>;
    listFiscalHandoffs(user: any, requestedGymId?: string, status?: string): Promise<{
        id: string;
        createdAt: Date;
        updatedAt: Date;
        status: import(".prisma/client").$Enums.FiscalHandoffStatus;
        paymentMethod: string | null;
        charge: {
            student: {
                id: string;
                user: {
                    name: string;
                    email: string;
                } | null;
            };
        };
        chargeId: string;
        operationKind: string;
        documentKind: string;
        amountMinor: number;
        currency: string;
        settledAt: Date | null;
        providerDocumentId: string | null;
        cancellationRejectionCode: string | null;
        cancellationRejectionMessage: string | null;
        reconciliationIssueCodes: import("@prisma/client/runtime/library").JsonValue;
        attemptCount: number;
        nextAttemptAt: Date | null;
        lastAttemptAt: Date | null;
        lastErrorCode: string | null;
        authorizedAt: Date | null;
        cancelledAt: Date | null;
        reconciledAt: Date | null;
    }[]>;
    cancelFiscalHandoff(id: string, dto: CancelFiscalHandoffDto, user: any, requestedGymId?: string): Promise<{
        id: string;
        status: "CANCELLED";
        idempotent: boolean;
        providerStatus?: undefined;
    } | {
        id: string;
        status: "CANCELLATION_PENDING";
        idempotent: boolean;
        providerStatus?: undefined;
    } | {
        id: string;
        status: "AUTHORIZED" | "RECONCILED" | "CANCELLATION_PENDING";
        providerStatus: "accepted" | "pending" | "rejected";
        idempotent: boolean;
    }>;
    payCharge(id: string, dto: PayChargeDto, user: any, requestedGymId?: string): Promise<{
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
}
export {};
