// 동행자 세션 쿠키 — HMAC-SHA256 서명. Workers/Node 공용 (Web Crypto).
// 형식(신규): <trip_token>.<role: o|v>.<만료epoch초>.<서명>  — o=owner(소유자), v=viewer(동행자/열람자)
// 형식(레거시, 하위호환): <trip_token>.<만료epoch초>.<서명>  — role 없음, 검증 성공 시 role='o'로 취급
//   (레거시 쿠키는 "함께 편집" 기능 이전에 발급된 것이라 전원이 편집 가능했던 시절의 세션이므로,
//    이번 역할 도입으로 갑자기 권한을 잃지 않도록 소유자로 간주한다)
// 저장할 서버 상태가 없다 — 서명이 곧 인증. (ponytail: 세션 테이블 불필요, 폐기는 쿠키 만료로)

const enc = new TextEncoder();

export type SessionRole = 'o' | 'v';

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function createSession(
  secret: string, tripToken: string, expiresAt: Date, role: SessionRole = 'v',
): Promise<string> {
  const exp = Math.floor(expiresAt.getTime() / 1000);
  const payload = `${tripToken}.${role}.${exp}`;
  return `${payload}.${await hmac(secret, payload)}`;
}

export interface VerifiedSession { token: string; role: SessionRole; }

// 유효하면 { token, role } 반환, 아니면 null. 신규(4파트)·레거시(3파트) 쿠키 모두 지원.
export async function verifySession(
  secret: string, cookie: string | null | undefined,
): Promise<VerifiedSession | null> {
  if (!cookie) return null;
  const parts = cookie.split('.');

  if (parts.length === 4) {
    const [token, role, expStr, sig] = parts;
    const exp = Number(expStr);
    if (!/^[a-z0-9]{8}$/.test(token) || (role !== 'o' && role !== 'v') || !Number.isFinite(exp)) return null;
    if (exp * 1000 < Date.now()) return null;
    const expect = await hmac(secret, `${token}.${role}.${expStr}`);
    return sig === expect ? { token, role } : null;
  }

  if (parts.length === 3) {
    // 레거시 쿠키: role 없이 발급됨 → 소유자로 취급(하위호환, 위 헤더 설명 참고)
    const [token, expStr, sig] = parts;
    const exp = Number(expStr);
    if (!/^[a-z0-9]{8}$/.test(token) || !Number.isFinite(exp)) return null;
    if (exp * 1000 < Date.now()) return null;
    const expect = await hmac(secret, `${token}.${expStr}`);
    return sig === expect ? { token, role: 'o' } : null;
  }

  return null;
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
