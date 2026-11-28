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
exports.AuthController = void 0;
const common_1 = require("@nestjs/common");
const passport_1 = require("@nestjs/passport");
const current_user_decorator_1 = require("../../common/decorators/current-user.decorator");
const jwt_auth_guard_1 = require("../../common/guards/jwt-auth.guard");
const auth_service_1 = require("./auth.service");
const identity_security_dto_1 = require("./dto/identity-security.dto");
const login_dto_1 = require("./dto/login.dto");
const logout_dto_1 = require("./dto/logout.dto");
const refresh_token_dto_1 = require("./dto/refresh-token.dto");
function requestIp(req) {
    return typeof req?.ip === 'string' && req.ip ? req.ip : null;
}
let AuthController = class AuthController {
    authService;
    constructor(authService) {
        this.authService = authService;
    }
    login(req, dto) {
        return this.authService.login(req.user, dto.gymId, dto.mfaCode, dto.recoveryCode, requestIp(req));
    }
    refresh(dto) {
        return this.authService.refresh(dto.refreshToken);
    }
    logout(dto) {
        return this.authService.logout(dto.refreshToken);
    }
    requestPasswordReset(req, dto) {
        return this.authService.requestPasswordReset(dto.email, requestIp(req));
    }
    confirmPasswordReset(dto) {
        return this.authService.confirmPasswordReset(dto.token, dto.newPassword);
    }
    requestEmailVerification(req, dto) {
        return this.authService.requestEmailVerification(dto.email, requestIp(req));
    }
    confirmEmailVerification(dto) {
        return this.authService.confirmEmailVerification(dto.token);
    }
    confirmEmailChange(dto) {
        return this.authService.confirmEmailChange(dto.token);
    }
    me(user) {
        return user;
    }
    stepUp(user, dto) {
        return this.authService.grantAdministrativeStepUp(user.id, user.sessionId, dto.currentPassword, dto.mfaCode, dto.recoveryCode);
    }
    stepUpStatus(user) {
        return this.authService.getAdministrativeStepUpStatus(user.id, user.sessionId);
    }
    changePassword(user, dto) {
        return this.authService.changePassword(user.id, dto.currentPassword, dto.newPassword, dto.mfaCode, dto.recoveryCode);
    }
    requestEmailChange(user, dto) {
        return this.authService.requestEmailChange(user.id, dto.currentPassword, dto.newEmail, dto.mfaCode, dto.recoveryCode);
    }
    sessions(user) {
        return this.authService.listSessions(user.id, user.sessionId);
    }
    revokeSession(user, dto) {
        return this.authService.revokeSession(user.id, dto.sessionId, dto.currentPassword, dto.mfaCode, dto.recoveryCode);
    }
    revokeOtherSessions(user, dto) {
        return this.authService.revokeOtherSessions(user.id, user.sessionId, dto.currentPassword, dto.mfaCode, dto.recoveryCode);
    }
    setupMfa(user, dto) {
        return this.authService.beginMfaEnrollment(user.id, dto.currentPassword);
    }
    confirmMfa(user, dto) {
        return this.authService.confirmMfaEnrollment(user.id, dto.code);
    }
    disableMfa(user, dto) {
        return this.authService.disableMfa(user.id, dto.currentPassword, dto.mfaCode, dto.recoveryCode);
    }
};
exports.AuthController = AuthController;
__decorate([
    (0, common_1.UseGuards)((0, passport_1.AuthGuard)('local')),
    (0, common_1.Post)('login'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, login_dto_1.LoginDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "login", null);
__decorate([
    (0, common_1.Post)('refresh'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [refresh_token_dto_1.RefreshTokenDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "refresh", null);
__decorate([
    (0, common_1.Post)('logout'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [logout_dto_1.LogoutDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "logout", null);
__decorate([
    (0, common_1.Post)('password/reset/request'),
    (0, common_1.HttpCode)(202),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.EmailOnlyDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "requestPasswordReset", null);
__decorate([
    (0, common_1.Post)('password/reset/confirm'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [identity_security_dto_1.PasswordResetConfirmDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "confirmPasswordReset", null);
__decorate([
    (0, common_1.Post)('email/verification/request'),
    (0, common_1.HttpCode)(202),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.EmailOnlyDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "requestEmailVerification", null);
__decorate([
    (0, common_1.Post)('email/verification/confirm'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [identity_security_dto_1.ActionTokenDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "confirmEmailVerification", null);
__decorate([
    (0, common_1.Post)('email/change/confirm'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [identity_security_dto_1.ConfirmEmailChangeDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "confirmEmailChange", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Get)('me'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "me", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('step-up'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.StepUpDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "stepUp", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Get)('step-up/status'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "stepUpStatus", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('password/change'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.ChangePasswordDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "changePassword", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('email/change/request'),
    (0, common_1.HttpCode)(202),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.RequestEmailChangeDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "requestEmailChange", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Get)('sessions'),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "sessions", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('sessions/revoke'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.RevokeSessionDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "revokeSession", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('sessions/revoke-others'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.StepUpDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "revokeOtherSessions", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('mfa/setup'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.MfaSetupDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "setupMfa", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('mfa/confirm'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.MfaConfirmDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "confirmMfa", null);
__decorate([
    (0, common_1.UseGuards)(jwt_auth_guard_1.JwtAuthGuard),
    (0, common_1.Post)('mfa/disable'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, current_user_decorator_1.CurrentUser)()),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Object, identity_security_dto_1.MfaDisableDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "disableMfa", null);
exports.AuthController = AuthController = __decorate([
    (0, common_1.Controller)('auth'),
    __metadata("design:paramtypes", [auth_service_1.AuthService])
], AuthController);
//# sourceMappingURL=auth.controller.js.map