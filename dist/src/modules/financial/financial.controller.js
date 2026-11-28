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
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FinancialController = void 0;
const common_1 = require("@nestjs/common");
const class_validator_1 = require("class-validator");
const financial_service_1 = require("./financial.service");
const stripe_payment_webhook_inbox_service_1 = require("./stripe-payment-webhook-inbox.service");
const create_financial_account_dto_1 = require("./dto/create-financial-account.dto");
const create_subscription_dto_1 = require("./dto/create-subscription.dto");
const create_charge_dto_1 = require("./dto/create-charge.dto");
const pay_charge_dto_1 = require("./dto/pay-charge.dto");
const create_charge_payment_session_dto_1 = require("./dto/create-charge-payment-session.dto");
const tenant_payment_checkout_service_1 = require("./tenant-payment-checkout.service");
const tenant_payment_reconciliation_service_1 = require("./tenant-payment-reconciliation.service");
const tenant_payment_webhook_reconcile_service_1 = require("./tenant-payment-webhook-reconcile.service");
const tenant_payment_reconciliation_automation_service_1 = require("./tenant-payment-reconciliation-automation.service");
const configure_payment_automation_dto_1 = require("./dto/configure-payment-automation.dto");
const reconcile_webhook_event_dto_1 = require("./dto/reconcile-webhook-event.dto");
const reconcile_charge_payment_dto_1 = require("./dto/reconcile-charge-payment.dto");
const fiscal_scope_binding_service_1 = require("./fiscal-scope-binding.service");
const upsert_fiscal_scope_binding_dto_1 = require("./dto/upsert-fiscal-scope-binding.dto");
const cancel_fiscal_handoff_dto_1 = require("./dto/cancel-fiscal-handoff.dto");
const fiscal_reconciliation_cancellation_service_1 = require("./fiscal-reconciliation-cancellation.service");
const fiscal_bridge_dispatch_service_1 = require("./fiscal-bridge-dispatch.service");
const fiscal_a1_delegation_service_1 = require("./fiscal-a1-delegation.service");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const roles_guard_1 = require("../../common/guards/roles.guard");
const step_up_guard_1 = require("../auth/guards/step-up.guard");
const roles_decorator_1 = require("../../common/decorators/roles.decorator");
const current_user_decorator_1 = require("../../common/decorators/current-user.decorator");
const tenant_operation_scope_1 = require("../../common/security/tenant-operation-scope");
class WithdrawFiscalA1Dto {
    requestId;
}
__decorate([
    (0, class_validator_1.IsUUID)('4'),
    __metadata("design:type", String)
], WithdrawFiscalA1Dto.prototype, "requestId", void 0);
let FinancialController = class FinancialController {
    financialService;
    webhookInbox;
    tenantPaymentCheckout;
    tenantPaymentReconciliation;
    webhookReconciliation;
    paymentAutomation;
    fiscalScopeBinding;
    fiscalLifecycle;
    fiscalBridgeDispatch;
    fiscalA1Delegation;
    constructor(financialService, webhookInbox, tenantPaymentCheckout, tenantPaymentReconciliation, webhookReconciliation, paymentAutomation, fiscalScopeBinding, fiscalLifecycle, fiscalBridgeDispatch, fiscalA1Delegation) {
        this.financialService = financialService;
        this.webhookInbox = webhookInbox;
        this.tenantPaymentCheckout = tenantPaymentCheckout;
        this.tenantPaymentReconciliation = tenantPaymentReconciliation;
        this.webhookReconciliation = webhookReconciliation;
        this.paymentAutomation = paymentAutomation;
        this.fiscalScopeBinding = fiscalScopeBinding;
        this.fiscalLifecycle = fiscalLifecycle;
        this.fiscalBridgeDispatch = fiscalBridgeDispatch;
        this.fiscalA1Delegation = fiscalA1Delegation;
    }
    resolveGymId(user, requestedGymId) {
        return (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
    }
    createAccount(dto, user) {
        const gymId = this.resolveGymId(user, dto.gymId);
        return this.financialService.createAccount(dto, gymId, user.id);
    }
    findAllAccounts(user, requestedGymId) {
        return this.financialService.findAllAccounts(this.resolveGymId(user, requestedGymId));
    }
    createSubscription(dto, user, requestedGymId) {
        return this.financialService.createSubscription(dto, this.resolveGymId(user, requestedGymId), user.id);
    }
    findSubscriptions(user, requestedGymId, studentId, status) {
        return this.financialService.findSubscriptions(this.resolveGymId(user, requestedGymId), { studentId, status });
    }
    createCharge(dto, user, requestedGymId) {
        return this.financialService.createCharge(dto, this.resolveGymId(user, requestedGymId), user.id);
    }
    findAllCharges(user, requestedGymId, studentId, status, dueFrom, dueTo, overdue) {
        return this.financialService.findAllCharges(this.resolveGymId(user, requestedGymId), { studentId, status, dueFrom, dueTo, overdue });
    }
    findTransactions(user, requestedGymId, studentId, accountId, status, type, from, to) {
        return this.financialService.findTransactions(this.resolveGymId(user, requestedGymId), { studentId, accountId, status, type, from, to });
    }
    getPaymentAutomationPolicy(user, requestedGymId) {
        return this.paymentAutomation.getPolicy(this.resolveGymId(user, requestedGymId));
    }
    configurePaymentAutomation(dto, user, requestedGymId) {
        return this.paymentAutomation.configure(this.resolveGymId(user, requestedGymId), dto.accountId, dto.enabled, user.id);
    }
    reconcileWebhookEvent(eventId, dto, user, requestedGymId) {
        return this.webhookReconciliation.processEvent(eventId, dto.accountId, this.resolveGymId(user, requestedGymId), user.id);
    }
    listGatewayEvents(user, requestedGymId) {
        return this.webhookInbox.listForGym(this.resolveGymId(user, requestedGymId));
    }
    listPaymentProviders(user, requestedGymId) {
        return this.tenantPaymentCheckout.listAvailableProviders(this.resolveGymId(user, requestedGymId));
    }
    reconcileProviderPayment(id, dto, user, requestedGymId) {
        return this.tenantPaymentReconciliation.reconcile(id, dto.accountId, this.resolveGymId(user, requestedGymId), user.id);
    }
    createPaymentSession(id, dto, user, requestedGymId) {
        return this.tenantPaymentCheckout.createSession(id, dto, this.resolveGymId(user, requestedGymId), user.id);
    }
    upsertFiscalScopeBinding(dto, user, requestedGymId) {
        return this.fiscalScopeBinding.upsert(this.resolveGymId(user, requestedGymId), user.id, dto);
    }
    getFiscalScopeBinding(user, requestedGymId) {
        return this.fiscalScopeBinding.getSafe(this.resolveGymId(user, requestedGymId));
    }
    prepareFiscalA1Delegation(user) {
        return this.fiscalA1Delegation.prepare(this.resolveGymId(user), user.id);
    }
    withdrawFiscalA1(user, dto) {
        return this.fiscalA1Delegation.withdraw(this.resolveGymId(user), user.id, dto.requestId);
    }
    fiscalA1Status(user) {
        return this.fiscalA1Delegation.status(this.resolveGymId(user));
    }
    fiscalActivationReadiness(user, requestedGymId) {
        return this.fiscalBridgeDispatch.inspectActivationReadiness(this.resolveGymId(user, requestedGymId));
    }
    fiscalOperationalUsage(user, requestedGymId) {
        return this.fiscalLifecycle.getTenantOperationalUsage(this.resolveGymId(user, requestedGymId));
    }
    listFiscalHandoffs(user, requestedGymId, status) {
        return this.fiscalLifecycle.listTenantHandoffs(this.resolveGymId(user, requestedGymId), status);
    }
    cancelFiscalHandoff(id, dto, user, requestedGymId) {
        return this.fiscalLifecycle.requestCancellation(id, this.resolveGymId(user, requestedGymId), user.id, dto);
    }
    payCharge(id, dto, user, requestedGymId) {
        return this.financialService.payCharge(id, dto, this.resolveGymId(user, requestedGymId), user.id);
    }
};
exports.FinancialController = FinancialController;
__decorate([
    (0, common_1.Post)('accounts'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_financial_account_dto_1.CreateFinancialAccountDto, Object]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "createAccount", null);
__decorate([
    (0, common_1.Get)('accounts'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "findAllAccounts", null);
__decorate([
    (0, common_1.Post)('subscriptions'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_subscription_dto_1.CreateSubscriptionDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "createSubscription", null);
__decorate([
    (0, common_1.Get)('subscriptions'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __param(2, (0, common_1.Query)('studentId')),
    __param(3, (0, common_1.Query)('status')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "findSubscriptions", null);
__decorate([
    (0, common_1.Post)('charges'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_charge_dto_1.CreateChargeDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "createCharge", null);
__decorate([
    (0, common_1.Get)('charges'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __param(2, (0, common_1.Query)('studentId')),
    __param(3, (0, common_1.Query)('status')),
    __param(4, (0, common_1.Query)('dueFrom')),
    __param(5, (0, common_1.Query)('dueTo')),
    __param(6, (0, common_1.Query)('overdue')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "findAllCharges", null);
__decorate([
    (0, common_1.Get)('transactions'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __param(2, (0, common_1.Query)('studentId')),
    __param(3, (0, common_1.Query)('accountId')),
    __param(4, (0, common_1.Query)('status')),
    __param(5, (0, common_1.Query)('type')),
    __param(6, (0, common_1.Query)('from')),
    __param(7, (0, common_1.Query)('to')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "findTransactions", null);
__decorate([
    (0, common_1.Get)('automation-policy'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "getPaymentAutomationPolicy", null);
__decorate([
    (0, common_1.Post)('automation-policy'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [configure_payment_automation_dto_1.ConfigurePaymentAutomationDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "configurePaymentAutomation", null);
__decorate([
    (0, common_1.Post)('gateway-events/:id/reconcile'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, reconcile_webhook_event_dto_1.ReconcileWebhookEventDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "reconcileWebhookEvent", null);
__decorate([
    (0, common_1.Get)('gateway-events'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "listGatewayEvents", null);
__decorate([
    (0, common_1.Get)('payment-providers'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "listPaymentProviders", null);
__decorate([
    (0, common_1.Post)('charges/:id/reconcile-payment'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, reconcile_charge_payment_dto_1.ReconcileChargePaymentDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "reconcileProviderPayment", null);
__decorate([
    (0, common_1.Post)('charges/:id/payment-session'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, create_charge_payment_session_dto_1.CreateChargePaymentSessionDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "createPaymentSession", null);
__decorate([
    (0, common_1.Post)('fiscal/scope-binding'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [upsert_fiscal_scope_binding_dto_1.UpsertFiscalScopeBindingDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "upsertFiscalScopeBinding", null);
__decorate([
    (0, common_1.Get)('fiscal/scope-binding'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "getFiscalScopeBinding", null);
__decorate([
    (0, common_1.Post)('fiscal/a1/delegation'),
    (0, common_1.Header)('Cache-Control', 'no-store'),
    (0, roles_decorator_1.Roles)('OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "prepareFiscalA1Delegation", null);
__decorate([
    (0, common_1.Post)('fiscal/a1/withdraw'),
    (0, common_1.Header)('Cache-Control', 'no-store'),
    (0, roles_decorator_1.Roles)('OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, WithdrawFiscalA1Dto]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "withdrawFiscalA1", null);
__decorate([
    (0, common_1.Get)('fiscal/a1/status'),
    (0, common_1.Header)('Cache-Control', 'no-store'),
    (0, roles_decorator_1.Roles)('OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "fiscalA1Status", null);
__decorate([
    (0, common_1.Get)('fiscal/readiness'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "fiscalActivationReadiness", null);
__decorate([
    (0, common_1.Get)('fiscal/usage'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "fiscalOperationalUsage", null);
__decorate([
    (0, common_1.Get)('fiscal/handoffs'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __param(2, (0, common_1.Query)('status')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "listFiscalHandoffs", null);
__decorate([
    (0, common_1.Post)('fiscal/handoffs/:id/cancel'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, cancel_fiscal_handoff_dto_1.CancelFiscalHandoffDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "cancelFiscalHandoff", null);
__decorate([
    (0, common_1.Patch)('charges/:id/pay'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, pay_charge_dto_1.PayChargeDto, Object, String]),
    __metadata("design:returntype", void 0)
], FinancialController.prototype, "payCharge", null);
exports.FinancialController = FinancialController = __decorate([
    (0, common_1.Controller)('financial'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard, step_up_guard_1.StepUpGuard),
    __metadata("design:paramtypes", [financial_service_1.FinancialService,
        stripe_payment_webhook_inbox_service_1.StripePaymentWebhookInboxService,
        tenant_payment_checkout_service_1.TenantPaymentCheckoutService,
        tenant_payment_reconciliation_service_1.TenantPaymentReconciliationService,
        tenant_payment_webhook_reconcile_service_1.TenantPaymentWebhookReconcileService,
        tenant_payment_reconciliation_automation_service_1.TenantPaymentReconciliationAutomationService,
        fiscal_scope_binding_service_1.FiscalScopeBindingService,
        fiscal_reconciliation_cancellation_service_1.FiscalReconciliationCancellationService,
        fiscal_bridge_dispatch_service_1.FiscalBridgeDispatchService,
        fiscal_a1_delegation_service_1.FiscalA1DelegationService])
], FinancialController);
//# sourceMappingURL=financial.controller.js.map