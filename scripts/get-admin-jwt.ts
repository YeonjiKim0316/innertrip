// 테스트용: admin 계정 로그인 → JWT 출력. 사용: ADMIN_EMAIL=.. ADMIN_PW=.. npx tsx get-admin-jwt.ts
import { makeClient, ANON_KEY } from './sb.ts';

const email = process.env.ADMIN_EMAIL || 'kimyeonji3@gmail.com';
const pw = process.env.ADMIN_PW;
if (!pw) { console.error('ADMIN_PW 필요'); process.exit(1); }

const c = makeClient(ANON_KEY);
const { data, error } = await c.auth.signInWithPassword({ email, password: pw });
if (error || !data.session) { console.error('LOGIN FAIL:', error?.message); process.exit(1); }
console.log(data.session.access_token);
