import assert from 'node:assert/strict';
import { createSession, verifySession, getCookie, sessionCookieName, setCookieHeader } from '../functions/lib/session.ts';

const SECRET = 'test-secret-please-rotate';
const future = new Date(Date.now() + 3600_000);
const past = new Date(Date.now() - 1000);

// 정상 발급 → 검증
const sess = await createSession(SECRET, 'abcd1234', future);
assert.equal(await verifySession(SECRET, sess), 'abcd1234');

// 만료된 세션
const expired = await createSession(SECRET, 'abcd1234', past);
assert.equal(await verifySession(SECRET, expired), null, '만료 세션이 통과됨');

// 서명 변조
assert.equal(await verifySession(SECRET, sess.slice(0, -2) + 'xx'), null, '변조 서명이 통과됨');

// 토큰 변조 (다른 trip으로 바꿔치기)
const [, exp, sig] = sess.split('.');
assert.equal(await verifySession(SECRET, `zzzz9999.${exp}.${sig}`), null, '토큰 바꿔치기가 통과됨');

// 다른 secret
assert.equal(await verifySession('other-secret', sess), null, '다른 secret으로 검증됨');

// 쓰레기 입력
assert.equal(await verifySession(SECRET, null), null);
assert.equal(await verifySession(SECRET, ''), null);
assert.equal(await verifySession(SECRET, 'a.b'), null);
assert.equal(await verifySession(SECRET, '../../../etc.123.sig'), null);

// 쿠키 파싱
const req = new Request('https://x.dev/', { headers: { Cookie: `foo=1; ${sessionCookieName('abcd1234')}=${encodeURIComponent(sess)}; bar=2` } });
assert.equal(getCookie(req, 'it_abcd1234'), sess);
assert.equal(getCookie(req, 'missing'), null);

// Set-Cookie 헤더 형식
const h = setCookieHeader('it_abcd1234', sess, future);
assert(h.includes('HttpOnly') && h.includes('Secure') && h.includes('SameSite=Lax'), '보안 속성 누락');

console.log('session.test.ts 통과');
