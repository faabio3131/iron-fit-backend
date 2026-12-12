import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { AiMonthlyQuotaService } from './ai-monthly-quota.service';

@Injectable()
export class AiQuotaRecoveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiQuotaRecoveryService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  constructor(private readonly quota: AiMonthlyQuotaService) {}
  onModuleInit() {
    this.timer = setInterval(() => void this.runCycle(), 60_000);
    this.timer.unref();
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
  async runCycle() {
    if (this.running) return;
    this.running = true;
    try {
      const result = await this.quota.reconcileStaleReservations();
      if (result.scanned) this.logger.log(`AI_QUOTA_RECOVERY scanned=${result.scanned} released=${result.released} consumed=${result.consumed}`);
    } catch {
      // Never log provider, prompt, user or database error payloads.
      this.logger.warn('AI_QUOTA_RECOVERY_FAILED; retry in next cycle');
    } finally { this.running = false; }
  }
}
