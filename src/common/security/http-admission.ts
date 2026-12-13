import type { Request, Response, NextFunction } from 'express';
import { performance } from 'node:perf_hooks';
import { requestAdmissionRateKey } from './request-source';

// Ingress resource protection, not authorization. Persistent identity/step-up
// limits and physical-access concurrency guards remain authoritative.
export const HTTP_ADMISSION_POLICY = Object.freeze({
  globalBurst: 600, globalPerSecond: 300,
  ipBurst: 240, ipPerSecond: 100,
  authBurst: 60, authPerSecond: 2,
  maxSources: 4096, sweepMs: 1000, idleMs: 120_000,
});
type Source = { tokens: number; authTokens: number; updatedAt: number };
export class HttpAdmissionBudget {
  private readonly sources = new Map<string,Source>();
  private globalTokens = HTTP_ADMISSION_POLICY.globalBurst as number;
  private globalAt = 0;
  private lastSweep = -Infinity;
  private refill(source: Source, now: number) {
    const p=HTTP_ADMISSION_POLICY, seconds=Math.max(0,now-source.updatedAt)/1000;
    source.tokens=Math.min(p.ipBurst,source.tokens+seconds*p.ipPerSecond);
    source.authTokens=Math.min(p.authBurst,source.authTokens+seconds*p.authPerSecond);
    source.updatedAt=Math.max(now,source.updatedAt);
  }
  allow(ip: unknown, sensitive: boolean, now=performance.now()): boolean {
    if(!Number.isFinite(now)||now<0)return false;
    const p=HTTP_ADMISSION_POLICY;
    if(now-this.lastSweep>=p.sweepMs){
      for(const [key,source] of this.sources)if(now-source.updatedAt>=p.idleMs)this.sources.delete(key);
      this.lastSweep=now;
    }
    this.globalTokens=Math.min(p.globalBurst,this.globalTokens+Math.max(0,now-this.globalAt)*p.globalPerSecond/1000);
    this.globalAt=Math.max(now,this.globalAt);
    if(this.globalTokens<1)return false;
    const key=requestAdmissionRateKey(ip);
    let source=this.sources.get(key);
    if(!source){
      if(this.sources.size>=p.maxSources){
        // Recycle only a fully replenished source: no reset of throttled identities.
        let reusable: string|undefined, oldest=Infinity;
        for(const [candidate,entry] of this.sources){
          const elapsed=Math.max(0,now-entry.updatedAt)/1000;
          if(entry.updatedAt<oldest&&entry.tokens+elapsed*p.ipPerSecond>=p.ipBurst&&
             entry.authTokens+elapsed*p.authPerSecond>=p.authBurst){reusable=candidate;oldest=entry.updatedAt;}
        }
        if(reusable===undefined)return false;
        this.sources.delete(reusable);
      }
      source={tokens:p.ipBurst,authTokens:p.authBurst,updatedAt:now};
      this.sources.set(key,source);
    }
    this.refill(source,now);
    if(source.tokens<1||(sensitive&&source.authTokens<1))return false;
    source.tokens--;if(sensitive)source.authTokens--;this.globalTokens--;
    return true;
  }
}
export function createHttpAdmissionMiddleware(budget=new HttpAdmissionBudget()) {
  return (req:Request,res:Response,next:NextFunction):void=>{
    // Express resolves req.ip using the configured trusted proxy boundary.
    // Never allocate buckets from X-Forwarded-For, tenant, token or body input.
    const sensitive=req.method.toUpperCase()!=='GET'&&req.method.toUpperCase()!=='HEAD'&&
      /^\/api\/v1\/(?:auth|student-onboarding)(?:\/|$)/i.test(req.path);
    if(!budget.allow(req.ip??req.socket?.remoteAddress,sensitive)){
      res.setHeader('Retry-After','1');res.status(429).json({statusCode:429,message:'Tente novamente mais tarde'});return;
    }
    next();
  };
}
