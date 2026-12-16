import { isIP } from 'node:net';

export function normalizeRequestSource(ip: unknown): string {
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


/** Admission grouping only: IPv4/mapped IPv4 stay canonical; IPv6 hosts share
 * the first 64 bits. Do not use this key for device identity or authorization. */
export function requestAdmissionRateKey(ip: unknown): string {
  const canonical = normalizeRequestSource(ip);
  if (!canonical.includes(':')) return canonical;
  const [left, right] = canonical.split('::');
  const head = left ? left.split(':') : [];
  const tail = right ? right.split(':') : [];
  const expanded = right === undefined ? head : [
    ...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail,
  ];
  if (expanded.length !== 8) return 'unknown';
  return expanded.slice(0, 4).map((part) => parseInt(part, 16).toString(16)).join(':') + '::/64';
}

// Keep the existing physical-ingress API on the same canonical implementation.
export const physicalRequestRateKey = requestAdmissionRateKey;
