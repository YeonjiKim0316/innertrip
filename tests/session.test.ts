import assert from 'node:assert/strict';
import { createSession, verifySession, getCookie, sessionCookieName, setCookieHeader } from '../functions/lib/session.ts';

const SECRET = 'test-secret-please-rotate';
const future = new Date(Date.now() + 3600_000);
const past = new Date(Date.now() - 1000);

// 정상 발급 → 검증 (role 기본값 'v')
const sess = await createSession(SECRET, 'abcd1234', future);
assert.deepEqual(await verifySession(SECRET, sess), { token: 'abcd1234', role: 'v' });

// role='o' 명시 발급 → 검증
const ownerSess = await createSession(SECRET, 'abcd1234', future, 'o');
assert.deepEqual(await verifySession(SECRET, ownerSess), { token: 'abcd1234', role: 'o' });

// role='v' 명시 발급 → 검증
const viewerSess = await createSession(SECRET, 'abcd1234', future, 'v');
assert.deepEqual(await verifySession(SECRET, viewerSess), { token: 'abcd1234', role: 'v' });

// 잘못된 role 문자열이 4파트에 들어간 쿠키는 거부
{
  const [token, , exp, sig] = ownerSess.split('.');
  assert.equal(await verifySession(SECRET, `${token}.x.${exp}.${sig}`), null, '알 수 없는 role이 통과됨');
}

// 만료된 세션 (신규 포맷)
const expired = await createSession(SECRET, 'abcd1234', past, 'o');
assert.equal(await verifySession(SECRET, expired), null, '만료 세션이 통과됨');

// 서명 변조
assert.equal(await verifySession(SECRET, sess.slice(0, -2) + 'xx'), null, '변조 서명이 통과됨');

// 토큰 변조 (다른 trip으로 바꿔치기)
{
  const [, role, exp, sig] = ownerSess.split('.');
  assert.equal(await verifySession(SECRET, `zzzz9999.${role}.${exp}.${sig}`), null, '토큰 바꿔치기가 통과됨');
}

// 다른 secret
assert.equal(await verifySession('other-secret', sess), null, '다른 secret으로 검증됨');

// 쓰레기 입력
assert.equal(await verifySession(SECRET, null), null);
assert.equal(await verifySession(SECRET, ''), null);
assert.equal(await verifySession(SECRET, 'a.b'), null);
assert.equal(await verifySession(SECRET, '../../../etc.123.sig'), null);

// ── 레거시(3파트) 쿠키 하위호환: role 없이 발급된 옛 세션도 여전히 검증되고, role='o'(소유자)로 취급된다.
{
  const enc = new TextEncoder();
  async function legacyHmac(secret: string, data: string): Promise<string> {
    const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
    return btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  const exp = Math.floor(future.getTime() / 1000);
  const legacyPayload = `abcd1234.${exp}`;
  const legacyCookie = `${legacyPayload}.${await legacyHmac(SECRET, legacyPayload)}`;
  assert.equal(legacyCookie.split('.').length, 3, '레거시 쿠키는 3파트여야 함');
  assert.deepEqual(await verifySession(SECRET, legacyCookie), { token: 'abcd1234', role: 'o' }, '레거시 쿠키는 role=o로 검증되어야 함');

  // 레거시 쿠키도 만료·변조는 그대로 거부되어야 함
  const legacyExpiredPayload = `abcd1234.${Math.floor(past.getTime() / 1000)}`;
  const legacyExpired = `${legacyExpiredPayload}.${await legacyHmac(SECRET, legacyExpiredPayload)}`;
  assert.equal(await verifySession(SECRET, legacyExpired), null, '만료된 레거시 쿠키가 통과됨');
  assert.equal(await verifySession(SECRET, legacyCookie.slice(0, -2) + 'xx'), null, '변조된 레거시 쿠키가 통과됨');
}

// 쿠키 파싱
const req = new Request('https://x.dev/', { headers: { Cookie: `foo=1; ${sessionCookieName('abcd1234')}=${encodeURIComponent(sess)}; bar=2` } });
assert.equal(getCookie(req, 'it_abcd1234'), sess);
assert.equal(getCookie(req, 'missing'), null);

// Set-Cookie 헤더 형식
const h = setCookieHeader('it_abcd1234', sess, future);
assert(h.includes('HttpOnly') && h.includes('Secure') && h.includes('SameSite=Lax'), '보안 속성 누락');

console.log('session.test.ts 통과');
