import { AuthService } from './auth.service';
import { ActionTokenDto, ChangePasswordDto, ConfirmEmailChangeDto, EmailOnlyDto, MfaConfirmDto, MfaDisableDto, MfaSetupDto, PasswordResetConfirmDto, RequestEmailChangeDto, RevokeSessionDto, StepUpDto } from './dto/identity-security.dto';
import { LoginDto } from './dto/login.dto';
import { LogoutDto } from './dto/logout.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
export declare class AuthController {
    private readonly authService;
    constructor(authService: AuthService);
    login(req: any, dto: LoginDto): Promise<{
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
    refresh(dto: RefreshTokenDto): Promise<{
        access_token: string;
        refresh_token: string;
        requires_mfa: boolean;
        requires_tenant_selection: boolean;
    }>;
    logout(dto: LogoutDto): Promise<{
        revoked: boolean;
    }>;
    requestPasswordReset(req: any, dto: EmailOnlyDto): Promise<{
        accepted: boolean;
    }>;
    confirmPasswordReset(dto: PasswordResetConfirmDto): Promise<{
        reset: boolean;
    }>;
    requestEmailVerification(req: any, dto: EmailOnlyDto): Promise<{
        accepted: boolean;
    }>;
    confirmEmailVerification(dto: ActionTokenDto): Promise<{
        verified: boolean;
    }>;
    confirmEmailChange(dto: ConfirmEmailChangeDto): Promise<{
        changed: boolean;
        reloginRequired: boolean;
    }>;
    me(user: any): any;
    stepUp(user: any, dto: StepUpDto): Promise<{
        active: boolean;
        expiresAt: Date;
    }>;
    stepUpStatus(user: any): Promise<{
        active: boolean;
        expiresAt: Date | null;
    }>;
    changePassword(user: any, dto: ChangePasswordDto): Promise<{
        changed: boolean;
        reloginRequired: boolean;
    }>;
    requestEmailChange(user: any, dto: RequestEmailChangeDto): Promise<{
        accepted: boolean;
    }>;
    sessions(user: any): Promise<{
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
    revokeSession(user: any, dto: RevokeSessionDto): Promise<{
        revoked: boolean;
    }>;
    revokeOtherSessions(user: any, dto: StepUpDto): Promise<{
        revokedCount: number;
    }>;
    setupMfa(user: any, dto: MfaSetupDto): Promise<{
        secret: string;
        otpauthUri: string;
    }>;
    confirmMfa(user: any, dto: MfaConfirmDto): Promise<{
        enabled: boolean;
        recoveryCodes: string[];
    }>;
    disableMfa(user: any, dto: MfaDisableDto): Promise<{
        disabled: boolean;
        idempotent: boolean;
    }>;
}
