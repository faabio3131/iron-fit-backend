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
exports.SchedulesController = void 0;
const common_1 = require("@nestjs/common");
const schedules_service_1 = require("./schedules.service");
const create_schedule_slot_dto_1 = require("./dto/create-schedule-slot.dto");
const book_student_dto_1 = require("./dto/book-student.dto");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const roles_guard_1 = require("../../common/guards/roles.guard");
const roles_decorator_1 = require("../../common/decorators/roles.decorator");
const current_user_decorator_1 = require("../../common/decorators/current-user.decorator");
const tenant_operation_scope_1 = require("../../common/security/tenant-operation-scope");
let SchedulesController = class SchedulesController {
    schedulesService;
    constructor(schedulesService) {
        this.schedulesService = schedulesService;
    }
    createSlot(dto, user) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId: dto.gymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.schedulesService.createSlot(dto, gymId);
    }
    findAllSlots(user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.schedulesService.findAllSlots(gymId);
    }
    findAllSchedules(user, from, to, status, studentId, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.schedulesService.findAllSchedules(gymId, {
            from,
            to,
            status,
            studentId,
        });
    }
    findByStudent(studentId, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.schedulesService.findByStudent(studentId, gymId);
    }
    book(dto, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.schedulesService.book(dto, gymId);
    }
    checkIn(id, user, requestedGymId) {
        const gymId = (0, tenant_operation_scope_1.resolveTenantOperationGymId)({
            activeGymId: user.activeGymId ?? user.gymId,
            requestedGymId,
            isSuperAdmin: user.isSuperAdmin === true,
        });
        return this.schedulesService.checkIn(id, gymId);
    }
};
exports.SchedulesController = SchedulesController;
__decorate([
    (0, common_1.Post)('schedule-slots'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_schedule_slot_dto_1.CreateScheduleSlotDto, Object]),
    __metadata("design:returntype", void 0)
], SchedulesController.prototype, "createSlot", null);
__decorate([
    (0, common_1.Get)('schedule-slots'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION', 'TRAINER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String]),
    __metadata("design:returntype", void 0)
], SchedulesController.prototype, "findAllSlots", null);
__decorate([
    (0, common_1.Get)('schedules'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION', 'TRAINER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Query)('from')),
    __param(2, (0, common_1.Query)('to')),
    __param(3, (0, common_1.Query)('status')),
    __param(4, (0, common_1.Query)('studentId')),
    __param(5, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, String, String, String]),
    __metadata("design:returntype", void 0)
], SchedulesController.prototype, "findAllSchedules", null);
__decorate([
    (0, common_1.Get)('students/:studentId/schedules'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION', 'TRAINER'),
    __param(0, (0, common_1.Param)('studentId')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], SchedulesController.prototype, "findByStudent", null);
__decorate([
    (0, common_1.Post)('schedules'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [book_student_dto_1.BookStudentDto, Object, String]),
    __metadata("design:returntype", void 0)
], SchedulesController.prototype, "book", null);
__decorate([
    (0, common_1.Patch)('schedules/:id/check-in'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __param(2, (0, common_1.Query)('gymId')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object, String]),
    __metadata("design:returntype", void 0)
], SchedulesController.prototype, "checkIn", null);
exports.SchedulesController = SchedulesController = __decorate([
    (0, common_1.Controller)(),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [schedules_service_1.SchedulesService])
], SchedulesController);
//# sourceMappingURL=schedules.controller.js.map