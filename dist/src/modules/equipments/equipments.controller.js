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
exports.EquipmentsController = void 0;
const common_1 = require("@nestjs/common");
const equipments_service_1 = require("./equipments.service");
const create_equipment_dto_1 = require("./dto/create-equipment.dto");
const update_equipment_operation_dto_1 = require("./dto/update-equipment-operation.dto");
const equipment_catalog_query_dto_1 = require("./dto/equipment-catalog-query.dto");
const select_catalog_equipment_dto_1 = require("./dto/select-catalog-equipment.dto");
const submit_equipment_catalog_candidate_dto_1 = require("./dto/submit-equipment-catalog-candidate.dto");
const equipment_catalog_candidate_query_dto_1 = require("./dto/equipment-catalog-candidate-query.dto");
const review_equipment_catalog_candidate_dto_1 = require("./dto/review-equipment-catalog-candidate.dto");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const roles_guard_1 = require("../../common/guards/roles.guard");
const roles_decorator_1 = require("../../common/decorators/roles.decorator");
const current_user_decorator_1 = require("../../common/decorators/current-user.decorator");
const tenant_operation_scope_1 = require("../../common/security/tenant-operation-scope");
let EquipmentsController = class EquipmentsController {
    equipmentsService;
    constructor(equipmentsService) {
        this.equipmentsService = equipmentsService;
    }
    findCatalog(query, user) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId: query.gymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.findCatalog(query, gymId);
    }
    findCatalogCandidates(query, user) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId: query.gymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.findCatalogCandidates(query, gymId);
    }
    submitCatalogCandidate(dto, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.submitCatalogCandidate(dto, gymId, user.id);
    }
    findGovernanceCatalogCandidates(query) {
        return this.equipmentsService.findGovernanceCatalogCandidates(query);
    }
    reviewCatalogCandidate(candidateId, dto, user) {
        return this.equipmentsService.reviewCatalogCandidate(candidateId, dto, user.id);
    }
    findCompatibleForExercise(exerciseId, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.findCompatibleForExercise(exerciseId, gymId);
    }
    selectCatalog(dto, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.selectCatalog(dto, gymId, user.id);
    }
    deselectCatalog(catalogItemId, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.deselectCatalog(catalogItemId, gymId, user.id);
    }
    create(dto, user) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId: dto.gymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.create(dto, gymId);
    }
    findAll(user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.findAll(gymId);
    }
    findOne(id, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.equipmentsService.findOne(id, gymId);
    }
    updateOperationalStatus(id, dto, user) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({ activeGymId: user.activeGymId ?? user.gymId, isSuperAdmin: false });
        return this.equipmentsService.updateOperationalStatus(id, gymId, user.id, dto.status);
    }
};
exports.EquipmentsController = EquipmentsController;
__decorate([
    (0, common_1.Get)('catalog'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER', 'RECEPTION'),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [equipment_catalog_query_dto_1.EquipmentCatalogQueryDto, Object]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "findCatalog", null);
__decorate([
    (0, common_1.Get)('catalog/candidates'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER'),
    __param(0, (0, common_1.Query)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [equipment_catalog_candidate_query_dto_1.EquipmentCatalogCandidateQueryDto, Object]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "findCatalogCandidates", null);
__decorate([
    (0, common_1.Post)('catalog/candidates'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [submit_equipment_catalog_candidate_dto_1.SubmitEquipmentCatalogCandidateDto, Object, String]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "submitCatalogCandidate", null);
__decorate([
    (0, common_1.Get)('catalog/governance/candidates'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN'),
    __param(0, (0, common_1.Query)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [equipment_catalog_candidate_query_dto_1.EquipmentCatalogCandidateQueryDto]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "findGovernanceCatalogCandidates", null);
__decorate([
    (0, common_1.Post)('catalog/governance/candidates/:candidateId/review'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN'),
    __param(0, (0, common_1.Param)('candidateId', new common_1.ParseUUIDPipe())),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, review_equipment_catalog_candidate_dto_1.ReviewEquipmentCatalogCandidateDto, Object]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "reviewCatalogCandidate", null);
__decorate([
    (0, common_1.Get)('exercises/:exerciseId/compatible'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER', 'RECEPTION'),
    __param(0, (0, common_1.Param)('exerciseId', new common_1.ParseUUIDPipe())),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "findCompatibleForExercise", null);
__decorate([
    (0, common_1.Post)('catalog/selection'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [select_catalog_equipment_dto_1.SelectCatalogEquipmentDto, Object, String]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "selectCatalog", null);
__decorate([
    (0, common_1.Delete)('catalog/:catalogItemId/selection'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER'),
    __param(0, (0, common_1.Param)('catalogItemId', new common_1.ParseUUIDPipe())),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "deselectCatalog", null);
__decorate([
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_equipment_dto_1.CreateEquipmentDto, Object]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER', 'RECEPTION'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "findAll", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER', 'RECEPTION'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "findOne", null);
__decorate([
    (0, common_1.Post)(':id/operational-status'),
    (0, roles_decorator_1.Roles)('OWNER', 'MANAGER'),
    __param(0, (0, common_1.Param)('id', new common_1.ParseUUIDPipe())),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, update_equipment_operation_dto_1.UpdateEquipmentOperationDto, Object]),
    __metadata("design:returntype", void 0)
], EquipmentsController.prototype, "updateOperationalStatus", null);
exports.EquipmentsController = EquipmentsController = __decorate([
    (0, common_1.Controller)('equipments'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [equipments_service_1.EquipmentsService])
], EquipmentsController);
//# sourceMappingURL=equipments.controller.js.map