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
exports.AccessController = void 0;
const common_1 = require("@nestjs/common");
const access_service_1 = require("./access.service");
const create_credential_dto_1 = require("./dto/create-credential.dto");
const register_physical_device_dto_1 = require("./dto/register-physical-device.dto");
const physical_device_admin_service_1 = require("./hardware/physical-device-admin.service");
const step_up_guard_1 = require("../auth/guards/step-up.guard");
const scan_dto_1 = require("./dto/scan.dto");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const roles_guard_1 = require("../../common/guards/roles.guard");
const roles_decorator_1 = require("../../common/decorators/roles.decorator");
const current_user_decorator_1 = require("../../common/decorators/current-user.decorator");
const tenant_operation_scope_1 = require("../../common/security/tenant-operation-scope");
let AccessController = class AccessController {
    accessService;
    physicalDevices;
    constructor(accessService, physicalDevices) {
        this.accessService = accessService;
        this.physicalDevices = physicalDevices;
    }
    findRecentEvents(user, requestedGymId, studentId, deviceId, allowed, from, to) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.accessService.findRecentEvents(gymId, {
            studentId,
            deviceId,
            allowed,
            from,
            to,
        });
    }
    findCredentials(user, studentId, active, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.accessService.findCredentials(gymId, { studentId, active });
    }
    revokeCredential(id, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.accessService.revokeCredential(id, gymId, user.id);
    }
    findDevices(user, active, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.accessService.findDevices(gymId, { active });
    }
    createCredential(dto, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.accessService.createCredential(dto, gymId, user.id);
    }
    provisionDeviceToken(deviceId, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.accessService.provisionDeviceToken(deviceId, gymId, user.id);
    }
    registerPhysicalDevice(user, dto, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.physicalDevices.register(gymId, user.id, dto);
    }
    configurePhysicalFirmware(user, deviceId, dto, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.physicalDevices.configureFirmware(gymId, user.id, deviceId, dto);
    }
    setPhysicalDeviceActive(user, deviceId, dto, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.physicalDevices.setActive(gymId, user.id, deviceId, dto.active);
    }
    provisionInactivePhysicalDevice(deviceId, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.accessService.provisionDeviceToken(deviceId, gymId, user.id, true);
    }
    scan(dto) {
        return this.accessService.scan(dto);
    }
};
exports.AccessController = AccessController;
__decorate([
    (0, common_1.Get)('events'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __param(2, (0, common_1.Query)('studentId')),
    __param(3, (0, common_1.Query)('deviceId')),
    __param(4, (0, common_1.Query)('allowed')),
    __param(5, (0, common_1.Query)('from')),
    __param(6, (0, common_1.Query)('to')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "findRecentEvents", null);
__decorate([
    (0, common_1.Get)('credentials'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('studentId')),
    __param(2, (0, common_1.Query)('active')),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "findCredentials", null);
__decorate([
    (0, common_1.Patch)('credentials/:id/revoke'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "revokeCredential", null);
__decorate([
    (0, common_1.Get)('devices'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('active')),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "findDevices", null);
__decorate([
    (0, common_1.Post)('credentials'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_credential_dto_1.CreateCredentialDto, Object, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "createCredential", null);
__decorate([
    (0, common_1.Post)('devices/:deviceId/token'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER'),
    __param(0, (0, common_1.Param)('deviceId')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "provisionDeviceToken", null);
__decorate([
    (0, common_1.Post)('devices'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard, step_up_guard_1.StepUpGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, register_physical_device_dto_1.RegisterPhysicalDeviceDto, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "registerPhysicalDevice", null);
__decorate([
    (0, common_1.Patch)('devices/:deviceId/firmware'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard, step_up_guard_1.StepUpGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('deviceId')),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, register_physical_device_dto_1.ConfigurePhysicalFirmwareDto, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "configurePhysicalFirmware", null);
__decorate([
    (0, common_1.Patch)('devices/:deviceId/active'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard, step_up_guard_1.StepUpGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('deviceId')),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, register_physical_device_dto_1.SetPhysicalDeviceActiveDto, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "setPhysicalDeviceActive", null);
__decorate([
    (0, common_1.Post)('devices/:deviceId/provision'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard, step_up_guard_1.StepUpGuard),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER'),
    __param(0, (0, common_1.Param)('deviceId')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "provisionInactivePhysicalDevice", null);
__decorate([
    (0, common_1.Post)('scan'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [scan_dto_1.ScanDto]),
    __metadata("design:returntype", void 0)
], AccessController.prototype, "scan", null);
exports.AccessController = AccessController = __decorate([
    (0, common_1.Controller)('access'),
    __metadata("design:paramtypes", [access_service_1.AccessService, physical_device_admin_service_1.PhysicalDeviceAdminService])
], AccessController);
//# sourceMappingURL=access.controller.js.map