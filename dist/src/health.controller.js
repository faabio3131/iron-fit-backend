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
Object.defineProperty(exports, "__esModule", { value: true });
exports.HealthController = void 0;
const common_1 = require("@nestjs/common");
const prisma_service_1 = require("./prisma/prisma.service");
const runtime_environment_1 = require("./config/runtime-environment");
let HealthController = class HealthController {
    prisma;
    constructor(prisma) {
        this.prisma = prisma;
    }
    identity() {
        return (0, runtime_environment_1.runtimeIdentity)();
    }
    check() {
        const identity = this.identity();
        return {
            status: 'ok',
            service: identity.service,
            version: '0.1.0',
            runtimeEnvironment: identity.runtimeEnvironment,
            buildSha: identity.buildSha,
            releaseVersion: identity.releaseVersion,
            timestamp: new Date().toISOString(),
        };
    }
    live() {
        const identity = this.identity();
        return {
            status: 'ok',
            service: identity.service,
            probe: 'liveness',
            runtimeEnvironment: identity.runtimeEnvironment,
            buildSha: identity.buildSha,
            timestamp: new Date().toISOString(),
        };
    }
    async ready() {
        try {
            await this.prisma.$queryRaw `SELECT 1`;
            const identity = this.identity();
            return {
                status: 'ok',
                service: identity.service,
                probe: 'readiness',
                runtimeEnvironment: identity.runtimeEnvironment,
                buildSha: identity.buildSha,
                dependencies: { postgres: 'up' },
                timestamp: new Date().toISOString(),
            };
        }
        catch {
            throw new common_1.ServiceUnavailableException({
                status: 'unavailable',
                service: 'gym-saas-backend',
                probe: 'readiness',
                dependencies: { postgres: 'down' },
            });
        }
    }
};
exports.HealthController = HealthController;
__decorate([
    (0, common_1.Get)(),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], HealthController.prototype, "check", null);
__decorate([
    (0, common_1.Get)('live'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], HealthController.prototype, "live", null);
__decorate([
    (0, common_1.Get)('ready'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], HealthController.prototype, "ready", null);
exports.HealthController = HealthController = __decorate([
    (0, common_1.Controller)('health'),
    __metadata("design:paramtypes", [prisma_service_1.PrismaService])
], HealthController);
//# sourceMappingURL=health.controller.js.map