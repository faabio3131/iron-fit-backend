"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CommunicationModule = void 0;
const common_1 = require("@nestjs/common");
const communication_controller_1 = require("./communication.controller");
const communication_service_1 = require("./communication.service");
const prisma_module_1 = require("../../prisma/prisma.module");
const audit_service_1 = require("../../common/audit/audit.service");
const integrations_module_1 = require("../integrations/integrations.module");
const communication_dispatch_adapter_1 = require("./communication-dispatch-adapter");
const communication_dispatch_service_1 = require("./communication-dispatch.service");
let CommunicationModule = class CommunicationModule {
};
exports.CommunicationModule = CommunicationModule;
exports.CommunicationModule = CommunicationModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule, integrations_module_1.IntegrationsModule],
        controllers: [communication_controller_1.CommunicationController],
        providers: [
            communication_service_1.CommunicationService,
            communication_dispatch_service_1.CommunicationDispatchService,
            communication_dispatch_adapter_1.ExternalCommunicationAdapterRegistry,
            communication_dispatch_adapter_1.MetaWhatsAppCommunicationAdapter,
            communication_dispatch_adapter_1.EvolutionWhatsAppCommunicationAdapter,
            audit_service_1.AuditService,
        ],
        exports: [communication_service_1.CommunicationService, communication_dispatch_service_1.CommunicationDispatchService, communication_dispatch_adapter_1.ExternalCommunicationAdapterRegistry],
    })
], CommunicationModule);
//# sourceMappingURL=communication.module.js.map