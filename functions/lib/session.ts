// 동행자 세션 쿠키 — HMAC-SHA256 서명. Workers/Node 공용 (Web Crypto).
// 형식: <trip_token>.<만료epoch초>.<서명>
// 저장할 서버 상태가 없다 — 서명이 곧 인증. (ponytail: 세션 테이블 불필요, 폐기는 쿠키 만료로)

const enc = new TextEncoder();

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createSession(secret: string, tripToken: string, expiresAt: Date): Promise<string> {
  const exp = Math.floor(expiresAt.getTime() / 1000);
  const payload = `${tripToken}.${exp}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

// 유효하면 trip_token 반환, 아니면 null
export async function verifySession(secret: string, cookie: string | null | undefined): Promise<string | null> {
  if (!cookie) return null;
  const parts = cookie.split('.');
  if (parts.length !== 3) return null;
  const [token, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!/^[a-z0-9]{8}$/.test(token) || !Number.isFinite(exp)) return null;
  if (exp * 1000 < Date.now()) return null;
  const expect = await hmac(secret, `${token}.${expStr}`);
  return sig === expect ? token : null;
}

export function sessionCookieName(tripToken: string): string {
  return `it_${tripToken}`;
}

export function getCookie(request: Request, name: string): string | null {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(/;\s*/)) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return null;
}

export function setCookieHeader(name: string, value: string, expiresAt: Date): string {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Expires=${expiresAt.toUTCString()}`;
}
