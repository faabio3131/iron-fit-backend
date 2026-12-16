import { normalizeRequestSource } from '../common/security/request-source';

export const IRON_RUNTIME_ENVIRONMENTS = ['DEV', 'HOMOLOG', 'PROD'] as const;

export type IronRuntimeEnvironment =
  (typeof IRON_RUNTIME_ENVIRONMENTS)[number];

export type RuntimeIdentity = {
  service: 'gym-saas-backend';
  runtimeEnvironment: IronRuntimeEnvironment;
  nodeEnvironment: string;
  buildSha: string;
  releaseVersion: string;
};

function required(
  env: NodeJS.ProcessEnv,
  key: string,
): string {
  const value = env[key]?.trim();
  if (!value) throw new Error(key + ' obrigatório no runtime');
  return value;
}

function httpsUrl(value: string, key: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(key + ' deve ser URL absoluta válida');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(key + ' deve usar HTTPS');
  }
  return parsed.toString().replace(/\/$/, '');
}

export function resolveIronRuntimeEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): IronRuntimeEnvironment {
  const value = env.IRON_RUNTIME_ENV?.trim().toUpperCase();
  if (!value || !IRON_RUNTIME_ENVIRONMENTS.includes(value as IronRuntimeEnvironment)) {
    throw new Error('IRON_RUNTIME_ENV deve ser DEV, HOMOLOG ou PROD');
  }
  return value as IronRuntimeEnvironment;
}

export function runtimeIdentity(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeIdentity {
  const runtimeEnvironment = resolveIronRuntimeEnvironment(env);
  return {
    service: 'gym-saas-backend',
    runtimeEnvironment,
    nodeEnvironment: env.NODE_ENV?.trim() || 'development',
    buildSha: env.IRON_BUILD_SHA?.trim() || 'unknown',
    releaseVersion: env.IRON_RELEASE_VERSION?.trim() || 'unreleased',
  };
}

export function assertRuntimeStartupConfiguration(
  env: NodeJS.ProcessEnv = process.env,
): RuntimeIdentity {
  const identity = runtimeIdentity(env);

  required(env, 'DATABASE_URL');
  resolveAiQuotaRecoveryEnabled(env);

  if (
    identity.runtimeEnvironment === 'PROD'
    && identity.nodeEnvironment !== 'production'
  ) {
    throw new Error('PROD exige NODE_ENV=production');
  }

  const productionShaped =
    identity.nodeEnvironment === 'production'
    && (
      identity.runtimeEnvironment === 'HOMOLOG'
      || identity.runtimeEnvironment === 'PROD'
    );

  if (productionShaped) {
    resolveTrustedProxy(env);
    const buildSha = required(env, 'IRON_BUILD_SHA');
    if (!/^[A-Za-z0-9._-]{7,128}$/.test(buildSha)) {
      throw new Error('IRON_BUILD_SHA possui formato inválido');
    }

    httpsUrl(required(env, 'WEB_APP_URL'), 'WEB_APP_URL');

    const origins = required(env, 'CORS_ORIGINS')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (origins.length === 0) {
      throw new Error('CORS_ORIGINS exige ao menos uma origem');
    }
    for (const origin of origins) httpsUrl(origin, 'CORS_ORIGINS');

    const metricsToken = required(env, 'OBSERVABILITY_METRICS_TOKEN');
    if (metricsToken.length < 32) {
      throw new Error(
        'OBSERVABILITY_METRICS_TOKEN deve ter ao menos 32 caracteres',
      );
    }
  }

  if (identity.runtimeEnvironment === 'PROD') {
    if (
      !['OCI', 'LOCAL_ENCRYPTED'].includes(
        env.INTEGRATION_SECRET_VAULT_BACKEND?.trim().toUpperCase() ?? '',
      )
    ) {
      throw new Error(
        'PROD exige INTEGRATION_SECRET_VAULT_BACKEND=OCI ou LOCAL_ENCRYPTED',
      );
    }

    if (
      env.SAAS_BILLING_PROVIDER?.trim().toUpperCase()
      === 'INTERNAL_SANDBOX'
    ) {
      throw new Error(
        'INTERNAL_SANDBOX de billing e proibido em PROD',
      );
    }

    if (
      env.SAAS_BILLING_SANDBOX_ENABLED?.trim().toLowerCase() === 'true'
    ) {
      throw new Error(
        'SAAS_BILLING_SANDBOX_ENABLED=true e proibido em PROD',
      );
    }
  }

  return identity;
}

export const DEFAULT_BCRYPT_COST = 12;

export function resolveBcryptCost(
  env: NodeJS.ProcessEnv = process.env,
): number {
  const raw = (env.BCRYPT_COST ?? '').trim();
  if (!raw) return DEFAULT_BCRYPT_COST;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 10 || value > 15) {
    throw new Error('BCRYPT_COST deve ser inteiro entre 10 e 15');
  }
  return value;
}

function assert32ByteKey(env: NodeJS.ProcessEnv, key: string): void {
  const raw = required(env, key);
  const buffer = /^[0-9a-f]{64}$/i.test(raw)
    ? Buffer.from(raw, 'hex')
    : Buffer.from(raw, 'base64');
  if (buffer.length !== 32) {
    throw new Error(key + ' deve representar exatamente 32 bytes');
  }
}

// MFA_ENCRYPTION_KEY and AUTH_ACTION_TOKEN_ENCRYPTION_KEY are otherwise
// validated lazily, on first use. Requiring them here guarantees a deployment
// missing either key refuses to boot instead of failing mid-flight on the
// first MFA enrollment or action-token issuance.
export function assertRuntimeCryptoKeys(
  env: NodeJS.ProcessEnv = process.env,
): void {
  assert32ByteKey(env, 'MFA_ENCRYPTION_KEY');
  assert32ByteKey(env, 'AUTH_ACTION_TOKEN_ENCRYPTION_KEY');
}

/** Require explicit topology in PROD and production-shaped HOMOLOG.
 * 0 remains valid for a directly reached backend. Correct hop topology and
 * prevention of bypassing the configured proxy are infrastructure gates. */
export function resolveTrustProxyHops(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.TRUST_PROXY_HOPS;
  const runtime = resolveIronRuntimeEnvironment(env);
  const explicit = runtime === 'PROD' || (runtime === 'HOMOLOG' && env.NODE_ENV?.trim() === 'production');
  if (raw === undefined && !explicit) return 0;
  if (typeof raw !== 'string' || !/^(?:[0-9]|10)$/.test(raw.trim())) {
    throw new Error('TRUST_PROXY_HOPS deve ser explicitamente configurado como inteiro entre 0 e 10 em PROD/HOMOLOG operacional');
  }
  return Number(raw.trim());
}

/**
 * Hop count alone trusts any adjacent container. Pin exact proxy source
 * addresses as well; a non-proxy peer must never influence req.ip through XFF.
 * No CIDR, wildcard or hostname is accepted. An IP change fails safely until
 * the operator verifies the new proxy address and updates configuration.
 */
export function resolveTrustedProxy(env: NodeJS.ProcessEnv = process.env): false | ((address: string, hop: number) => boolean) {
  const hops=resolveTrustProxyHops(env);
  const raw=env.TRUST_PROXY_IPS?.trim()??'';
  if(hops===0){
    if(raw)throw new Error('TRUST_PROXY_IPS deve estar vazio quando TRUST_PROXY_HOPS=0');
    return false;
  }
  const entries=raw.split(',').map(value=>normalizeRequestSource(value.trim()));
  if(!raw||entries.length<hops||entries.length>32||entries.some(value=>
    value==='unknown'||value==='0.0.0.0'||value==='::')||new Set(entries).size!==entries.length){
    throw new Error('TRUST_PROXY_IPS exige endereços IP exatos e distintos dos proxies autorizados');
  }
  const trusted=new Set(entries);
  return (address,hop)=>Number.isInteger(hop)&&hop>=0&&hop<hops&&trusted.has(normalizeRequestSource(address));
}

/** Explicit, reversible operator control; recovery stays enabled by default. */
export function resolveAiQuotaRecoveryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw=env.IRON_AI_QUOTA_RECOVERY_ENABLED;
  if(raw===undefined||raw.trim().toLowerCase()==='true')return true;
  if(raw.trim().toLowerCase()==='false')return false;
  throw new Error('IRON_AI_QUOTA_RECOVERY_ENABLED deve ser true ou false');
}
