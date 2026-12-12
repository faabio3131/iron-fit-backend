import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma, TenantProductSubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../../common/audit/audit.service';
import { TenantProductEntitlementsService } from '../../product-entitlements/tenant-product-entitlements.service';
import { AiCapability } from '../contracts/ai-contract';

type QuotaGroup = 'WORKOUT' | 'ADVISORY';
const FEATURE_KEY: Record<QuotaGroup, string> = {
  WORKOUT: 'ai.workout_monthly_max',
  ADVISORY: 'ai.advisory_monthly_max',
};
const MAX_RETRIES = 4;
// Bounded compatibility for the two immutable launch plan versions.
// Neither missing quota capability definitions nor legacy contracts imply unlimited AI.
const LEGACY_V1_MONTHLY_ALLOWANCE: Readonly<Record<string, Readonly<Record<QuotaGroup, number>>>> = Object.freeze({
  IRON_V1_TRIAL: Object.freeze({ WORKOUT: 10, ADVISORY: 20 }),
  IRON_V1: Object.freeze({ WORKOUT: 50, ADVISORY: 100 }),
});
// Package codes are identifiers only. Prices and payment settlement belong exclusively to FM Command.
export const WORKOUT_CREDIT_PACK_UNITS: Readonly<Record<string, number>> = Object.freeze({
  IRON_AI_WORKOUT_100: 100,
  IRON_AI_WORKOUT_300: 300,
  IRON_AI_WORKOUT_1000: 1000,
});

export function quotaGroupFor(capability: AiCapability): QuotaGroup {
  return capability === 'WORKOUT_GENERATION' ? 'WORKOUT' : 'ADVISORY';
}

/** Contract anniversary in UTC, clamped at month end (e.g. 31 Jan -> 28 Feb). */
export function monthlyCycle(anchor: Date, now: Date): { start: Date; end: Date } {
  const anniversary = (offset: number) => {
    const index = anchor.getUTCFullYear() * 12 + anchor.getUTCMonth() + offset;
    const year = Math.floor(index / 12);
    const month = ((index % 12) + 12) % 12;
    const day = Math.min(anchor.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate());
    return new Date(Date.UTC(year, month, day, anchor.getUTCHours(), anchor.getUTCMinutes(), anchor.getUTCSeconds(), anchor.getUTCMilliseconds()));
  };
  let offset = (now.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + (now.getUTCMonth() - anchor.getUTCMonth());
  if (anniversary(offset) > now) offset--;
  const start = anniversary(offset);
  const end = anniversary(offset + 1);
  return { start, end };
}

@Injectable()
export class AiMonthlyQuotaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: TenantProductEntitlementsService,
    private readonly audit: AuditService,
  ) {}

  async usage(tenantId: string, capability: AiCapability, db: Prisma.TransactionClient = this.prisma, now = new Date()) {
    const group = quotaGroupFor(capability);
    const subscription = await db.tenantProductSubscription.findFirst({
      where: { gymId: tenantId, status: TenantProductSubscriptionStatus.ACTIVE,
        effectiveFrom: { lte: now }, OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: now } }] },
      orderBy: { effectiveFrom: 'desc' },
      include: {
        planVersion: { select: { version: true, productPlan: { select: { code: true } } } },
      },
    });
    if (!subscription) return { group, allowance: 0, used: 0, remaining: 0, percent: 0, periodStart: null, periodEnd: null };
    let includedAllowance = 0;
    const currentCode = subscription.planVersion.productPlan.code;
    const legacy = subscription.planVersion.version === 1 ? LEGACY_V1_MONTHLY_ALLOWANCE[currentCode] : undefined;
    if (legacy) {
      // Previous launch contracts never contained the new LIMIT keys. The
      // effective *existing* AI feature must still be granted by the canonical
      // resolver, including tenant-level narrowing and subscription status.
      const gateKey = group === 'WORKOUT' ? 'ai.workout_generation' : 'ai.content_recommendation';
      const feature = await this.entitlements.resolveFeature(tenantId, gateKey, db);
      if (feature.value === true && feature.plan?.code === currentCode &&
          feature.plan.version === 1) includedAllowance = legacy[group];
    } else {
      const resolution = await this.entitlements.resolveFeature(tenantId, FEATURE_KEY[group], db);
      includedAllowance = typeof resolution.value === 'number' && Number.isSafeInteger(resolution.value)
        ? Math.max(0, resolution.value) : 0;
    }
    // The tenant's original subscription anniversary remains stable when the
    // paid plan, recurrence or billing adapter changes. A plan upgrade must
    // not create a second monthly allowance.
    const firstSubscription = await db.tenantProductSubscription.findFirst({
      where: { gymId: tenantId, effectiveFrom: { lte: now } },
      orderBy: { effectiveFrom: 'asc' },
      select: { effectiveFrom: true },
    });
    const cycle = monthlyCycle(firstSubscription?.effectiveFrom ?? subscription.effectiveFrom, now);
    // Compatibility for records written under the old billing anchor: count
    // active reservations and any consumption recorded in this canonical
    // cycle. Preserve unexpired purchased units without extending their expiry.
    const consumptionWindow: Prisma.AiMonthlyConsumptionWhereInput = {
      OR: [{ periodStart: cycle.start },
        { periodStart: { lte: now }, periodEnd: { gt: now } },
        { createdAt: { gte: cycle.start, lt: cycle.end } }],
    };
    const [used, purchased] = await Promise.all([
      db.aiMonthlyConsumption.count({
        where: { tenantId, group, ...consumptionWindow, state: { in: ['RESERVED', 'CONSUMED'] } },
      }),
      db.aiCreditGrant.aggregate({
        where: { tenantId, group, periodStart: { lte: now }, periodEnd: { gt: now }, revokedAt: null },
        _sum: { units: true },
      }),
    ]);
    const extraAllowance = purchased._sum.units ?? 0;
    const allowance = includedAllowance + extraAllowance;
    return { group, includedAllowance, extraAllowance, allowance, used, remaining: Math.max(0, allowance - used),
      percent: allowance ? Math.min(100, Math.floor(used * 100 / allowance)) : 100,
      periodStart: cycle.start, periodEnd: cycle.end };
  }

  /** Serializable check-and-reserve: one commercial unit per logical request, not per provider retry. */
  async reserve(tenantId: string, capability: AiCapability, requestId: string) {
    if (!tenantId || !requestId || requestId.length > 160) return { allowed: false, code: 'AI_QUOTA_CONTEXT_INVALID' };
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const now = new Date();
          const snapshot = await this.usage(tenantId, capability, tx, now);
          if (!snapshot.periodStart || !snapshot.periodEnd || snapshot.allowance <= 0)
            return { allowed: false, code: 'AI_MONTHLY_QUOTA_UNAVAILABLE' };
          const identity = { tenantId, group: snapshot.group, periodStart: snapshot.periodStart, requestId };
          const previous = await tx.aiMonthlyConsumption.findFirst({
            where: { tenantId, group: snapshot.group, requestId, OR: [
              { periodStart: snapshot.periodStart },
              { periodStart: { lte: now }, periodEnd: { gt: now } },
              { createdAt: { gte: snapshot.periodStart, lt: snapshot.periodEnd } },
            ] },
          });
          if (previous) return { allowed: false, code: 'AI_QUOTA_REQUEST_REPLAY' };
          if (snapshot.used >= snapshot.allowance) return { allowed: false, code: 'AI_MONTHLY_QUOTA_EXHAUSTED' };
          await tx.aiMonthlyConsumption.create({ data: {
            ...identity, periodEnd: snapshot.periodEnd!, state: 'RESERVED',
          } });
          return { allowed: true, code: 'AI_QUOTA_RESERVED', periodStart: snapshot.periodStart!, group: snapshot.group };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError
          && (error.code === 'P2034' || error.code === 'P2002') && attempt < MAX_RETRIES - 1) continue;
        throw error;
      }
    }
    return { allowed: false, code: 'AI_QUOTA_RESERVATION_FAILED' };
  }

  async finalize(tenantId: string, capability: AiCapability, requestId: string, periodStart: Date, success: boolean) {
    await this.prisma.aiMonthlyConsumption.updateMany({
      where: { tenantId, group: quotaGroupFor(capability), requestId, periodStart, state: 'RESERVED' },
      data: { state: success ? 'CONSUMED' : 'RELEASED', finishedAt: new Date() },
    });
  }

  /** Release only the exact monthly reservation that produced the rejected candidate. */
  async releaseRejectedWorkout(tenantId: string, requestId: string, periodStart: Date | undefined) {
    // Never derive the period from today's date: provider responses can cross a billing-cycle boundary.
    if (!tenantId?.trim() || !requestId?.trim()
      || !(periodStart instanceof Date) || !Number.isFinite(periodStart.getTime())) return;
    await this.prisma.aiMonthlyConsumption.updateMany({
      where: { tenantId, group: 'WORKOUT', requestId, periodStart, state: 'CONSUMED' },
      data: { state: 'RELEASED', finishedAt: new Date() },
    });
  }

  /** Only FM Command's authenticated S2S boundary may call this after its canonical invoice is PAID. */
  async grantPaidWorkoutPack(input: {
    tenantId: string;
    sourceInvoiceId: string;
    packageCode: string;
    paymentStatus: string;
  }) {
    const units = WORKOUT_CREDIT_PACK_UNITS[input.packageCode];
    if (!units || input.paymentStatus !== 'PAID'
      || !/^[A-Za-z0-9:_-]{8,160}$/.test(input.sourceInvoiceId ?? '')
      || !input.tenantId?.trim()) {
      throw new BadRequestException('Pacote IA ou comprovação financeira inválida');
    }
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          // A durable refund tombstone wins even if REVOKE arrived before GRANT.
          const reversal = await tx.aiCreditRevocation.findUnique({
            where: { sourceInvoiceId: input.sourceInvoiceId },
          });
          if (reversal) throw new ConflictException('Referência financeira de IA revogada');
          const existing = await tx.aiCreditGrant.findUnique({
            where: { sourceInvoiceId: input.sourceInvoiceId },
          });
          if (existing) {
            if (existing.tenantId !== input.tenantId
              || existing.packageCode !== input.packageCode || existing.revokedAt)
              throw new ConflictException('Referência financeira de IA já utilizada');
            return { idempotent: true, grantId: existing.id, units: existing.units };
          }
          const snapshot = await this.usage(input.tenantId, 'WORKOUT_GENERATION', tx);
          if (!snapshot.periodStart || !snapshot.periodEnd)
            throw new BadRequestException('Academia sem assinatura ativa para créditos de IA');
          // Never accept settled money and then refuse the matching finite credit pack.
          // Commercial abuse/spend caps must be enforced BEFORE checkout by FM Command.
          const created = await tx.aiCreditGrant.create({ data: {
            tenantId: input.tenantId, group: 'WORKOUT',
            packageCode: input.packageCode, units, sourceInvoiceId: input.sourceInvoiceId,
            periodStart: snapshot.periodStart!, periodEnd: snapshot.periodEnd!,
          } });
          await this.audit.record({
            gymId: input.tenantId, userId: null,
            action: 'AI_PAID_CREDITS_GRANTED', entity: 'AiCreditGrant', entityId: created.id,
            next: { packageCode: input.packageCode, units, sourceInvoiceId: input.sourceInvoiceId,
              periodStart: snapshot.periodStart!.toISOString(), periodEnd: snapshot.periodEnd!.toISOString() },
          }, tx);
          return { idempotent: false, grantId: created.id, units };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError
          && (error.code === 'P2034' || error.code === 'P2002') && attempt < MAX_RETRIES - 1) continue;
        throw error;
      }
    }
    throw new ConflictException('Concorrência no crédito adicional de IA');
  }

  /** Refund/reversal sent by FM Command invalidates unused extra credits, without deleting the audit trail. */
  async revokePaidWorkoutPack(input: { tenantId: string; sourceInvoiceId: string }) {
    if (!input.tenantId?.trim() || !/^[A-Za-z0-9:_-]{8,160}$/.test(input.sourceInvoiceId ?? ''))
      throw new BadRequestException('Referência financeira inválida');
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const grant = await tx.aiCreditGrant.findUnique({ where: { sourceInvoiceId: input.sourceInvoiceId } });
          const reversal = await tx.aiCreditRevocation.findUnique({ where: { sourceInvoiceId: input.sourceInvoiceId } });
          if ((grant && grant.tenantId !== input.tenantId) ||
              (reversal && reversal.tenantId !== input.tenantId))
            throw new ConflictException('Crédito pertence a outra academia');
          // Record a tombstone even if no GRANT has arrived. Serializable
          // isolation and retry cover a concurrent grant/refund write skew.
          if (!reversal) {
            await tx.aiCreditRevocation.create({data:{
              sourceInvoiceId: input.sourceInvoiceId, tenantId: input.tenantId,
            }});
            if (!grant) await this.audit.record({
              gymId: input.tenantId, userId: null,
              action: 'AI_PAID_CREDITS_REVOKED', entity: 'AiCreditRevocation', entityId: input.sourceInvoiceId,
              next: { sourceInvoiceId: input.sourceInvoiceId, revoked: true, grantAbsent: true },
            }, tx);
          }
          if (!grant || grant.revokedAt) return { idempotent: true, revoked: 0 };
          const revoked = await tx.aiCreditGrant.updateMany({
            where: { id: grant.id, revokedAt: null }, data: { revokedAt: new Date() },
          });
          if (revoked.count) await this.audit.record({
            gymId: input.tenantId, userId: null,
            action: 'AI_PAID_CREDITS_REVOKED', entity: 'AiCreditGrant', entityId: grant.id,
            previous: { units: grant.units, packageCode: grant.packageCode, sourceInvoiceId: grant.sourceInvoiceId },
            next: { revoked: true },
          }, tx);
          return { idempotent: false, revoked: revoked.count };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError
          && (error.code === 'P2034' || error.code === 'P2002') && attempt < MAX_RETRIES - 1) continue;
        throw error;
      }
    }
    throw new ConflictException('Concorrência na revogação de crédito de IA');
  }
}
