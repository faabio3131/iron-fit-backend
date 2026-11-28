import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthSecurityService } from './auth-security.service';
import { StepUpService } from './step-up.service';
export declare class AuthService {
    private readonly prisma;
    private readonly jwtService;
    private readonly config;
    private readonly audit;
    private readonly security;
    private readonly stepUp;
    constructor(prisma: PrismaService, jwtService: JwtService, config: ConfigService, audit: AuditService, security: AuthSecurityService, stepUp: StepUpService);
    private userInclude;
    private safeAudit;
    private normalizedEmail;
    private recordLoginEvent;
    validateUser(email: string, password: string, ipAddress?: string | null): Promise<any>;
    private signAccessToken;
    private sessionAbsoluteExpiry;
    private createRefreshSession;
    login(user: any, requestedGymId?: string, mfaCode?: string, recoveryCode?: string, ipAddress?: string | null): Promise<{
        requires_mfa: any;
        requires_tenant_selection: boolean;
        tenants: any;
        user: {
            id: any;
            email: any;
            name: any;
            roles?: undefined;
            permissions?: undefined;
            gymId?: undefined;
            activeGymId?: undefined;
            isSuperAdmin?: undefined;
            scope?: undefined;
            mfaEnabled?: undefined;
            emailVerified?: undefined;
        };
        access_token?: undefined;
        refresh_token?: undefined;
    } | {
        requires_mfa: boolean;
        requires_tenant_selection: boolean;
        tenants?: undefined;
        user?: undefined;
        access_token?: undefined;
        refresh_token?: undefined;
    } | {
        access_token: string;
        refresh_token: string;
        requires_mfa: boolean;
        requires_tenant_selection: boolean;
        user: {
            id: any;
            email: any;
            name: any;
            roles: any;
            permissions: any;
            gymId: any;
            activeGymId: any;
            isSuperAdmin: any;
            scope: any;
            mfaEnabled: any;
            emailVerified: boolean;
        };
        tenants?: undefined;
    }>;
    private parseRefreshToken;
    refresh(refreshToken: string): Promise<{
        access_token: string;
        refresh_token: string;
        requires_mfa: boolean;
        requires_tenant_selection: boolean;
    }>;
    logout(refreshToken: string): Promise<{
        revoked: boolean;
    }>;
    requestPasswordReset(email: string, ipAddress?: string | null): Promise<{
        accepted: boolean;
    }>;
    confirmPasswordReset(token: string, newPassword: string): Promise<{
        reset: boolean;
    }>;
    requestEmailVerification(email: string, ipAddress?: string | null): Promise<{
        accepted: boolean;
    }>;
    confirmEmailVerification(token: string): Promise<{
        verified: boolean;
    }>;
    grantAdministrativeStepUp(userId: string, sessionId: string, currentPassword: string, mfaCode?: string, recoveryCode?: string): Promise<{
        active: boolean;
        expiresAt: Date;
    }>;
    getAdministrativeStepUpStatus(userId: string, sessionId: string): Promise<{
        active: boolean;
        expiresAt: Date | null;
    }>;
    changePassword(userId: string, currentPassword: string, newPassword: string, mfaCode?: string, recoveryCode?: string): Promise<{
        changed: boolean;
        reloginRequired: boolean;
    }>;
    requestEmailChange(userId: string, currentPassword: string, newEmail: string, mfaCode?: string, recoveryCode?: string): Promise<{
        accepted: boolean;
    }>;
    confirmEmailChange(token: string): Promise<{
        changed: boolean;
        reloginRequired: boolean;
    }>;
    listSessions(userId: string, currentSessionId?: string | null): Promise<{
        id: string;
        activeGymId: string | null;
        createdAt: Date;
        lastUsedAt: Date;
        expiresAt: Date;
        absoluteExpiresAt: Date;
        revokedAt: Date | null;
        current: boolean;
        active: boolean;
    }[]>;
    revokeSession(userId: string, sessionId: string, currentPassword: string, mfaCode?: string, recoveryCode?: string): Promise<{
        revoked: boolean;
    }>;
    revokeOtherSessions(userId: string, currentSessionId: string | null | undefined, currentPassword: string, mfaCode?: string, recoveryCode?: string): Promise<{
        revokedCount: number;
    }>;
    beginMfaEnrollment(userId: string, currentPassword: string): Promise<{
        secret: string;
        otpauthUri: string;
    }>;
    confirmMfaEnrollment(userId: string, code: string): Promise<{
        enabled: boolean;
        recoveryCodes: string[];
    }>;
    disableMfa(userId: string, currentPassword: string, mfaCode?: string, recoveryCode?: string): Promise<{
        disabled: boolean;
        idempotent: boolean;
    }>;
}
