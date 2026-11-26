import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { RolesGuard } from '../../common/guards/roles.guard';
import { StepUpGuard } from '../auth/guards/step-up.guard';
import { IronCommercialCheckoutService } from './iron-commercial-checkout.service';

class OwnerCheckoutDto {
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/)
  planCode: string;

  @IsUUID()
  requestId: string;
}

class OwnerPlanChangeDto {
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/)
  targetPlanCode: string;

  @IsOptional()
  @Matches(/^[0-9a-f]{64}$/)
  termsHash?: string;
}

class OwnerReceiptDto {
  @IsUUID()
  invoiceId: string;

  @IsUUID()
  requestId: string;
}

@Controller('commercial/billing')
@UseGuards(JwtAuthGuard, RolesGuard, StepUpGuard)
export class IronCommercialCheckoutController {
  constructor(private readonly checkout: IronCommercialCheckoutService) {}

  @Roles('OWNER')
  @Get('offers')
  offers(@CurrentUser() user: any) {
    return this.checkout.offers(user?.activeGymId ?? user?.gymId);
  }

  /** Only verified OWNER with an active step-up can read Command billing status for this gym. */
  @Roles('OWNER')
  @Get('current')
  current(@CurrentUser() user: any) {
    return this.checkout.readCurrent(user?.activeGymId ?? user?.gymId);
  }

  @Roles('OWNER')
  @Post('plan-change')
  planChange(@CurrentUser() user: any, @Body() dto: OwnerPlanChangeDto) {
    return this.checkout.planChange(user?.activeGymId ?? user?.gymId, user?.id, dto.targetPlanCode, dto.termsHash);
  }

  @Roles('OWNER')
  @Post('receipt/resend')
  resendReceipt(@CurrentUser() user: any, @Body() dto: OwnerReceiptDto) {
    return this.checkout.resendReceipt(user?.activeGymId ?? user?.gymId, user?.id, dto.invoiceId, dto.requestId);
  }

  /** Only the verified tenant OWNER may initiate an FM-owned checkout. */
  @Roles('OWNER')
  @Post('checkout')
  prepare(@CurrentUser() user: any, @Body() dto: OwnerCheckoutDto) {
    return this.checkout.prepare(user?.activeGymId ?? user?.gymId, dto.planCode, dto.requestId);
  }
}
