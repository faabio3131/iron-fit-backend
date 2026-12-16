import type { Request, Response, NextFunction } from 'express';
import { Logger } from '@nestjs/common';
import { performance } from 'node:perf_hooks';
import { normalizeRequestSource, requestAdmissionRateKey } from './request-source';

// Ingress resource protection, not authorization. Persistent identity/step-up
// limits and physical-access concurrency guards remain authoritative.
export const HTTP_ADMISSION_POLICY = Object.freeze({
  // Partition the existing hard ceiling; ordinary traffic cannot spend the
  // reserved authentication or health capacity. No class is unlimited. The
  // internal-probe pool below (40 burst, 4/s) sits outside this ceiling and is
  // reachable only by direct, unforwarded loopback/private health probes.
  globalBurst: 600, globalPerSecond: 300,
  generalGlobalBurst: 400, generalGlobalPerSecond: 250,
  authGlobalBurst: 80, authGlobalPerSecond: 35,
  // Q live baseline exercises 80 concurrent/sequential readiness probes.
  // Keep bounded headroom for warmup and a subsequent physical burst probe.
  healthGlobalBurst: 120, healthGlobalPerSecond: 15,
  // Per-source health sublimit: one origin can never hold the shared readiness
  // pool empty (deploy/rollback probes). The burst still fits the Q baseline.
  healthIpBurst: 96, healthIpPerSecond: 3,
  // Reserved readiness capacity for direct internal probes (deploy, rollback,
  // compose healthcheck). Requests relayed by a proxy (X-Forwarded-For,
  // Forwarded or X-Real-IP) or with a public req.ip can never spend it. The
  // reverse proxy must always send one of those headers. When it runs dry,
  // probes fall back
  // to the ordinary health path above.
  probeBurst: 40, probePerSecond: 4,
  ipBurst: 240, ipPerSecond: 100,
  authBurst: 60, authPerSecond: 2,
  maxSources: 4096, sweepMs: 1000, idleMs: 120_000,
});
type Source = { tokens: number; authTokens: number; healthTokens: number; updatedAt: number };
export class HttpAdmissionBudget {
  private readonly sources = new Map<string,Source>();
  private readonly globalPools = {
    general: { tokens: Number(HTTP_ADMISSION_POLICY.generalGlobalBurst), at: 0, burst: HTTP_ADMISSION_POLICY.generalGlobalBurst, rate: HTTP_ADMISSION_POLICY.generalGlobalPerSecond },
    auth: { tokens: Number(HTTP_ADMISSION_POLICY.authGlobalBurst), at: 0, burst: HTTP_ADMISSION_POLICY.authGlobalBurst, rate: HTTP_ADMISSION_POLICY.authGlobalPerSecond },
    health: { tokens: Number(HTTP_ADMISSION_POLICY.healthGlobalBurst), at: 0, burst: HTTP_ADMISSION_POLICY.healthGlobalBurst, rate: HTTP_ADMISSION_POLICY.healthGlobalPerSecond },
  };
  private readonly probePool = { tokens: Number(HTTP_ADMISSION_POLICY.probeBurst), at: 0 };
  private lastSweep = -Infinity;
  private refill(source: Source, now: number) {
    const p=HTTP_ADMISSION_POLICY, seconds=Math.max(0,now-source.updatedAt)/1000;
    source.tokens=Math.min(p.ipBurst,source.tokens+seconds*p.ipPerSecond);
    source.authTokens=Math.min(p.authBurst,source.authTokens+seconds*p.authPerSecond);
    source.healthTokens=Math.min(p.healthIpBurst,source.healthTokens+seconds*p.healthIpPerSecond);
    source.updatedAt=Math.max(now,source.updatedAt);
  }
  allow(ip: unknown, sensitive: boolean, now=performance.now(), health=false, internalProbe=false): boolean {
    if(!Number.isFinite(now)||now<0)return false;
    const p=HTTP_ADMISSION_POLICY;
    if(internalProbe&&health&&!sensitive){
      const probe=this.probePool;
      probe.tokens=Math.min(p.probeBurst,probe.tokens+Math.max(0,now-probe.at)*p.probePerSecond/1000);
      probe.at=Math.max(now,probe.at);
      if(probe.tokens>=1){probe.tokens--;return true;}
    }
    if(now-this.lastSweep>=p.sweepMs){
      for(const [key,source] of this.sources)if(now-source.updatedAt>=p.idleMs)this.sources.delete(key);
      this.lastSweep=now;
    }
    const pool=this.globalPools[sensitive?'auth':health?'health':'general'];
    pool.tokens=Math.min(pool.burst,pool.tokens+Math.max(0,now-pool.at)*pool.rate/1000);
    pool.at=Math.max(now,pool.at);
    if(pool.tokens<1)return false;
    const key=requestAdmissionRateKey(ip);
    let source=this.sources.get(key);
    if(!source){
      if(this.sources.size>=p.maxSources){
        // Recycle only a fully replenished source: no reset of throttled identities.
        let reusable: string|undefined, oldest=Infinity;
        for(const [candidate,entry] of this.sources){
          const elapsed=Math.max(0,now-entry.updatedAt)/1000;
          if(entry.updatedAt<oldest&&entry.tokens+elapsed*p.ipPerSecond>=p.ipBurst&&
             entry.authTokens+elapsed*p.authPerSecond>=p.authBurst&&
             entry.healthTokens+elapsed*p.healthIpPerSecond>=p.healthIpBurst){reusable=candidate;oldest=entry.updatedAt;}
        }
        if(reusable===undefined)return false;
        this.sources.delete(reusable);
      }
      source={tokens:p.ipBurst,authTokens:p.authBurst,healthTokens:p.healthIpBurst,updatedAt:now};
      this.sources.set(key,source);
    }
    this.refill(source,now);
    const healthClass=!sensitive&&health;
    if(source.tokens<1||(sensitive&&source.authTokens<1)||(healthClass&&source.healthTokens<1))return false;
    source.tokens--;if(sensitive)source.authTokens--;if(healthClass)source.healthTokens--;pool.tokens--;
    return true;
  }
}
/** Any proxy forwarding header marks the request as relayed: a reverse proxy
 * that adds X-Forwarded-For/Forwarded/X-Real-IP is never treated as an internal
 * probe, even when trust proxy is off (TRUST_PROXY_HOPS=0) and req.ip equals
 * the proxy's own private address. */
export function hasForwardingHeaders(headers: unknown): boolean {
  if(!headers||typeof headers!=='object')return false;
  const h=headers as Record<string,unknown>;
  return ['x-forwarded-for','forwarded','x-real-ip'].some(k=>h[k]!==undefined&&h[k]!==null&&String(h[k]).trim()!=='');
}
/** A request counts as an internal probe only when the trusted-proxy boundary
 * did not rewrite req.ip (no forwarded client) and the TCP peer itself is
 * loopback or a private address (host curl, compose gateway). Forwarded public
 * clients always get their own req.ip and never qualify. */
export function isDirectInternalPeer(ip: unknown, socketAddress: unknown): boolean {
  const peer=normalizeRequestSource(socketAddress);
  if(peer==='unknown'||normalizeRequestSource(ip)!==peer)return false;
  if(peer.includes(':'))return peer==='::1'||/^f[cd][0-9a-f]{2}:/.test(peer);
  const [a,b]=peer.split('.').map(Number);
  return a===127||a===10||(a===172&&b>=16&&b<=31)||(a===192&&b===168);
}
export function createHttpAdmissionMiddleware(budget=new HttpAdmissionBudget()) {
  const logger=new Logger('HttpAdmission');
  const rejected={general:0,auth:0,health:0};
  let nextReport=0;
  return (req:Request,res:Response,next:NextFunction):void=>{
    // Express resolves req.ip using the configured trusted proxy boundary.
    // Never allocate buckets from X-Forwarded-For, tenant, token or body input.
    const readOnly=req.method.toUpperCase()==='GET'||req.method.toUpperCase()==='HEAD';
    const sensitive=!readOnly&&/^\/api\/v1\/(?:auth|student-onboarding)(?:\/|$)/i.test(req.path);
    const health=readOnly&&/^\/api\/v1\/health(?:\/(?:ready|live))?\/?$/i.test(req.path);
    const now=performance.now();
    const internalProbe=health&&!hasForwardingHeaders(req.headers)&&isDirectInternalPeer(req.ip,req.socket?.remoteAddress);
    if(!budget.allow(req.ip??req.socket?.remoteAddress,sensitive,now,health,internalProbe)){
      rejected[sensitive?'auth':health?'health':'general']++;
      // Bounded, aggregate operational signal. No IP, tenant, URL or credential.
      if(now>=nextReport){
        logger.warn(JSON.stringify({event:'HTTP_ADMISSION_REJECTED',...rejected}));
        rejected.general=0;rejected.auth=0;rejected.health=0;nextReport=now+60_000;
      }
      res.setHeader('Retry-After','1');res.status(429).json({statusCode:429,message:'Tente novamente mais tarde'});return;
    }
    next();
  };
}
