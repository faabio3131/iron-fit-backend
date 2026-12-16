import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { AiExternalConfigurationContract, AiNormalizedRequest, AiNormalizedResponse, AiProviderRuntimeContext } from '../contracts/ai-contract';
import { AiConfigurationResolverService } from '../configuration/ai-configuration-resolver.service';
import { AiProviderRegistryService } from '../providers/ai-provider-registry.service';
import { AiSecretReferenceService } from '../secrets/ai-secret-reference.service';
import { AiAttemptLedgerService } from './ai-attempt-ledger.service';
import { AiMonthlyQuotaService } from './ai-monthly-quota.service';

// Below the 30-minute durable reservation recovery grace. All attempts share
// one monotonic admission deadline, including configuration/secret/ledger waits.
export const AI_EXECUTION_DEADLINE_MS = 15 * 60_000;
const TRANSIENT = new Set(['RATE_LIMIT', 'PROVIDER_INTERNAL_ERROR', 'OFFLINE', 'TIMEOUT']);

// Internal-only quota identity from the durable reservation, never supplied by the browser/provider.
type QuotaBoundAiResponse<TOutput> = AiNormalizedResponse<TOutput> & { quotaPeriodStart?: Date };

@Injectable()
export class AiProviderExecutionService {
  // Availability optimization only. Durable budget/idempotency remains in PostgreSQL across replicas/restarts.
  private readonly circuits = new Map<string, { failures: number; until: number }>();
  constructor(
    private readonly configurations: AiConfigurationResolverService,
    private readonly providers: AiProviderRegistryService,
    private readonly secrets: AiSecretReferenceService,
    private readonly ledger: AiAttemptLedgerService,
    private readonly monthlyQuota: AiMonthlyQuotaService,
  ) {}

  async execute<TInput = unknown, TOutput = unknown>(request: AiNormalizedRequest<TInput>): Promise<QuotaBoundAiResponse<TOutput>> {
    const deadline = this.now() + AI_EXECUTION_DEADLINE_MS;
    const tenantId = request.context?.tenantId;
    const requestId = request.context?.requestId;
    if (!tenantId || !requestId || requestId.length > 160) return this.denied('AI_REQUEST_CONTEXT_INVALID');
    let reservation: Awaited<ReturnType<AiMonthlyQuotaService['reserve']>>;
    try { reservation = await this.monthlyQuota.reserve(tenantId, request.capability, requestId); }
    catch { return this.denied('AI_MONTHLY_QUOTA_UNAVAILABLE'); }
    if (!reservation.allowed || !('periodStart' in reservation) || !reservation.periodStart)
      return this.denied(reservation.code);
    let response: AiNormalizedResponse<TOutput>;
    try {
      response = await this.executeWithReservedQuota<TInput, TOutput>(request, deadline);
    } catch {
      // The request may already have incurred provider cost. Never replay it
      // here; the attempt ledger and the durable recovery worker own recovery.
      response = this.denied('AI_EXECUTION_UNAVAILABLE');
    }
    const success = response.status === 'SUCCEEDED' && Boolean(response.output);
    try {
      // Do not expose a successful response before its exact commercial quota
      // is finalized. A failed/expired execution releases the commercial unit;
      // an external attempt and its estimated cost remain separate.
      await this.monthlyQuota.finalize(tenantId, request.capability, requestId, reservation.periodStart, success);
    } catch (error) {
      // A reaper, expiry or database failure must never release the output or
      // retry the external provider. Return an explicit normalized domain result.
      return this.denied(error instanceof ConflictException
        ? 'AI_QUOTA_FINALIZATION_CONFLICT' : 'AI_QUOTA_FINALIZATION_UNAVAILABLE');
    }
    return { ...response, quotaPeriodStart: reservation.periodStart };
  }

  private async executeWithReservedQuota<TInput = unknown, TOutput = unknown>(request: AiNormalizedRequest<TInput>, deadline: number): Promise<AiNormalizedResponse<TOutput>> {
    if (this.now() >= deadline) return this.deadlineExceeded();
    if (!request.context?.tenantId || !request.context.requestId || request.context.requestId.length > 160) {
      return this.denied('AI_REQUEST_CONTEXT_INVALID');
    }
    const resolution = await this.configurations.resolve(request.context.tenantId, request.capability);
    if (this.now() >= deadline) return this.deadlineExceeded();
    if (!resolution.available || !resolution.configuration) {
      return { status: 'UNAVAILABLE', flags: resolution.flags, failureCategory: 'CONFIGURATION_UNAVAILABLE' };
    }
    const primary = resolution.configuration;
    if (!primary.enabled || primary.status !== 'ACTIVE' || primary.capability !== request.capability
      || (primary.scope === 'TENANT' && primary.tenantId !== request.context.tenantId)) return this.denied('AI_CONFIGURATION_BINDING_DENIED');
    if (primary.budgetUnits === 0) return this.denied('AI_BUDGET_EXHAUSTED');
    // Unknown provider cannot activate another route. null_provider remains an explicit fail-closed adapter.
    if (this.providers.resolve(primary.providerCode).providerCode === 'null_provider') {
      return this.providers.resolve(primary.providerCode).execute(request, primary, { connectionId: null, credential: null });
    }
    if (!resolution.profileId) return this.denied('AI_PROFILE_ID_REQUIRED');
    const routes = [primary, ...(primary.fallbackBehavior === 'ADVISORY_FALLBACK' ? primary.fallbackTargets ?? [] : [])
      .map((target) => ({ ...primary, ...target, pricing: undefined }))];
    let result: AiNormalizedResponse<TOutput> = this.denied('AI_ROUTES_UNAVAILABLE');
    let ordinal = 0;
    for (const config of routes) {
      if (this.now() >= deadline) return this.deadlineExceeded();
      const provider = this.providers.resolve(config.providerCode);
      if (provider.providerCode === 'null_provider') return this.denied('AI_PROVIDER_NOT_REGISTERED');
      const circuitKey = createHash('sha256').update(JSON.stringify([request.context.tenantId, resolution.profileId,
        config.providerCode, config.modelCode, config.secretReference, config.endpoint])).digest('hex');
      if ((this.circuits.get(circuitKey)?.until ?? 0) > Date.now()) {
        result = { status: 'UNAVAILABLE', failureCategory: 'UNAVAILABLE', flags: ['AI_CIRCUIT_OPEN'] };
        continue;
      }
      let runtime: AiProviderRuntimeContext = { connectionId: null, credential: null };
      if (provider.requiresCredential || config.secretReference) {
        try {
          const secret = await this.secrets.resolveForExecution(config, request.context.tenantId);
          if (!secret.available || !secret.credential) return { status: 'UNAVAILABLE', failureCategory: 'BAD_CREDENTIALS', flags: ['AI_SECRET_UNAVAILABLE'] };
          runtime = { connectionId: secret.connectionId, credential: secret.credential };
        } catch { return { status: 'UNAVAILABLE', failureCategory: 'BAD_CREDENTIALS', flags: ['AI_SECRET_RESOLUTION_FAILED'] }; }
      }
      // Only explicit throttling is retried; ambiguous timeout/5xx are not replayed on the same provider.
      // Every retry/fallback reserves another unit before it can incur external usage.
      for (let retry = 0; retry < 2; retry++) {
        if (this.now() >= deadline) return this.deadlineExceeded();
        let id: string | null;
        try { id = await this.ledger.reserve(resolution.profileId, request, config, ordinal++); }
        catch { return this.denied('AI_LEDGER_UNAVAILABLE'); }
        if (!id) return this.denied('AI_BUDGET_OR_REPLAY_DENIED');
        const remainingMs = Math.floor(deadline - this.now());
        if (remainingMs <= 0) {
          // The attempt was durably reserved but no external request was made.
          // Keep the attempt ledger truthful; never invent provider usage/cost.
          const expired = this.deadlineExceeded<TOutput>();
          try { await this.ledger.complete(id, expired, 0); }
          catch { return this.denied('AI_LEDGER_COMPLETION_FAILED'); }
          return expired;
        }
        const cancellation = new AbortController();
        const startedAt = Date.now();
        let timer: NodeJS.Timeout | undefined;
        try {
          result = await Promise.race([
            provider.execute<TInput, TOutput>(request, config, { ...runtime, signal: cancellation.signal }),
            new Promise<AiNormalizedResponse<TOutput>>((resolve) => {
              timer = setTimeout(() => {
                resolve({ status: 'FAILED', flags: ['AI_PROVIDER_TIMEOUT'], failureCategory: 'TIMEOUT' });
                cancellation.abort();
              }, Math.min(config.timeoutMs, remainingMs));
            }),
          ]);
        } catch { result = { status: 'FAILED', flags: ['AI_PROVIDER_EXECUTION_FAILED'], failureCategory: 'PROVIDER_INTERNAL_ERROR' }; }
        finally { clearTimeout(timer); }
        result = { ...result, execution: { providerCode: config.providerCode, modelCode: config.modelCode,
          profileId: resolution.profileId, scope: config.scope, version: config.version } };
        try { await this.ledger.complete(id, result, Date.now() - startedAt, config.pricing); }
        catch { return this.denied('AI_LEDGER_COMPLETION_FAILED'); }
        // Provider success is recorded honestly even if a delayed ledger write
        // exhausts the total budget. Never deliver or retry an expired request.
        if (this.now() >= deadline) return this.deadlineExceeded();
        if (result.status === 'SUCCEEDED') { this.circuits.delete(circuitKey); return result; }
        if (!TRANSIENT.has(result.failureCategory ?? '')) return result;
        const failures = (this.circuits.get(circuitKey)?.failures ?? 0) + 1;
        if (this.circuits.size >= 1024) this.circuits.delete(this.circuits.keys().next().value!);
        this.circuits.set(circuitKey, { failures, until: failures >= 3 ? Date.now() + 30_000 : 0 });
        if (result.failureCategory !== 'RATE_LIMIT' || retry === 1) break;
        await new Promise((resolve) => setTimeout(resolve, 100 + Math.floor(Math.random() * 100)));
      }
      if (primary.fallbackBehavior === 'FAIL_CLOSED') break;
    }
    return result;
  }

  async fenceWorkoutCandidate(tenantId: string, requestId: string, periodStart: Date | undefined,
    tx: Prisma.TransactionClient) {
    await this.monthlyQuota.fenceWorkoutCandidate(tenantId, requestId, periodStart, tx);
  }

  /** Provider SUCCEEDED alone does not bill a rejected workout-sheet candidate. */
  async releaseRejectedWorkout(tenantId: string, requestId: string, periodStart: Date | undefined) {
    await this.monthlyQuota.releaseRejectedWorkout(tenantId, requestId, periodStart);
  }

  private now(): number { return performance.now(); }

  private deadlineExceeded<T>(): AiNormalizedResponse<T> {
    return { status: 'FAILED', failureCategory: 'TIMEOUT', flags: ['AI_EXECUTION_DEADLINE_EXCEEDED'] };
  }

  private denied<T> (flag: string): AiNormalizedResponse<T> {
    return { status: 'UNAVAILABLE', flags: [flag], failureCategory: 'CONFIGURATION_UNAVAILABLE' };
  }
}
