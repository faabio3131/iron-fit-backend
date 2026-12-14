import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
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
// Maximum configured provider work is <12 minutes (3 routes, 2 attempts each).
// Expiry is a fence, not a promise that a provider has stopped. Late results
// must still acquire the exact reservation before they can be delivered.
export const AI_QUOTA_RECOVERY_GRACE_MS = 30 * 60_000;
const RECOVERY_BATCH = 100;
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
    const now = new Date();
    const result = await this.prisma.aiMonthlyConsumption.updateMany({
      where: { tenantId, group: quotaGroupFor(capability), requestId, periodStart, state: 'RESERVED',
        createdAt: { gt: new Date(now.getTime() - AI_QUOTA_RECOVERY_GRACE_MS) } },
      data: { state: success ? 'CONSUMED' : 'RELEASED', finishedAt: now },
    });
    if (result.count !== 1) throw new ConflictException('Reserva de quota AI expirada ou já encerrada');
  }

  /** Acquire the commercial consumption row inside the candidate/trace/audit
   * transaction. A reaper or another transaction that released it wins.
   * Never persist a candidate without a surviving exact reservation. */
  async fenceWorkoutCandidate(tenantId: string, requestId: string, periodStart: Date | undefined,
    tx: Prisma.TransactionClient) {
    if (!tenantId?.trim() || !requestId?.trim() || !(periodStart instanceof Date) ||
        !Number.isFinite(periodStart.getTime())) throw new ConflictException('Identidade da reserva de quota AI inválida');
    const now = new Date();
    const claim = await tx.aiMonthlyConsumption.updateMany({
      where: { tenantId, group: 'WORKOUT', requestId, periodStart, state: 'CONSUMED',
        finishedAt: { gt: new Date(now.getTime() - AI_QUOTA_RECOVERY_GRACE_MS) } },
      data: { finishedAt: now },
    });
    if (claim.count !== 1) throw new ConflictException('Reserva de treino AI não está disponível');
  }

  /** Reconcile only aged commercial quota rows, not grants or provider spend.
   * Row locks and the candidate fence make recovery safe across replicas.
   * Successful committed workout traces are never refunded. Historical
   * request IDs are matched to the same tenant and reservation time. */
  async reconcileStaleReservations(now = new Date()) {
    const cutoff = new Date(now.getTime() - AI_QUOTA_RECOVERY_GRACE_MS);
    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      try {
        return await this.prisma.$transaction(async tx => {
          const rows = await tx.$queryRaw<Array<{
            id:string; tenantId:string; group:string; requestId:string; state:string;
            createdAt:Date; periodStart:Date;
          }>>(Prisma.sql`
            SELECT c."id", c."tenantId", c."group", c."requestId", c."state", c."createdAt", c."periodStart"
            FROM "AiMonthlyConsumption" c
            WHERE c."group" IN ('WORKOUT','ADVISORY')
              AND ((c."state"='RESERVED' AND c."createdAt" <= ${cutoff})
                OR (c."group"='WORKOUT' AND c."state"='CONSUMED'
                  AND COALESCE(c."finishedAt",c."createdAt") <= ${cutoff}
                  AND NOT EXISTS (
                    SELECT 1 FROM "AiExecutionTrace" t
                    WHERE t."requestId"=c."requestId" AND t."gymId"=c."tenantId"
                      AND t."capability"='WORKOUT_GENERATION' AND t."status"='SUCCEEDED'
                      AND t."createdAt">=c."createdAt"
                  )))
            ORDER BY c."createdAt", c."id"
            LIMIT ${RECOVERY_BATCH}
            FOR UPDATE OF c SKIP LOCKED
          `);
          let released = 0, consumed = 0;
          for (const row of rows) {
            const successful = row.group === 'WORKOUT'
              ? await tx.aiExecutionTrace.findFirst({ where: {
                  gymId: row.tenantId, requestId: row.requestId, capability: 'WORKOUT_GENERATION',
                  status: 'SUCCEEDED', createdAt: { gte: row.createdAt },
                }, select: { id: true } })
              : null;
            // A RESERVED advisory row has NOT passed the finalization gate.
            // Provider success alone cannot prove that a usable result was
            // admitted before the deadline. Preserve provider costs in their
            // own ledger and release an unfinalized stale commercial unit.
            // CONSUMED advisory rows are never selected by recovery.
            // Workout units still require the committed domain success trace.
            const state = successful ? 'CONSUMED' : 'RELEASED';
            if (row.state === state) continue;
            const changed = await tx.aiMonthlyConsumption.updateMany({
              where: { id: row.id, tenantId: row.tenantId, group: row.group,
                requestId: row.requestId, periodStart: row.periodStart, state: row.state },
              data: { state, finishedAt: now },
            });
            if (changed.count !== 1) throw new ConflictException('Concorrência na recuperação de quota AI');
            await this.audit.record({
              gymId: row.tenantId, userId: null, action: 'AI_QUOTA_RESERVATION_RECONCILED',
              entity: 'AiMonthlyConsumption', entityId: row.id,
              previous: { state: row.state },
              next: { state, group: row.group, requestId: row.requestId,
                periodStart: row.periodStart.toISOString(), reason: successful ? 'DURABLE_SUCCESS' : row.group === 'ADVISORY' ? 'STALE_WITHOUT_FINALIZATION' : 'STALE_WITHOUT_SUCCESS' },
            }, tx);
            if (state === 'RELEASED') released++; else consumed++;
          }
          return { scanned: rows.length, released, consumed };
        }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2034' && attempt < MAX_RETRIES - 1) continue;
        throw error;
      }
    }
    throw new ConflictException('Concorrência na recuperação de quota AI');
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
            throw new ServiceUnavailableException('Academia sem assinatura ativa para créditos de IA; entrega financeira pendente de reconciliação');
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
