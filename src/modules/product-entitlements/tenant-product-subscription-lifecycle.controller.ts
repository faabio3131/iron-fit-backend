import { Body, Controller, ForbiddenException, Post, UseGuards } from '@nestjs/common';
import { legacyIronSubscriptionMutationEnabled } from '../../config/disposable-sandbox';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { TransitionTenantProductSubscriptionDto } from './dto/transition-tenant-product-subscription.dto';
import { TenantProductSubscriptionLifecycleService } from './tenant-product-subscription-lifecycle.service';

@Controller('product-entitlements/tenant-subscriptions')
@UseGuards(JwtAuthGuard, RolesGuard, StepUpGuard)
export class TenantProductSubscriptionLifecycleController {
  constructor(
    private readonly lifecycle: TenantProductSubscriptionLifecycleService,
  ) {}

  @Post('transition')
  @Roles('SUPER_ADMIN')
  transition(
    @Body() dto: TransitionTenantProductSubscriptionDto,
    @CurrentUser() user: any,
  ) {
    if (!legacyIronSubscriptionMutationEnabled()) {
      throw new ForbiddenException('Assinatura IRON é governada pelo FM Command');
    }
    return this.lifecycle.transition(dto, user?.id);
  }
}
