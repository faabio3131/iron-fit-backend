import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  Prisma,
  TenantProductSubscriptionStatus,
  ProductPlanVersionStatus,
} from '@prisma/client';
import { createHash } from 'node:crypto';
import { legacyIronSubscriptionMutationEnabled } from '../../config/disposable-sandbox';
import { AuditService } from '../../common/audit/audit.service';
import { PrismaService } from '../../prisma/prisma.service';
import { TenantProductSubscriptionLifecycleService } from '../product-entitlements/tenant-product-subscription-lifecycle.service';
import { FmCommandSubscriptionCommandDto } from './dto/fm-command-subscription-command.dto';

function stable(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
  return '{' + Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, nested]) => JSON.stringify(key) + ':' + stable(nested))
    .join(',') + '}';
}

function payloadHash(value: unknown) {
  return createHash('sha256').update(stable(value)).digest('hex');
}

const SNAPSHOT_MAX_TENANTS = 100;
const SNAPSHOT_MAX_RELATED_ROWS = 1000;
const SNAPSHOT_MAX_ENTITLEMENTS = 10000;
const SNAPSHOT_MAX_PLAN_ENTITLEMENTS = 512;
const SNAPSHOT_CURSOR_TTL_MS = 15 * 60 * 1000;

function snapshotCursor(cursor: string | undefined, now: Date) {
  if (cursor === undefined) return { anchor: now, after: undefined as string | undefined };
  if (typeof cursor !== 'string' || cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(cursor)) {
    throw new BadRequestException('Cursor de snapshot inválido');
  }
  try {
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown;
    if (!Array.isArray(decoded) || decoded.length !== 2 ||
        typeof decoded[0] !== 'string' || typeof decoded[1] !== 'string' ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(decoded[1])) throw new Error('cursor');
    const anchor = new Date(decoded[0]);
    if (!Number.isFinite(anchor.getTime()) || anchor.toISOString() !== decoded[0] ||
        anchor > now || now.getTime() - anchor.getTime() > SNAPSHOT_CURSOR_TTL_MS) throw new Error('anchor');
    return { anchor, after: decoded[1] };
  } catch {
    throw new BadRequestException('Cursor de snapshot inválido ou expirado');
  }
}

@Injectable()
export class FmCommandControlPlaneService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly lifecycle: TenantProductSubscriptionLifecycleService,
  ) {}

  health() {
    return {
      status: 'ok',
      schema_version: 'iron.fmcc.control-plane.v1',
      product_code: 'IRON_FIT_CORE',
      billing_authority: 'FM_COMMAND',
      generated_at: new Date().toISOString(),
    };
  }

  /**
   * Read-only operational AI execution counts for the FM control plane.
   * A trace is NOT a provider token/cost measurement and never authorizes billing.
   * No actor, student, prompt, request hash or secret leaves the IRON boundary.
   */
  async aiUsage(days?: string) {
    if (days !== undefined && !/^[1-9][0-9]?$/.test(days)) {
      throw new BadRequestException('Janela de consumo de IA inválida');
    }
    const windowDays = days === undefined ? 30 : Number(days);
    if (!Number.isSafeInteger(windowDays) || windowDays < 1 || windowDays > 90) {
      throw new BadRequestException('Janela deve ter entre 1 e 90 dias');
    }
    const now = new Date();
    const from = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
    const aggregates = await this.prisma.aiExecutionTrace.groupBy({
      by: ['gymId', 'capability', 'providerCode', 'modelCode', 'status'],
      where: { createdAt: { gte: from, lt: now } },
      _count: { _all: true },
      orderBy: [
        { gymId: 'asc' },
        { capability: 'asc' },
        { providerCode: 'asc' },
        { modelCode: 'asc' },
        { status: 'asc' },
      ],
    });

    return {
      schema_version: 'iron.fmcc.ai-usage.v1',
      product_code: 'IRON_FIT_CORE',
      as_of: now.toISOString(),
      window_start: from.toISOString(),
      window_days: windowDays,
      metric: 'ai_execution_trace_count',
      usage: aggregates.map((item) => ({
        tenant_id: item.gymId,
        capability: item.capability,
        provider_code: item.providerCode,
        model_code: item.modelCode,
        status: item.status,
        execution_count: item._count._all,
      })),
      unavailable_metrics: ['input_tokens', 'output_tokens', 'provider_cost_minor'],
      provenance: {
        source: 'IRON_CANONICAL_AI_EXECUTION_TRACE',
        calculation: 'GROUP_BY_TENANT_CAPABILITY_PROVIDER_MODEL_STATUS',
        commercial_authority: 'FM_COMMAND',
      },
    };
  }


  /**
   * FM Command selection catalog: published canonical IRON plan versions only.
   * Reuses the existing S2S FMCC guard. No billing price, user, tenant or secret.
   */
  async publishedPlanVersions() {
    const asOf = new Date().toISOString();
    const rows = await this.prisma.productPlanVersion.findMany({
      where: { status: ProductPlanVersionStatus.PUBLISHED },
      select: {
        id: true,
        version: true,
        publishedAt: true,
        productPlan: { select: { code: true, name: true } },
      },
      orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
      take: 257,
    });

    // The FMCC contract requires an explicit published_at timestamp, valid
    // plan code/name and an immutable positive version. A legacy PUBLISHED row
    // missing this provenance must fail closed, not silently disappear or be
    // represented as a null date that breaks the Command consumer.
    const keys = new Set<string>();
    for (const row of rows) {
      const code = row.productPlan.code;
      const label = row.productPlan.name;
      const key = code + ':' + row.version;
      if (
        !row.publishedAt || !Number.isFinite(row.publishedAt.getTime()) ||
        !Number.isSafeInteger(row.version) || row.version < 1 ||
        !/^[A-Z][A-Z0-9_]{1,63}$/.test(code) ||
        typeof label !== 'string' || label.trim().length < 2 ||
        label.length > 160 || keys.has(key)
      ) {
        throw new ServiceUnavailableException('Catalogo de planos publicados inconsistente');
      }
      keys.add(key);
    }

    return {
      schema_version: 'iron.fmcc.plan-versions.v1',
      product_code: 'IRON_FIT_CORE',
      as_of: asOf,
      source_authority: 'IRON_PRODUCT_PLAN_VERSION',
      truncated: rows.length > 256,
      plans: rows.slice(0, 256).map((row) => ({
        plan_code: row.productPlan.code,
        display_name: row.productPlan.name,
        version: row.version,
        published_at: row.publishedAt!.toISOString(),
      })),
    };
  }

  async snapshot() {
    // Preserve the legacy complete-snapshot contract for small installations.
    // Never return a silently incomplete v1 result to an older consumer.
    const result = await this.snapshotPage(String(SNAPSHOT_MAX_TENANTS));
    if (result.page.next_cursor !== null) {
      throw new ServiceUnavailableException('Snapshot excede limite; use o contrato paginado');
    }
    const { page, ...complete } = result;
    void page;
    return complete;
  }

  async snapshotPage(limitInput?: string, cursor?: string) {
    if (limitInput !== undefined && (typeof limitInput !== 'string' || !/^[1-9][0-9]{0,2}$/.test(limitInput))) {
      throw new BadRequestException('Limite de snapshot inválido');
    }
    const limit = limitInput === undefined ? 50 : Number(limitInput);
    if (limit > SNAPSHOT_MAX_TENANTS) throw new BadRequestException('Limite de snapshot inválido');
    const { anchor: now, after } = snapshotCursor(cursor, new Date());
    // Stable tenant keyset; the anchor excludes newly created tenants on later
    // pages. Each page is read in one repeatable-read transaction. This is NOT
    // an atomic cross-page database snapshot; consumers must not infer that.
    const { gyms, trials, onboarding, subscriptions, nextCursor } = await this.prisma.$transaction(async (tx) => {
      const candidates = await tx.gym.findMany({
        where: { createdAt: { lte: now }, ...(after === undefined ? {} : { id: { gt: after } }) },
        orderBy: { id: 'asc' },
        take: limit + 1,
        select: {
          id: true,
          name: true,
          slug: true,
          active: true,
          createdAt: true,
        },
      });
      const gyms = candidates.slice(0, limit);
      const gymIds = gyms.map((gym) => gym.id);
      // Historical trials lack a Gym FK. Do not silently discard an orphaned
      // trial when grouping data by tenant; fail closed for reconciliation.
      const orphan = await tx.$queryRaw<Array<{ exists: boolean }>>`
        SELECT EXISTS (SELECT 1 FROM "CommercialTrialProvisioning" t
          LEFT JOIN "Gym" g ON g.id = t."gymId" WHERE g.id IS NULL) AS "exists"
      `;
      if (orphan[0]?.exists !== false) throw new ServiceUnavailableException('Snapshot comercial inconsistente');
      const [trials, onboarding, subscriptions] = await Promise.all([
      tx.commercialTrialProvisioning.findMany({
        where: { gymId: { in: gymIds } },
        take: SNAPSHOT_MAX_RELATED_ROWS + 1,
        orderBy: [{ createdAt: 'asc' }, { requestId: 'asc' }],
        select: {
          requestId: true,
          gymId: true,
          subscriptionId: true,
          trialStartedAt: true,
          trialEndsAt: true,
          createdAt: true,
        },
      }),
      tx.commercialOnboardingCheckpoint.findMany({
        where: { gymId: { in: gymIds } },
        take: SNAPSHOT_MAX_RELATED_ROWS + 1,
        orderBy: [{ gymId: 'asc' }, { completedAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          gymId: true,
          step: true,
          completedAt: true,
        },
      }),
      tx.tenantProductSubscription.findMany({
        where: { gymId: { in: gymIds } },
        take: SNAPSHOT_MAX_RELATED_ROWS + 1,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true, gymId: true, status: true, effectiveFrom: true,
          effectiveUntil: true, updatedAt: true,
          planVersion: {
            select: {
              version: true,
              productPlan: { select: { code: true } },
              entitlements: {
                take: SNAPSHOT_MAX_PLAN_ENTITLEMENTS + 1,
                orderBy: { featureKey: 'asc' },
                select: {
                  featureKey: true, kind: true, featureEnabled: true,
                  limitValue: true, policyValues: true,
                },
              },
            },
          },
        },
      }),
      ]);
      if ([trials, onboarding, subscriptions].some(rows => rows.length > SNAPSHOT_MAX_RELATED_ROWS) ||
          subscriptions.some(row => row.planVersion.entitlements.length > SNAPSHOT_MAX_PLAN_ENTITLEMENTS) ||
          subscriptions.reduce((sum, row) => sum + row.planVersion.entitlements.length, 0) > SNAPSHOT_MAX_ENTITLEMENTS) {
        throw new ServiceUnavailableException('Snapshot excede limite de registros relacionados; reduza a página ou reconcilie o tenant');
      }
      const last = gyms[gyms.length - 1];
      const nextCursor = candidates.length > limit && last
        ? Buffer.from(JSON.stringify([now.toISOString(), last.id])).toString('base64url') : null;
      return { gyms, trials, onboarding, subscriptions, nextCursor };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 15000 });

    const customers = gyms.map((gym) => ({
      tenant_id: gym.id,
      name: gym.name,
      slug: gym.slug,
      active: gym.active,
      created_at: gym.createdAt.toISOString(),
    }));

    const trialRows = trials.map((trial) => ({
      external_id: trial.requestId,
      tenant_id: trial.gymId,
      subscription_id: trial.subscriptionId,
      status: trial.trialEndsAt > now ? 'active' : 'expired',
      started_at: trial.trialStartedAt.toISOString(),
      ends_at: trial.trialEndsAt.toISOString(),
      created_at: trial.createdAt.toISOString(),
    }));

    const subscriptionRows = subscriptions.map((subscription) => ({
      external_id: subscription.id,
      tenant_id: subscription.gymId,
      status: subscription.status,
      plan_code: subscription.planVersion.productPlan.code,
      plan_version: subscription.planVersion.version,
      effective_from: subscription.effectiveFrom.toISOString(),
      effective_until: subscription.effectiveUntil?.toISOString() ?? null,
      updated_at: subscription.updatedAt.toISOString(),
    }));

    const entitlementRows = subscriptions.flatMap((subscription) =>
      subscription.planVersion.entitlements.map((entitlement) => ({
        tenant_id: subscription.gymId,
        subscription_id: subscription.id,
        feature_key: entitlement.featureKey,
        kind: entitlement.kind,
        feature_enabled: entitlement.featureEnabled,
        limit_value: entitlement.limitValue,
        policy_values: entitlement.policyValues,
        source_plan_code: subscription.planVersion.productPlan.code,
        source_plan_version: subscription.planVersion.version,
      })),
    );

    const onboardingRows = onboarding.map((checkpoint) => ({
      external_id: checkpoint.id,
      tenant_id: checkpoint.gymId,
      step: checkpoint.step,
      completed_at: checkpoint.completedAt.toISOString(),
    }));

    const facts = [
      ...customers.map((item) => ({
        external_id: 'tenant:' + item.tenant_id,
        fact_type: 'iron.tenant',
        payload: item,
        source_timestamp: item.created_at,
      })),
      ...trialRows.map((item) => ({
        external_id: 'trial:' + item.external_id,
        fact_type: 'iron.trial',
        payload: item,
        source_timestamp: item.created_at,
      })),
      ...subscriptionRows.map((item) => ({
        external_id: 'subscription:' + item.external_id,
        fact_type: 'iron.subscription',
        payload: item,
        source_timestamp: item.updated_at,
      })),
      ...onboardingRows.map((item) => ({
        external_id: 'onboarding:' + item.external_id,
        fact_type: 'iron.onboarding',
        payload: item,
        source_timestamp: item.completed_at,
      })),
    ];

    return {
      schema_version: 'iron.fmcc.commercial.v1',
      product_code: 'IRON_FIT_CORE',
      as_of: now.toISOString(),
      customers,
      trials: trialRows,
      subscriptions: subscriptionRows,
      entitlements: entitlementRows,
      onboarding: onboardingRows,
      billing_transactions: [],
      summary: {
        customers: customers.length,
        active_customers: customers.filter((item) => item.active).length,
        active_trials: trialRows.filter((item) => item.status === 'active').length,
        active_subscriptions: subscriptionRows.filter((item) => item.status === 'ACTIVE').length,
        suspended_subscriptions: subscriptionRows.filter((item) => item.status === 'SUSPENDED').length,
        canceled_subscriptions: subscriptionRows.filter((item) => item.status === 'CANCELED').length,
      },
      facts,
      page: {
        limit,
        next_cursor: nextCursor,
        consistency: 'PER_PAGE_REPEATABLE_READ' as const,
        summary_scope: 'PAGE' as const,
      },
      coverage: {
        tenant: 'IRON_CANONICAL',
        trial: 'IRON_CANONICAL',
        onboarding: 'IRON_CANONICAL',
        subscription_projection: 'IRON_CANONICAL',
        entitlement_definition: 'IRON_CANONICAL',
        billing_transactions: 'FM_COMMAND_AUTHORITY',
      },
    };
  }

  async executeSubscriptionCommand(
    dto: FmCommandSubscriptionCommandDto,
    idempotencyKey: string,
    correlationId: string,
  ) {
    const key = idempotencyKey.trim();
    if (!key || key.length > 160) {
      throw new BadRequestException('Idempotency-Key inválido');
    }

    const hash = payloadHash(dto);
    // The ledger, license mutation and domain audit commit together. A failure
    // before COMMIT leaves no newly stranded PROCESSING/FAILED command.
    return this.serializable(async (tx) => {
      const existing = await tx.fmCommandControlPlaneCommand.findUnique({
        where: { idempotencyKey: key },
      });
      if (existing) {
        if (existing.payloadHash !== hash) {
          throw new ConflictException('Idempotency-Key reutilizado com payload diferente');
        }
        if (existing.status === 'COMPLETED' && existing.result) {
          return { idempotent: true, result: existing.result };
        }
        // Historical ambiguous PROCESSING/FAILED rows require reconciliation.
        throw new ConflictException('Comando FM Command já recebido e não pode ser reexecutado automaticamente');
      }

      const scopedSubscription = await tx.tenantProductSubscription.findFirst({
        where: { id: dto.expectedSubscriptionId, gymId: dto.gymId },
        select: { id: true },
      });
      if (!scopedSubscription) throw new NotFoundException('Assinatura IRON não encontrada');

      await tx.fmCommandControlPlaneCommand.create({
        data: {
          idempotencyKey: key, payloadHash: hash, gymId: dto.gymId,
          action: dto.action, status: 'PROCESSING', correlationId,
        },
      });
      const result = dto.action === 'subscription.plan.transition'
        ? await this.transitionPlan(dto, tx)
        : await this.syncStatus(dto, tx);
      const persistedResult = JSON.parse(JSON.stringify(result)) as Prisma.InputJsonValue;
      await tx.fmCommandControlPlaneCommand.update({
        where: { idempotencyKey: key },
        data: { status: 'COMPLETED', result: persistedResult, processedAt: new Date() },
      });
      return { idempotent: false, result: persistedResult };
    });
  }

  private async serializable<T>(operation: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        return await this.prisma.$transaction(operation, {
          isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
        // Only the command ledger's exact idempotency race may be retried as
        // P2002. A domain unique constraint is a deterministic conflict, not
        // an unavailable service. Never expose the conflicting key or value.
        const target = error.meta?.target;
        const ledgerRace = error.code === 'P2002' &&
          (error.meta?.modelName === undefined || error.meta.modelName === 'FmCommandControlPlaneCommand') &&
          ((Array.isArray(target) && target.length === 1 && target[0] === 'idempotencyKey') ||
           target === 'FmCommandControlPlaneCommand_idempotencyKey_key');
        if (error.code === 'P2002' && !ledgerRace) {
          throw new ConflictException('Conflito de integridade no comando FM Command');
        }
        if (error.code !== 'P2034' && !ledgerRace) throw error;
        if (attempt === 3) throw new ServiceUnavailableException('Comando concorrente; tente novamente com a mesma chave');
      }
    }
    throw new ServiceUnavailableException('Comando FM Command indisponível');
  }

  private validatedPaidThrough(value: string): Date {
    const date = new Date(value);
    const now = Date.now();
    if (!Number.isFinite(date.getTime()) || date.getTime() <= now ||
        date.getTime() > now + 400 * 24 * 60 * 60 * 1000) {
      throw new BadRequestException('paidThrough fora do período permitido');
    }
    return date;
  }

  private async transitionPlan(dto: FmCommandSubscriptionCommandDto, tx: Prisma.TransactionClient) {
    if (!dto.planCode || !dto.planVersion || !dto.transitionKind) {
      throw new BadRequestException('Transição de plano exige planCode, planVersion e transitionKind');
    }

    const expectedKind = dto.commercialStatus === 'upgrade'
      ? 'UPGRADE'
      : dto.commercialStatus === 'downgrade'
        ? 'DOWNGRADE'
        : dto.transitionKind;
    if (dto.transitionKind !== expectedKind) {
      throw new BadRequestException('transitionKind diverge do estado comercial');
    }

    const sandbox = legacyIronSubscriptionMutationEnabled();
    if (!sandbox && (dto.transitionKind === 'DOWNGRADE' || dto.commercialStatus === 'downgrade' ||
        dto.paidThrough === undefined)) {
      throw new BadRequestException('Transição comercial exige pagamento confirmado; downgrade não autorizado');
    }
    if (dto.paidThrough !== undefined && !['active', 'upgrade', 'renewal'].includes(dto.commercialStatus)) {
      throw new BadRequestException('paidThrough exige transição comercial paga');
    }
    const paidThrough = dto.paidThrough === undefined ? undefined : this.validatedPaidThrough(dto.paidThrough);
    return this.lifecycle.transitionWithTx(tx, {
      gymId: dto.gymId,
      expectedCurrentSubscriptionId: dto.expectedSubscriptionId,
      planCode: dto.planCode,
      version: dto.planVersion,
      transitionKind: dto.transitionKind,
      reason: 'FM Command: ' + dto.reason,
    }, undefined, paidThrough);
    // No synthetic userId: AuditLog.userId is a real User FK. The authenticated
    // FM Command S2S identity is captured by command ledger/correlation + reason,
    // while system-origin domain audits correctly use userId=null.
  }

  private async syncStatus(dto: FmCommandSubscriptionCommandDto, tx?: Prisma.TransactionClient): Promise<any> {
    if (!tx) return this.serializable((client) => this.syncStatus(dto, client));
    if (!dto.entitlementStatus) {
      throw new BadRequestException('Sincronização de status exige entitlementStatus');
    }

    const current = await tx.tenantProductSubscription.findFirst({
      where: { id: dto.expectedSubscriptionId, gymId: dto.gymId },
      include: { planVersion: { include: { productPlan: true } } },
    });
    if (!current) throw new NotFoundException('Assinatura IRON não encontrada');

    const target = dto.entitlementStatus as TenantProductSubscriptionStatus;

    // Paid periods originate in FM Command's verified invoice, not an untrusted
    // browser or webhook. Never extend a license on a non-ACTIVE command.
    let verifiedPaidThrough: Date | null = null;
    if (dto.paidThrough !== undefined) {
      if (target !== TenantProductSubscriptionStatus.ACTIVE ||
          !['active', 'renewal'].includes(dto.commercialStatus)) {
        throw new BadRequestException('paidThrough so e permitido para pagamento ativo');
      }
      verifiedPaidThrough = this.validatedPaidThrough(dto.paidThrough);
    }
    if (
      current.status === TenantProductSubscriptionStatus.CANCELED &&
      target !== TenantProductSubscriptionStatus.CANCELED
    ) {
      throw new ConflictException('Assinatura cancelada não pode ser reativada por status.sync');
    }

    if (target === TenantProductSubscriptionStatus.ACTIVE && !verifiedPaidThrough &&
        !legacyIronSubscriptionMutationEnabled()) {
      throw new BadRequestException('Ativação comercial exige vigência paga');
    }
    const nextPaidThrough = verifiedPaidThrough &&
      (!current.effectiveUntil || verifiedPaidThrough > current.effectiveUntil)
      ? verifiedPaidThrough : null;
    const statusChanged = current.status !== target;
    const updated = !statusChanged && !nextPaidThrough
      ? current
      : await tx.tenantProductSubscription.update({
          where: { id: current.id },
          data: {
            status: target,
            ...(target === TenantProductSubscriptionStatus.CANCELED
              ? { effectiveUntil: current.effectiveUntil ?? new Date() }
              : nextPaidThrough ? { effectiveUntil: nextPaidThrough } : {}),
          },
          include: { planVersion: { include: { productPlan: true } } },
        });

    await this.audit.record({
      gymId: dto.gymId,
      userId: null,
      action: 'FM_COMMAND_SUBSCRIPTION_STATUS_SYNCED',
      entity: 'TenantProductSubscription',
      entityId: updated.id,
      previous: {
        status: current.status,
        commercialStatus: dto.commercialStatus,
      },
      next: {
        status: updated.status,
        commercialStatus: dto.commercialStatus,
        paidThrough: dto.paidThrough ?? null,
        effectiveUntil: updated.effectiveUntil?.toISOString() ?? null,
        planCode: updated.planVersion.productPlan.code,
        planVersion: updated.planVersion.version,
        reason: dto.reason,
      },
    }, tx);

    return {
      changed: statusChanged || Boolean(nextPaidThrough),
      subscriptionId: updated.id,
      tenantId: updated.gymId,
      entitlementStatus: updated.status,
      commercialStatus: dto.commercialStatus,
      planCode: updated.planVersion.productPlan.code,
      planVersion: updated.planVersion.version,
    };
  }
}
