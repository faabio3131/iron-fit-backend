import { isIP } from 'node:net';
import { lookup } from 'node:dns';
import * as https from 'node:https';

export class ProviderResponseTooLarge extends Error {}

export function requireHttpsProviderUrl(raw: unknown): URL {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('PROVIDER_URL_INVALID');
  const url = new URL(raw.trim());
  const host = url.hostname.toLowerCase();
  // URL normalizes decimal/octal/hex IPv4 and bracketed IPv6. Provider
  // destinations must have a DNS name; literal addresses/local aliases are
  // not credential destinations, even if configured as HTTPS.
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      isIP(host.replace(/^\[|\]$/g, '')) !== 0 || !host.includes('.') ||
      host.endsWith('.') || /(?:^|\.)(?:localhost|local|internal|lan|home|arpa)$/.test(host)) {
    throw new Error('PROVIDER_URL_INVALID');
  }
  return url;
}

export function requireEvolutionProviderUrl(raw: unknown, env: NodeJS.ProcessEnv = process.env): URL {
  const target = requireHttpsProviderUrl(raw);
  const trusted = requireHttpsProviderUrl(env.IRON_EVOLUTION_ALLOWED_ORIGIN);
  if (trusted.pathname !== '/' || trusted.origin !== target.origin) {
    throw new Error('EVOLUTION_ORIGIN_NOT_AUTHORIZED');
  }
  return target;
}

/** Callback is a separate trust boundary: never send a per-instance bearer
 * to a tenant-selected or arbitrary callback. The FM runtime pins the full URL. */
export function requireEvolutionWebhookUrl(raw: unknown, env: NodeJS.ProcessEnv = process.env): URL {
  const target = requireHttpsProviderUrl(raw);
  const trusted = requireHttpsProviderUrl(env.IRON_EVOLUTION_ALLOWED_WEBHOOK_URL);
  if (trusted.pathname !== '/api/v1/webhooks/evolution' || target.href !== trusted.href) {
    throw new Error('EVOLUTION_WEBHOOK_NOT_AUTHORIZED');
  }
  return target;
}

export type OAuthEndpointOperation = 'authorize' | 'exchange' | 'revoke';

/** A provider's global configuration cannot redirect credentials to another provider. */
export function requireOAuthProviderEndpoint(raw: unknown, provider: string, operation: OAuthEndpointOperation): string {
  const url = requireHttpsProviderUrl(raw);
  const valid = provider === 'meta'
    ? (operation === 'authorize' && url.origin === 'https://www.facebook.com' &&
        /^\/v[0-9]+\.[0-9]+\/dialog\/oauth$/.test(url.pathname)) ||
      (operation === 'exchange' && url.origin === 'https://graph.facebook.com' &&
        /^\/v[0-9]+\.[0-9]+\/oauth\/access_token$/.test(url.pathname))
    : provider === 'google' &&
      ((operation === 'authorize' && url.origin === 'https://accounts.google.com' && url.pathname === '/o/oauth2/v2/auth') ||
       (operation === 'exchange' && url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token') ||
       (operation === 'revoke' && url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/revoke'));
  if (!valid) throw new Error('OAUTH_PROVIDER_ENDPOINT_NOT_AUTHORIZED');
  return url.toString();
}

/** Public-unicast DNS answers only. Reject IPv4-mapped, link local, loopback,
 * private, carrier-NAT, reserved/documentation and transition addresses. */
export function isPublicProviderAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a,b] = address.split('.').map(Number);
    return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && [0, 88, 168].includes(b)) ||
      (a === 198 && [18, 19, 51].includes(b)) || (a === 203 && b === 0));
  }
  return isIP(address) === 6 && /^[23][0-9a-f]{3}:/i.test(address) &&
    !/^2001:(?:0|10|20|db8):/i.test(address) && !/^2002:/i.test(address);
}

// The actual TCP/TLS connect uses the checked DNS results, not a separate
// preflight lookup followed by a second, potentially rebound lookup.
export function publicProviderLookup(hostname: string, options: any, callback: any, resolver: typeof lookup = lookup): void {
  resolver(hostname, { all: true, verbatim: true }, (error, addresses) => {
    if (error || !addresses.length || addresses.some(entry => !isPublicProviderAddress(entry.address))) {
      callback(new Error('PROVIDER_DNS_EGRESS_DENIED'));
      return;
    }
    if (options?.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}

type PublicProviderRequest = { method?: string; headers?: Record<string,string>; body?: string; signal?: AbortSignal; redirect?: 'error' };
/** Used for the runtime-configurable Evolution origin and OAuth secret exchange.
 * No pooled socket, redirect, TLS bypass, unbounded response, or second DNS resolution. */
export function fetchPublicProvider(raw: URL | string, init: PublicProviderRequest, maxBytes: number): Promise<Response> {
  const url = requireHttpsProviderUrl(String(raw));
  return new Promise((resolve, reject) => {
    const request = https.request(url, {
      method: init.method ?? 'GET',
      headers: { ...init.headers, ...(init.body === undefined ? {} : { 'Content-Length': String(Buffer.byteLength(init.body)) }) },
      signal: init.signal, agent: false,
      lookup: publicProviderLookup as typeof lookup,
    }, response => {
      const status = response.statusCode ?? 502;
      if (status < 200 || status > 599 || (status >= 300 && status < 400)) {
        response.destroy(); reject(new Error('PROVIDER_REDIRECT_OR_STATUS_DENIED')); return;
      }
      if (Number(response.headers['content-length']) > maxBytes) {
        response.destroy(); reject(new ProviderResponseTooLarge()); return;
      }
      let size = 0;
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) { reject(new ProviderResponseTooLarge()); response.destroy(); }
        else chunks.push(chunk);
      });
      response.on('aborted', () => reject(new Error('PROVIDER_RESPONSE_ABORTED')));
      response.on('error', () => reject(new Error('PROVIDER_RESPONSE_FAILED')));
      response.on('end', () => {
        try {
          const body = status === 204 || status === 205 ? null : Buffer.concat(chunks).toString('utf8');
          resolve(new Response(body, { status }));
        } catch { reject(new Error('PROVIDER_RESPONSE_INVALID')); }
      });
    });
    request.on('error', () => reject(new Error('PROVIDER_TRANSPORT_FAILED')));
    request.end(init.body);
  });
}

// Enforce the limit while reading the response, not after buffering it all.
export async function readProviderResponse(response: Response, maxBytes: number): Promise<string> {
  const declared = response.headers.get('content-length');
  if (declared !== null && Number(declared) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new ProviderResponseTooLarge();
  }
  const reader = response.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  const parts: string[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new ProviderResponseTooLarge();
      }
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return parts.join('');
  } finally { reader.releaseLock(); }
}
