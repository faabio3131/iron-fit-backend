import { CallHandler, ExecutionContext, HttpException, HttpStatus, Injectable, NestInterceptor } from '@nestjs/common';
import { physicalRequestRateKey } from '../../common/security/request-source';
import { performance } from 'node:perf_hooks';
import { AsyncLocalStorage } from 'node:async_hooks';
import { defer, finalize, Observable } from 'rxjs';

// Process-wide, two-stage admission. Bound unauthenticated lookups by trusted
// source before DB access; reserve a separate pool for canonical authenticated
// work. Never allocate an authenticated bucket from a claimed device ID/token.
// The two concurrency ceilings sum to the previous global ceiling (24).
export const PHYSICAL_ACCESS_BUDGET = Object.freeze({
  globalBurst: 160, globalPerSecond: 80, globalConcurrent: 12,
  ipBurst: 60, ipPerSecond: 20, ipConcurrent: 6,
  maxIpBuckets: 2048, idleMs: 60_000, sweepMs: 1000,
});

export const PHYSICAL_AUTHENTICATED_WORK_BUDGET = Object.freeze({
  ...PHYSICAL_ACCESS_BUDGET,
  globalConcurrent: 12,
  ipConcurrent: 6,
});
type BudgetPolicy = { [K in keyof typeof PHYSICAL_ACCESS_BUDGET]: number };
type Bucket = { tokens: number; updatedAt: number; touchedAt: number; active: number };

export const physicalAccessSource = physicalRequestRateKey;

class PhysicalAccessBucketBudget {
  private readonly sources = new Map<string, Bucket>();
  private readonly global: Bucket;
  private lastSweep = -Infinity;

  constructor(private readonly policy: BudgetPolicy, private readonly sourceKey: (value: unknown) => string) {
    this.global = { tokens: policy.globalBurst, updatedAt: 0, touchedAt: 0, active: 0 };
  }

  private refill(bucket: Bucket, now: number, burst: number, rate: number) {
    bucket.tokens = Math.min(burst, bucket.tokens + Math.max(0, now - bucket.updatedAt) * rate / 1000);
    bucket.updatedAt = Math.max(bucket.updatedAt, now);
  }

  tryEnter(ip: unknown, now = performance.now()): (() => void) | null {
    const policy = this.policy;
    if (!Number.isFinite(now) || now < 0) return null;
    if (now - this.lastSweep >= policy.sweepMs) {
      for (const [key, entry] of this.sources) {
        if (entry.active === 0 && now - entry.touchedAt >= policy.idleMs) this.sources.delete(key);
      }
      this.lastSweep = now;
    }
    this.refill(this.global, now, policy.globalBurst, policy.globalPerSecond);
    if (this.global.active >= policy.globalConcurrent || this.global.tokens < 1) return null;
    const key = this.sourceKey(ip);
    let source = this.sources.get(key);
    if (!source) {
      // Only recycle an inactive bucket whose full burst has already
      // replenished. Its removal cannot reset an exhausted rate limit or
      // erase a live concurrency slot. Idle retention alone would allow
      // rotating addresses to monopolize the whole bounded map.
      if (this.sources.size >= policy.maxIpBuckets) {
        let reusable: string | undefined;
        let oldest = Infinity;
        for (const [candidate, entry] of this.sources) {
          if (entry.active !== 0 || entry.touchedAt >= oldest) continue;
          const replenished = entry.tokens +
            Math.max(0, now - entry.updatedAt) * policy.ipPerSecond / 1000;
          if (replenished < policy.ipBurst) continue;
          reusable = candidate;
          oldest = entry.touchedAt;
        }
        if (reusable === undefined) return null;
        this.sources.delete(reusable);
      }
      source = { tokens: policy.ipBurst, updatedAt: now, touchedAt: now, active: 0 };
      this.sources.set(key, source);
    }
    source.touchedAt = Math.max(source.touchedAt, now);
    this.refill(source, now, policy.ipBurst, policy.ipPerSecond);
    if (source.active >= policy.ipConcurrent || source.tokens < 1) return null;
    source.tokens -= 1;
    source.active += 1;
    this.global.tokens -= 1;
    this.global.active += 1;
    const admitted = source;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      admitted.active -= 1;
      this.global.active -= 1;
    };
  }
}

@Injectable()
export class PhysicalAccessTrafficBudget extends PhysicalAccessBucketBudget {
  private readonly authenticated = new PhysicalAccessBucketBudget(
    PHYSICAL_AUTHENTICATED_WORK_BUDGET,
    (value) => typeof value === 'string' && value.length > 0 && value.length <= 128 ? value : 'unknown',
  );

  constructor() {
    super(PHYSICAL_ACCESS_BUDGET, physicalAccessSource);
  }

  // Call only after the canonical service verifies the current device credential.
  tryEnterAuthenticated(verifiedDeviceId: string, now = performance.now()): (() => void) | null {
    return this.authenticated.tryEnter(verifiedDeviceId, now);
  }
}

type PhysicalAdmission = { promote: (verifiedDeviceId: string) => () => void };
const physicalAdmission = new AsyncLocalStorage<PhysicalAdmission>();

// This is a resource guard, not authorization. Internal non-HTTP callers retain
// their existing canonical checks. The HTTP interceptor supplies the lease.
// Release the authenticated slot only when the actual asynchronous work settles,
// even if the client unsubscribes before the database transaction finishes.
export async function withAuthenticatedPhysicalWork<T>(
  verifiedDeviceId: string, work: () => Promise<T>,
): Promise<T> {
  const admission = physicalAdmission.getStore();
  if (!admission) return work();
  const release = admission.promote(verifiedDeviceId);
  try { return await work(); }
  finally { release(); }
}

@Injectable()
export class PhysicalAccessTrafficInterceptor implements NestInterceptor {
  constructor(private readonly budget: PhysicalAccessTrafficBudget) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const http = context.switchToHttp();
    const request = http.getRequest();
    const response = http.getResponse();
    return defer(() => {
      const release = this.budget.tryEnter(request.ip ?? request.socket?.remoteAddress);
      if (!release) {
        response.setHeader('Retry-After', '1');
        throw new HttpException('Limite temporário de acesso físico; tente novamente', HttpStatus.TOO_MANY_REQUESTS);
      }
      let preflightOpen = true;
      const closePreflight = () => {
        if (!preflightOpen) return;
        preflightOpen = false;
        release();
      };
      const refuse = (): never => {
        response.setHeader('Retry-After', '1');
        throw new HttpException('Limite temporário de acesso físico; tente novamente', HttpStatus.TOO_MANY_REQUESTS);
      };
      const admission: PhysicalAdmission = {
        promote: (verifiedDeviceId) => {
          // A closed/cancelled or already promoted request cannot start more work.
          if (!preflightOpen) return refuse();
          const releaseWork = this.budget.tryEnterAuthenticated(verifiedDeviceId);
          closePreflight();
          if (!releaseWork) return refuse();
          return releaseWork;
        },
      };
      // Subscribe within the context, not just construct a cold observable
      // within it. Nest/RxJS otherwise may execute the handler outside the lease.
      return new Observable<unknown>((subscriber) => physicalAdmission.run(admission, () => {
        try {
          return next.handle().pipe(finalize(closePreflight)).subscribe(subscriber);
        } catch (error) {
          closePreflight();
          subscriber.error(error);
          return undefined;
        }
      }));
    });
  }
}
