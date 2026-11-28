"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const request_observability_middleware_1 = require("./common/middleware/request-observability.middleware");
const runtime_metrics_service_1 = require("./common/observability/runtime-metrics.service");
const health_controller_1 = require("./health.controller");
const metrics_controller_1 = require("./metrics.controller");
const auth_module_1 = require("./modules/auth/auth.module");
const gyms_module_1 = require("./modules/gyms/gyms.module");
const users_module_1 = require("./modules/users/users.module");
const students_module_1 = require("./modules/students/students.module");
const assessments_module_1 = require("./modules/assessments/assessments.module");
const equipments_module_1 = require("./modules/equipments/equipments.module");
const exercises_module_1 = require("./modules/exercises/exercises.module");
const workouts_module_1 = require("./modules/workouts/workouts.module");
const schedules_module_1 = require("./modules/schedules/schedules.module");
const access_module_1 = require("./modules/access/access.module");
const financial_module_1 = require("./modules/financial/financial.module");
const communication_module_1 = require("./modules/communication/communication.module");
const dashboard_module_1 = require("./modules/dashboard/dashboard.module");
const portal_module_1 = require("./modules/portal/portal.module");
const aggregator_module_1 = require("./modules/aggregator/aggregator.module");
const product_entitlements_module_1 = require("./modules/product-entitlements/product-entitlements.module");
const creator_network_module_1 = require("./modules/creator-network/creator-network.module");
const ai_module_1 = require("./modules/ai/ai.module");
const commercial_module_1 = require("./modules/commercial/commercial.module");
const commercial_launch_module_1 = require("./modules/commercial-launch/commercial-launch.module");
const saas_billing_module_1 = require("./modules/saas-billing/saas-billing.module");
const integrations_module_1 = require("./modules/integrations/integrations.module");
const transactional_email_module_1 = require("./modules/transactional-email/transactional-email.module");
const privacy_governance_module_1 = require("./modules/privacy/privacy-governance.module");
const fm_command_module_1 = require("./modules/fm-command/fm-command.module");
const manager_alerts_module_1 = require("./modules/manager-alerts/manager-alerts.module");
const prisma_module_1 = require("./prisma/prisma.module");
let AppModule = class AppModule {
    configure(consumer) {
        consumer.apply(request_observability_middleware_1.RequestObservabilityMiddleware).forRoutes('*');
    }
};
exports.AppModule = AppModule;
exports.AppModule = AppModule = __decorate([
    (0, common_1.Module)({
        imports: [
            prisma_module_1.PrismaModule,
            config_1.ConfigModule.forRoot({
                isGlobal: true,
                envFilePath: '.env',
            }),
            auth_module_1.AuthModule,
            gyms_module_1.GymsModule,
            users_module_1.UsersModule,
            students_module_1.StudentsModule,
            assessments_module_1.AssessmentsModule,
            equipments_module_1.EquipmentsModule,
            exercises_module_1.ExercisesModule,
            workouts_module_1.WorkoutsModule,
            schedules_module_1.SchedulesModule,
            access_module_1.AccessModule,
            financial_module_1.FinancialModule,
            communication_module_1.CommunicationModule,
            dashboard_module_1.DashboardModule,
            portal_module_1.PortalModule,
            aggregator_module_1.AggregatorModule,
            product_entitlements_module_1.ProductEntitlementsModule,
            creator_network_module_1.CreatorNetworkModule,
            ai_module_1.AiModule,
            commercial_module_1.CommercialModule,
            commercial_launch_module_1.CommercialLaunchModule,
            saas_billing_module_1.SaasBillingModule,
            integrations_module_1.IntegrationsModule,
            transactional_email_module_1.TransactionalEmailModule,
            privacy_governance_module_1.PrivacyGovernanceModule,
            fm_command_module_1.FmCommandModule,
            manager_alerts_module_1.ManagerAlertsModule,
        ],
        controllers: [health_controller_1.HealthController, metrics_controller_1.MetricsController],
        providers: [runtime_metrics_service_1.RuntimeMetricsService, request_observability_middleware_1.RequestObservabilityMiddleware],
    })
], AppModule);
//# sourceMappingURL=app.module.js.map