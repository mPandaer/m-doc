import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'm_doc_session';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

interface SessionPayload {
  iat: number;
  exp: number;
}

function encodeJson(payload: SessionPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

function sign(encodedPayload: string, secret: string): Buffer {
  return createHmac('sha256', secret).update(encodedPayload).digest();
}

export function signSession(secret: string, now = Date.now()): string {
  const payload: SessionPayload = { iat: now, exp: now + SESSION_TTL_SECONDS * 1000 };
  const encoded = encodeJson(payload);
  return `${encoded}.${sign(encoded, secret).toString('base64url')}`;
}

export function verifySession(token: string, secret: string, now = Date.now()): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, providedSignature] = parts as [string, string];

  const expectedSignature = sign(encoded, secret);
  const provided = Buffer.from(providedSignature, 'base64url');
  if (provided.length !== expectedSignature.length) return false;
  if (!timingSafeEqual(provided, expectedSignature)) return false;

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<SessionPayload>;
    return typeof payload.exp === 'number' && payload.exp > now;
  } catch {
    return false;
  }
}

export function checkPassword(input: string, expected: string): boolean {
  const inputDigest = createHash('sha256').update(input, 'utf8').digest();
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest();
  return timingSafeEqual(inputDigest, expectedDigest);
}

export function readCookie(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const pair of cookieHeader.split(';')) {
    const separator = pair.indexOf('=');
    if (separator === -1) continue;
    if (pair.slice(0, separator).trim() !== name) continue;
    const value = pair.slice(separator + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SECONDS}`;
}

export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
}
