/**
 * [SIM-HIGH-22 | SIM-HIGH-23 | SIM-HIGH-24 | SIM-MED-29 | sim-10 PP-01, PP-03, XSS-01, XSS-02]
 * Shared, dependency-free sanitizers for every untrusted load path
 * (localStorage settings/templates/drawings, BroadcastChannel and OS clipboard payloads).
 *
 * - `sanitizeCssColor`: strict allow-list of CSS color syntaxes; anything that could smuggle
 *   extra declarations or resource loads (`url(`, `;`, `expression(`, `javascript:`, `var(`,
 *   comments, gradients, …) is rejected.
 * - `clampNumber`: finite-number gate + range clamp.
 * - `stripDangerousKeys`: deep copy that drops `__proto__`, `constructor`, `prototype` own keys
 *   (JSON.parse creates `__proto__` as an *own* key, which later `obj[k] = v` loops turn into a
 *   prototype swap).
 */

const DANGEROUS_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

export function isDangerousKey(key: string): boolean {
  return DANGEROUS_KEYS.has(key);
}

/** Max accepted CSS color string length (longest legit form: `rgba(255, 255, 255, 0.123)` ≈ 26). */
const MAX_COLOR_LENGTH = 64;

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

// Number token: 255 | 12.5 | .5 (no exponent, no sign) with optional % suffix
const NUM = '(?:\\d{1,3}(?:\\.\\d+)?|\\.\\d+)%?';
// Legacy comma syntax: rgb(r, g, b) / rgba(r, g, b, a)
const RGB_COMMA_RE = new RegExp(
  `^rgba?\\(\\s*(${NUM})\\s*,\\s*(${NUM})\\s*,\\s*(${NUM})\\s*(?:,\\s*(${NUM})\\s*)?\\)$`,
  'i'
);
// Modern space syntax: rgb(r g b) / rgb(r g b / a)
const RGB_SPACE_RE = new RegExp(
  `^rgba?\\(\\s*(${NUM})\\s+(${NUM})\\s+(${NUM})\\s*(?:\\/\\s*(${NUM})\\s*)?\\)$`,
  'i'
);

/** Named colors actually used by the project's defaults. */
const SAFE_NAMED_COLORS: ReadonlySet<string> = new Set(['transparent', 'white', 'black']);

function isValidChannelToken(token: string): boolean {
  const pct = token.endsWith('%');
  const n = Number(pct ? token.slice(0, -1) : token);
  if (!Number.isFinite(n) || n < 0) return false;
  return pct ? n <= 100 : n <= 255;
}

function isValidAlphaToken(token: string): boolean {
  const pct = token.endsWith('%');
  const n = Number(pct ? token.slice(0, -1) : token);
  if (!Number.isFinite(n) || n < 0) return false;
  return pct ? n <= 100 : n <= 1;
}

/**
 * Returns the trimmed color if it matches the strict allow-list, otherwise `fallback`.
 * Accepted: `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()` (comma or space/slash syntax,
 * channel 0..255 or 0..100%, alpha 0..1 or 0..100%), `transparent`, `white`, `black`.
 */
export function sanitizeCssColor(input: unknown): string | undefined;
export function sanitizeCssColor(input: unknown, fallback: string): string;
export function sanitizeCssColor(input: unknown, fallback?: string): string | undefined {
  if (typeof input !== 'string') return fallback;
  const raw = input.trim();
  if (raw.length === 0 || raw.length > MAX_COLOR_LENGTH) return fallback;
  if (HEX_COLOR_RE.test(raw)) return raw;
  const lower = raw.toLowerCase();
  if (SAFE_NAMED_COLORS.has(lower)) return lower;
  const m = RGB_COMMA_RE.exec(raw) ?? RGB_SPACE_RE.exec(raw);
  if (m) {
    if (
      isValidChannelToken(m[1]) &&
      isValidChannelToken(m[2]) &&
      isValidChannelToken(m[3]) &&
      (m[4] === undefined || isValidAlphaToken(m[4]))
    ) {
      return raw;
    }
  }
  return fallback;
}

/** Finite-number gate with clamp. Non-number / NaN / ±Infinity → `fallback`. */
export function clampNumber(value: unknown, fallback: number, min: number, max: number): number;
export function clampNumber(
  value: unknown,
  fallback: undefined,
  min: number,
  max: number
): number | undefined;
export function clampNumber(
  value: unknown,
  fallback: number | undefined,
  min: number,
  max: number
): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function isPlainObjectLike(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Deep copy of JSON-like data that drops dangerous own keys at every level.
 * Output objects are ordinary `{}` literals created via `Object.defineProperty`-free assignment
 * of *safe* keys only, so no prototype can be swapped. Depth-limited to avoid pathological input.
 */
export function stripDangerousKeys<T>(value: T, maxDepth = 12): T {
  const walk = (v: unknown, depth: number): unknown => {
    if (depth > maxDepth) return undefined;
    if (Array.isArray(v)) {
      return v.map((item) => walk(item, depth + 1));
    }
    if (isPlainObjectLike(v)) {
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(v)) {
        if (isDangerousKey(key)) continue;
        out[key] = walk(v[key], depth + 1);
      }
      return out;
    }
    return v;
  };
  return walk(value, 0) as T;
}
