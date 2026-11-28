"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AccessModule = void 0;
const access_terminal_controller_1 = require("./access-terminal.controller");
const access_terminal_service_1 = require("./access-terminal.service");
const common_1 = require("@nestjs/common");
const access_controller_1 = require("./access.controller");
const access_service_1 = require("./access.service");
const physical_access_coordinator_1 = require("./hardware/physical-access-coordinator");
const physical_access_driver_1 = require("./hardware/physical-access-driver");
const auth_module_1 = require("../auth/auth.module");
const physical_gateway_controller_1 = require("./hardware/physical-gateway.controller");
const physical_gateway_service_1 = require("./hardware/physical-gateway.service");
const physical_access_recovery_service_1 = require("./hardware/physical-access-recovery.service");
const physical_device_admin_service_1 = require("./hardware/physical-device-admin.service");
const prisma_module_1 = require("../../prisma/prisma.module");
let AccessModule = class AccessModule {
};
exports.AccessModule = AccessModule;
exports.AccessModule = AccessModule = __decorate([
    (0, common_1.Module)({
        imports: [prisma_module_1.PrismaModule, auth_module_1.AuthModule],
        controllers: [access_terminal_controller_1.AccessTerminalController, access_controller_1.AccessController, physical_gateway_controller_1.PhysicalGatewayController],
        providers: [access_terminal_service_1.AccessTerminalService, access_service_1.AccessService, physical_access_driver_1.PhysicalAccessDriverRegistry, physical_access_coordinator_1.PhysicalAccessCoordinator, physical_device_admin_service_1.PhysicalDeviceAdminService, physical_access_recovery_service_1.PhysicalAccessRecoveryService, physical_gateway_service_1.PhysicalGatewayService],
        exports: [access_service_1.AccessService, physical_access_coordinator_1.PhysicalAccessCoordinator, physical_access_driver_1.PhysicalAccessDriverRegistry, physical_access_recovery_service_1.PhysicalAccessRecoveryService],
    })
], AccessModule);
//# sourceMappingURL=access.module.js.map