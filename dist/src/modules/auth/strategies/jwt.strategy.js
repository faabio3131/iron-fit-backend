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
exports.JwtStrategy = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const passport_1 = require("@nestjs/passport");
const passport_jwt_1 = require("passport-jwt");
const prisma_service_1 = require("../../../prisma/prisma.service");
const auth_security_1 = require("../auth-security");
const tenant_context_1 = require("../tenant-context");
let JwtStrategy = class JwtStrategy extends (0, passport_1.PassportStrategy)(passport_jwt_1.Strategy) {
    prisma;
    requireVerifiedEmail;
    constructor(configService, prisma) {
        super({
            jwtFromRequest: passport_jwt_1.ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: (0, auth_security_1.requireJwtSecret)(configService),
        });
        this.prisma = prisma;
        this.requireVerifiedEmail =
            configService.get('AUTH_REQUIRE_VERIFIED_EMAIL')?.trim() === 'true';
    }
    async validate(payload) {
        if (typeof payload?.sub !== 'string' ||
            typeof payload?.sid !== 'string' ||
            !payload.sid) {
            throw new common_1.UnauthorizedException();
        }
        const now = new Date();
        const [user, session] = await Promise.all([
            this.prisma.user.findUnique({
                where: { id: payload.sub },
                include: {
                    userRoles: {
                        where: { active: true },
                        include: {
                            gym: {
                                select: {
                                    id: true,
                                    name: true,
                                    active: true,
                                },
                            },
                            role: {
                                include: {
                                    rolePermissions: {
                                        include: { permission: true },
                                    },
                                },
                            },
                        },
                    },
                },
            }),
            this.prisma.session.findUnique({ where: { id: payload.sid } }),
        ]);
        if (!user ||
            !user.active ||
            (this.requireVerifiedEmail && !user.emailVerifiedAt) ||
            !session ||
            session.userId !== user.id) {
            throw new common_1.UnauthorizedException();
        }
        const absoluteExpiresAt = session.absoluteExpiresAt ??
            new Date(session.createdAt.getTime() + auth_security_1.REFRESH_SESSION_MAX_TTL_MS);
        if (!session.deviceName?.startsWith(auth_security_1.REFRESH_SESSION_PREFIX) ||
            session.revokedAt ||
            session.expiresAt <= now ||
            absoluteExpiresAt <= now) {
            throw new common_1.UnauthorizedException();
        }
        let context;
        try {
            context = (0, tenant_context_1.resolveActiveTenantContext)(user.userRoles, payload.activeGymId ?? null);
        }
        catch {
            throw new common_1.UnauthorizedException();
        }
        if (context.requiresTenantSelection)
            throw new common_1.UnauthorizedException();
        if (payload.scope && payload.scope !== context.scope) {
            throw new common_1.UnauthorizedException();
        }
        return {
            id: user.id,
            email: user.email,
            name: user.name,
            roles: context.roles,
            permissions: context.permissions,
            gymId: context.activeGymId,
            activeGymId: context.activeGymId,
            isSuperAdmin: context.isSuperAdmin,
            scope: context.scope,
            sessionId: session.id,
            mfaEnabled: user.mfaEnabled,
            emailVerified: Boolean(user.emailVerifiedAt),
        };
    }
};
exports.JwtStrategy = JwtStrategy;
exports.JwtStrategy = JwtStrategy = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [config_1.ConfigService,
        prisma_service_1.PrismaService])
], JwtStrategy);
//# sourceMappingURL=jwt.strategy.js.map