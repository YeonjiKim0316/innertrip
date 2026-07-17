// 관리자 계정 생성/갱신 CLI — npx tsx create-admin.ts <email> <password>
import { makeClient, SERVICE_KEY } from './sb.ts';

async function main() {
  const [email, password] = process.argv.slice(2);
  if (!email || !password) {
    console.log('사용법: npx tsx create-admin.ts <email> <password>');
    process.exit(1);
  }

  const admin = makeClient(SERVICE_KEY);

  // 기존 유저 검색 (listUsers는 페이지네이션 — 관리자 수가 적다는 전제 하에 1페이지만 조회)
  let existing: any = null;
  let page = 1;
  while (true) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 });
    if (error) { console.error('listUsers 실패:', error.message); process.exit(1); }
    existing = data.users.find((u: any) => u.email === email);
    if (existing || data.users.length < 200) break;
    page += 1;
  }

  if (existing) {
    const { data, error } = await admin.auth.admin.updateUserById(existing.id, {
      password,
      app_metadata: { ...existing.app_metadata, role: 'admin' },
    });
    if (error || !data?.user) { console.error('업데이트 실패:', error?.message); process.exit(1); }
    console.log('✅ 관리자 갱신 완료:', data.user.id);
    return;
  }

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    app_metadata: { role: 'admin' },
  });
  if (error || !data?.user) { console.error('생성 실패:', error?.message); process.exit(1); }
  console.log('✅ 관리자 생성 완료:', data.user.id);
}

main().catch((e) => { console.error('실패:', e.message); process.exit(1); });
