export class ProviderResponseTooLarge extends Error {}

export function requireHttpsProviderUrl(raw: unknown): URL {
  if (typeof raw !== 'string' || !raw.trim()) throw new Error('PROVIDER_URL_INVALID');
  const url = new URL(raw.trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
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
