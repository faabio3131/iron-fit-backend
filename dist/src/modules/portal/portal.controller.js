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
exports.PortalController = void 0;
const common_1 = require("@nestjs/common");
const portal_service_1 = require("./portal.service");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const roles_guard_1 = require("../../common/guards/roles.guard");
const roles_decorator_1 = require("../../common/decorators/roles.decorator");
const current_user_decorator_1 = require("../../common/decorators/current-user.decorator");
const update_my_communication_preferences_dto_1 = require("./dto/update-my-communication-preferences.dto");
const complete_workout_session_dto_1 = require("./dto/complete-workout-session.dto");
let PortalController = class PortalController {
    portalService;
    constructor(portalService) {
        this.portalService = portalService;
    }
    profile(user) {
        return this.portalService.getProfile(user.id, user.activeGymId ?? user.gymId);
    }
    workouts(user) {
        return this.portalService.getWorkouts(user.id, user.activeGymId ?? user.gymId);
    }
    workoutExecutions(user) {
        return this.portalService.getWorkoutExecutions(user.id, user.activeGymId ?? user.gymId);
    }
    completeWorkoutSession(user, workoutId, sessionId, dto) {
        return this.portalService.completeWorkoutSession(user.id, user.activeGymId ?? user.gymId, workoutId, sessionId, dto.requestId);
    }
    assessments(user) {
        return this.portalService.getAssessments(user.id, user.activeGymId ?? user.gymId);
    }
    schedules(user) {
        return this.portalService.getSchedules(user.id, user.activeGymId ?? user.gymId);
    }
    preferences(user) {
        return this.portalService.getCommunicationPreferences(user.id, user.activeGymId ?? user.gymId);
    }
    updatePreferences(user, dto) {
        return this.portalService.updateCommunicationPreferences(user.id, dto, user.activeGymId ?? user.gymId);
    }
    charges(user) {
        return this.portalService.getCharges(user.id, user.activeGymId ?? user.gymId);
    }
    checkIn(user) {
        return this.portalService.checkIn(user.id, user.activeGymId ?? user.gymId);
    }
};
exports.PortalController = PortalController;
__decorate([
    (0, common_1.Get)('profile'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "profile", null);
__decorate([
    (0, common_1.Get)('workouts'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "workouts", null);
__decorate([
    (0, common_1.Get)('workout-executions'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "workoutExecutions", null);
__decorate([
    (0, common_1.Post)('workouts/:workoutId/sessions/:sessionId/completions'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Param)('workoutId')),
    __param(2, (0, common_1.Param)('sessionId')),
    __param(3, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, String, String, complete_workout_session_dto_1.CompleteWorkoutSessionDto]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "completeWorkoutSession", null);
__decorate([
    (0, common_1.Get)('assessments'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "assessments", null);
__decorate([
    (0, common_1.Get)('schedules'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "schedules", null);
__decorate([
    (0, common_1.Get)('preferences'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "preferences", null);
__decorate([
    (0, common_1.Patch)('preferences'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, update_my_communication_preferences_dto_1.UpdateMyCommunicationPreferencesDto]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "updatePreferences", null);
__decorate([
    (0, common_1.Get)('charges'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "charges", null);
__decorate([
    (0, common_1.Post)('check-in'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], PortalController.prototype, "checkIn", null);
exports.PortalController = PortalController = __decorate([
    (0, common_1.Controller)('me'),
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard, roles_guard_1.RolesGuard),
    (0, roles_decorator_1.Roles)('STUDENT'),
    __metadata("design:paramtypes", [portal_service_1.PortalService])
], PortalController);
//# sourceMappingURL=portal.controller.js.map