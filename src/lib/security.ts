export const MESSAGE_TTL_MS = 48 * 60 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VOICE_PATH_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(enc|webm|m4a|ogg)$/i;

export function isExpired48h(iso: string, nowMs = Date.now()): boolean {
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return false;
  return nowMs - ts > MESSAGE_TTL_MS;
}

export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = '/home'
): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (/[\r\n\0\\]/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, 'https://gist-bird.local');
    if (parsed.origin !== 'https://gist-bird.local') return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function isValidPublicEcdhJwk(raw: string): boolean {
  if (!raw || typeof raw !== 'string' || raw.length > 2048) return false;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    if ('d' in parsed) return false; // Strictly reject private key material
    if (parsed.kty !== 'EC' || parsed.crv !== 'P-256') return false;
    if (typeof parsed.x !== 'string' || parsed.x.length < 20) return false;
    if (typeof parsed.y !== 'string' || parsed.y.length < 20) return false;
    return true;
  } catch {
    return false;
  }
}

export function isSafeVoicePath(chatId: string, path: string): boolean {
  if (!UUID_RE.test(chatId)) return false;
  if (!path || path.includes('..')) return false;
  const match = VOICE_PATH_RE.exec(path);
  if (!match) return false;
  return match[1].toLowerCase() === chatId.toLowerCase();
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(host)) return true;
  if (/^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  const m172 = /^172\.(\d+)\./.exec(host);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function isValidPushEndpoint(endpoint: string): boolean {
  if (!endpoint || typeof endpoint !== 'string' || endpoint.length > 2048) return false;
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:') return false;
    if (!url.hostname || isPrivateOrLocalHostname(url.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}
