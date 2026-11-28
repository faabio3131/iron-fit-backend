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
exports.StudentOnboardingController = exports.StudentsController = void 0;
const common_1 = require("@nestjs/common");
const students_service_1 = require("./students.service");
const create_student_dto_1 = require("./dto/create-student.dto");
const accept_student_invite_dto_1 = require("./dto/accept-student-invite.dto");
const update_consents_dto_1 = require("./dto/update-consents.dto");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const roles_guard_1 = require("../../common/guards/roles.guard");
const roles_decorator_1 = require("../../common/decorators/roles.decorator");
const current_user_decorator_1 = require("../../common/decorators/current-user.decorator");
let StudentsController = class StudentsController {
    studentsService;
    constructor(studentsService) {
        this.studentsService = studentsService;
    }
    canReadCpf(user) {
        return Array.isArray(user.roles) && user.roles.some((role) => ['OWNER', 'MANAGER', 'RECEPTION'].includes(role));
    }
    create(dto, user) {
        return this.studentsService.create(dto, user.activeGymId ?? user.gymId, user.id);
    }
    findAll(user) {
        return this.studentsService.findAll(user.activeGymId ?? user.gymId, this.canReadCpf(user));
    }
    findOne(id, user) {
        return this.studentsService.findOne(id, user.activeGymId ?? user.gymId, this.canReadCpf(user));
    }
    getWorkoutExecutions(id, user) {
        return this.studentsService.getWorkoutExecutions(id, user.activeGymId ?? user.gymId);
    }
    reissueAccessInvite(id, user) {
        return this.studentsService.reissueAccessInvite(id, user.activeGymId ?? user.gymId, user.id);
    }
    updateConsents(id, dto, user) {
        return this.studentsService.updateConsents(id, dto, user.activeGymId ?? user.gymId, user.id);
    }
};
exports.StudentsController = StudentsController;
__decorate([
    (0, common_1.Post)(),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [create_student_dto_1.CreateStudentDto, Object]),
    __metadata("design:returntype", void 0)
], StudentsController.prototype, "create", null);
__decorate([
    (0, common_1.Get)(),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION', 'TRAINER'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], StudentsController.prototype, "findAll", null);
__decorate([
    (0, common_1.Get)(':id'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION', 'TRAINER'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], StudentsController.prototype, "findOne", null);
__decorate([
    (0, common_1.Get)(':id/workout-executions'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'TRAINER'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], StudentsController.prototype, "getWorkoutExecutions", null);
__decorate([
    (0, common_1.Post)(':id/access-invite'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, Object]),
    __metadata("design:returntype", void 0)
], StudentsController.prototype, "reissueAccessInvite", null);
__decorate([
    (0, common_1.Patch)(':id/consents'),
    (0, roles_decorator_1.Roles)('SUPER_ADMIN', 'OWNER', 'MANAGER', 'RECEPTION'),
    __param(0, (0, common_1.Param)('id')),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, update_consents_dto_1.UpdateConsentsDto, Object]),
    __metadata("design:returntype", void 0)
], StudentsController.prototype, "updateConsents", null);
exports.StudentsController = StudentsController = __decorate([
    (0, common_1.Controller)('students'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    __metadata("design:paramtypes", [students_service_1.StudentsService])
], StudentsController);
let StudentOnboardingController = class StudentOnboardingController {
    studentsService;
    constructor(studentsService) {
        this.studentsService = studentsService;
    }
    acceptInvite(dto) {
        return this.studentsService.acceptInvite(dto);
    }
};
exports.StudentOnboardingController = StudentOnboardingController;
__decorate([
    (0, common_1.Post)('accept-invite'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [accept_student_invite_dto_1.AcceptStudentInviteDto]),
    __metadata("design:returntype", void 0)
], StudentOnboardingController.prototype, "acceptInvite", null);
exports.StudentOnboardingController = StudentOnboardingController = __decorate([
    (0, common_1.Controller)('student-onboarding'),
    __metadata("design:paramtypes", [students_service_1.StudentsService])
], StudentOnboardingController);
//# sourceMappingURL=students.controller.js.map