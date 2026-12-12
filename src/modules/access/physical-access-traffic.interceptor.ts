import { CallHandler, ExecutionContext, HttpException, HttpStatus, Injectable, NestInterceptor } from '@nestjs/common';
import { isIP } from 'node:net';
import { performance } from 'node:perf_hooks';
import { defer, finalize, Observable } from 'rxjs';

// Process-wide admission control. Bounds work before database lookups, even for
// invalid device IDs/tokens. Never allocate a bucket from a claimed device ID,
// nonce, QR, or raw forwarding header. The app's configured trusted-proxy
// boundary is the sole source of request.ip.
export const PHYSICAL_ACCESS_BUDGET = Object.freeze({
  globalBurst: 160, globalPerSecond: 80, globalConcurrent: 24,
  ipBurst: 60, ipPerSecond: 20, ipConcurrent: 12,
  maxIpBuckets: 2048, idleMs: 60_000, sweepMs: 1000,
});

type Bucket = { tokens: number; updatedAt: number; touchedAt: number; active: number };

export function physicalAccessSource(ip: unknown): string {
  if (typeof ip !== 'string' || ip.length > 64 || !isIP(ip)) return 'unknown';
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped && isIP(mapped[1]) === 4) return mapped[1];
  if (isIP(ip) === 4) return ip;
  // Normalize equivalent IPv6 spellings, including hex-encoded mapped IPv4.
  let canonical: string;
  try {
    canonical = new URL('http://[' + ip + ']/').hostname.slice(1, -1);
  } catch {
    // Scoped or otherwise non-canonical addresses must not yield a 500.
    return 'unknown';
  }
  const hexMapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (hexMapped) {
    const high = parseInt(hexMapped[1], 16), low = parseInt(hexMapped[2], 16);
    return [high >>> 8, high & 255, low >>> 8, low & 255].join('.');
  }
  return canonical;
}

@Injectable()
export class PhysicalAccessTrafficBudget {
  private readonly sources = new Map<string, Bucket>();
  private readonly global: Bucket = { tokens: PHYSICAL_ACCESS_BUDGET.globalBurst, updatedAt: 0, touchedAt: 0, active: 0 };
  private lastSweep = -Infinity;

  private refill(bucket: Bucket, now: number, burst: number, rate: number) {
    bucket.tokens = Math.min(burst, bucket.tokens + Math.max(0, now - bucket.updatedAt) * rate / 1000);
    bucket.updatedAt = Math.max(bucket.updatedAt, now);
  }

  tryEnter(ip: unknown, now = performance.now()): (() => void) | null {
    const policy = PHYSICAL_ACCESS_BUDGET;
    if (!Number.isFinite(now) || now < 0) return null;
    if (now - this.lastSweep >= policy.sweepMs) {
      for (const [key, entry] of this.sources) {
        if (entry.active === 0 && now - entry.touchedAt >= policy.idleMs) this.sources.delete(key);
      }
      this.lastSweep = now;
    }
    this.refill(this.global, now, policy.globalBurst, policy.globalPerSecond);
    if (this.global.active >= policy.globalConcurrent || this.global.tokens < 1) return null;
    const key = physicalAccessSource(ip);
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
      // Release on completion/error, not when an untrusted client closes its
      // socket: a transaction already underway must still occupy a slot.
      try {
        return next.handle().pipe(finalize(release));
      } catch (error) {
        release();
        throw error;
      }
    });
  }
}
