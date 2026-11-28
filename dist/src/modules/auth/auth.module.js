"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const jwt_1 = require("@nestjs/jwt");
const passport_1 = require("@nestjs/passport");
const audit_service_1 = require("../../common/audit/audit.service");
const prisma_module_1 = require("../../prisma/prisma.module");
const auth_controller_1 = require("./auth.controller");
const auth_security_1 = require("./auth-security");
const auth_security_service_1 = require("./auth-security.service");
const auth_service_1 = require("./auth.service");
const jwt_strategy_1 = require("./strategies/jwt.strategy");
const local_strategy_1 = require("./strategies/local.strategy");
const step_up_service_1 = require("./step-up.service");
const step_up_guard_1 = require("./guards/step-up.guard");
let AuthModule = class AuthModule {
};
exports.AuthModule = AuthModule;
exports.AuthModule = AuthModule = __decorate([
    (0, common_1.Module)({
        imports: [
            prisma_module_1.PrismaModule,
            config_1.ConfigModule,
            passport_1.PassportModule,
            jwt_1.JwtModule.registerAsync({
                imports: [config_1.ConfigModule],
                useFactory: async (configService) => ({
                    secret: (0, auth_security_1.requireJwtSecret)(configService),
                    signOptions: {
                        expiresIn: (configService.get('JWT_EXPIRES_IN') ?? '15m'),
                    },
                }),
                inject: [config_1.ConfigService],
            }),
        ],
        controllers: [auth_controller_1.AuthController],
        providers: [
            auth_service_1.AuthService,
            auth_security_service_1.AuthSecurityService,
            jwt_strategy_1.JwtStrategy,
            local_strategy_1.LocalStrategy,
            step_up_service_1.StepUpService,
            step_up_guard_1.StepUpGuard,
            audit_service_1.AuditService,
        ],
        exports: [auth_service_1.AuthService, auth_security_service_1.AuthSecurityService, step_up_service_1.StepUpService, step_up_guard_1.StepUpGuard],
    })
], AuthModule);
//# sourceMappingURL=auth.module.js.map