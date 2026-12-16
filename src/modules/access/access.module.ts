import { AccessTerminalController } from './access-terminal.controller';
import { AccessTerminalService } from './access-terminal.service';
import { Module } from '@nestjs/common';
import { AccessController } from './access.controller';
import { AccessService } from './access.service';
import { PhysicalAccessCoordinator } from './hardware/physical-access-coordinator';
import { PhysicalAccessDriverRegistry } from './hardware/physical-access-driver';
import { AuthModule } from '../auth/auth.module';
import { PhysicalGatewayController } from './hardware/physical-gateway.controller';
import { PhysicalGatewayService } from './hardware/physical-gateway.service';
import { PhysicalAccessRecoveryService } from './hardware/physical-access-recovery.service';
import { PhysicalDeviceAdminService } from './hardware/physical-device-admin.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { PhysicalAccessTrafficBudget, PhysicalAccessTrafficInterceptor } from './physical-access-traffic.interceptor';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [AccessTerminalController, AccessController, PhysicalGatewayController],
  providers: [PhysicalAccessTrafficBudget, PhysicalAccessTrafficInterceptor, AccessTerminalService, AccessService, PhysicalAccessDriverRegistry, PhysicalAccessCoordinator, PhysicalDeviceAdminService, PhysicalAccessRecoveryService, PhysicalGatewayService],
  exports: [AccessService, PhysicalAccessCoordinator, PhysicalAccessDriverRegistry, PhysicalAccessRecoveryService],
})
export class AccessModule {}
