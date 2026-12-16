import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { StepUpService } from '../auth/step-up.service';

/** Global product policy changes require a current, MFA-enabled platform session.
 * JwtAuthGuard has already resolved live identity, tenant scope and MFA status. */
@Injectable()
export class GlobalCatalogMutationGuard implements CanActivate {
  constructor(private readonly stepUp: StepUpService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user = context.switchToHttp().getRequest()?.user;
    if (user?.scope !== 'global' || user.activeGymId !== null ||
        user.isSuperAdmin !== true || !user.roles?.includes('SUPER_ADMIN') ||
        user.mfaEnabled !== true || typeof user.id !== 'string' || !user.id ||
        typeof user.sessionId !== 'string' || !user.sessionId) {
      throw new ForbiddenException('Administração global exige SUPER_ADMIN com MFA ativo');
    }
    await this.stepUp.assertActive(user.id, user.sessionId);
    return true;
  }
}
