"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.FinancialModule = void 0;
const reception_controller_1 = require("../reception/reception.controller");
const reception_service_1 = require("../reception/reception.service");
const common_1 = require("@nestjs/common");
const financial_controller_1 = require("./financial.controller");
const stripe_payment_webhook_controller_1 = require("./stripe-payment-webhook.controller");
const mercado_pago_payment_webhook_controller_1 = require("./mercado-pago-payment-webhook.controller");
const mercado_pago_payment_webhook_inbox_service_1 = require("./mercado-pago-payment-webhook-inbox.service");
const stripe_payment_webhook_inbox_service_1 = require("./stripe-payment-webhook-inbox.service");
const financial_service_1 = require("./financial.service");
const prisma_module_1 = require("../../prisma/prisma.module");
const audit_service_1 = require("../../common/audit/audit.service");
const integrations_module_1 = require("../integrations/integrations.module");
const tenant_payment_checkout_service_1 = require("./tenant-payment-checkout.service");
const tenant_payment_reconciliation_service_1 = require("./tenant-payment-reconciliation.service");
const tenant_payment_webhook_reconcile_service_1 = require("./tenant-payment-webhook-reconcile.service");
const tenant_payment_reconciliation_automation_service_1 = require("./tenant-payment-reconciliation-automation.service");
const tenant_payment_provider_adapter_1 = require("./tenant-payment-provider-adapter");
const mercado_pago_checkout_adapter_1 = require("./mercado-pago-checkout.adapter");
const stripe_checkout_adapter_1 = require("./stripe-checkout.adapter");
const auth_module_1 = require("../auth/auth.module");
const fiscal_scope_binding_service_1 = require("./fiscal-scope-binding.service");
const fiscal_bridge_contract_1 = require("./fiscal-bridge.contract");
const fiscal_bridge_dispatch_service_1 = require("./fiscal-bridge-dispatch.service");
const fiscal_a1_delegation_service_1 = require("./fiscal-a1-delegation.service");
const fiscal_bridge_maintenance_service_1 = require("./fiscal-bridge-maintenance.service");
const fiscal_reconciliation_cancellation_service_1 = require("./fiscal-reconciliation-cancellation.service");
let FinancialModule = class FinancialModule {
};
exports.FinancialModule = FinancialModule;
exports.FinancialModule = FinancialModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule, integrations_module_1.IntegrationsModule, auth_module_1.AuthModule],
        controllers: [reception_controller_1.ReceptionController, financial_controller_1.FinancialController, stripe_payment_webhook_controller_1.StripePaymentWebhookController, mercado_pago_payment_webhook_controller_1.MercadoPagoPaymentWebhookController],
        providers: [
            financial_service_1.FinancialService,
            reception_service_1.ReceptionService,
            stripe_payment_webhook_inbox_service_1.StripePaymentWebhookInboxService,
            mercado_pago_payment_webhook_inbox_service_1.MercadoPagoPaymentWebhookInboxService,
            tenant_payment_checkout_service_1.TenantPaymentCheckoutService,
            tenant_payment_reconciliation_service_1.TenantPaymentReconciliationService,
            tenant_payment_webhook_reconcile_service_1.TenantPaymentWebhookReconcileService,
            tenant_payment_reconciliation_automation_service_1.TenantPaymentReconciliationAutomationService,
            tenant_payment_provider_adapter_1.TenantPaymentProviderAdapterRegistry,
            mercado_pago_checkout_adapter_1.MercadoPagoCheckoutAdapter,
            stripe_checkout_adapter_1.StripeCheckoutAdapter,
            fiscal_scope_binding_service_1.FiscalScopeBindingService,
            fiscal_bridge_contract_1.FiscalBridgeHttpTransport,
            fiscal_bridge_dispatch_service_1.FiscalBridgeDispatchService,
            fiscal_a1_delegation_service_1.FiscalA1DelegationService,
            fiscal_bridge_maintenance_service_1.FiscalBridgeMaintenanceService,
            fiscal_reconciliation_cancellation_service_1.FiscalReconciliationCancellationService,
            audit_service_1.AuditService,
        ],
        exports: [
            financial_service_1.FinancialService,
            tenant_payment_checkout_service_1.TenantPaymentCheckoutService,
            fiscal_scope_binding_service_1.FiscalScopeBindingService,
            fiscal_bridge_dispatch_service_1.FiscalBridgeDispatchService,
            fiscal_reconciliation_cancellation_service_1.FiscalReconciliationCancellationService,
        ],
    })
], FinancialModule);
//# sourceMappingURL=financial.module.js.map