import type { VercelRequest } from './vercel-types.js';

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '').toLowerCase();
}

function extractOrigin(req: VercelRequest): string | null {
  const originHeader = req.headers.origin;
  if (typeof originHeader === 'string' && originHeader) {
    return normalizeOrigin(originHeader);
  }

  const refererHeader = req.headers.referer;
  if (typeof refererHeader === 'string' && refererHeader) {
    try {
      return normalizeOrigin(new URL(refererHeader).origin);
    } catch {
      return null;
    }
  }

  return null;
}

// Fixed allow-list only. Do NOT derive allowed origins from any request-controlled
// value (e.g. req.headers.host) — a client can set an arbitrary Host header and
// would otherwise be able to whitelist itself.
function getAllowedOrigins(): string[] {
  const configured = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => normalizeOrigin(origin))
    .filter(Boolean);

  const defaults = [
    'https://kiwimu.com',
    'https://www.kiwimu.com',
    'https://map.kiwimu.com',
    'https://moonmap.kiwimu.com',
    // 舊正式別名：仍有 LINE 圖文選單／舊連結導入的真實客人（2026-12-18 查：30 天 13 次開始結帳、0 筆寫入）。
    // 固定字串、非萬用字元，不開放其他 *.vercel.app 預覽網址。
    'https://moon-map-original.vercel.app',
    'http://localhost:3000',
    'http://localhost:5173',
  ];

  // Vercel preview deployments (*.vercel.app) are only allowed when explicitly
  // configured via env var — no wildcard/pattern matching against the request.
  const previewOrigin = process.env.ALLOWED_PREVIEW_ORIGIN
    ? normalizeOrigin(process.env.ALLOWED_PREVIEW_ORIGIN)
    : null;

  const allowed = [...defaults, ...configured];
  if (previewOrigin) {
    allowed.push(previewOrigin);
  }

  return Array.from(new Set(allowed));
}

export function verifyTrustedRequest(req: VercelRequest): boolean {
  const expectedToken = process.env.INTERNAL_API_TOKEN;
  const providedToken = req.headers['x-internal-token'];

  if (expectedToken && typeof providedToken === 'string' && providedToken === expectedToken) {
    return true;
  }

  const origin = extractOrigin(req);
  if (!origin) {
    return false;
  }

  const allowedOrigins = getAllowedOrigins();
  return allowedOrigins.includes(origin);
}
