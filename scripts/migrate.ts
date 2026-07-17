// ponytail: CLI 없이 pg 직결로 마이그레이션 실행. supabase CLI 도입 시 db push로 대체 가능.
import 'dotenv/config';
import pg from 'pg';
import fs from 'node:fs/promises';
import path from 'node:path';

const dbUrl = process.env.SUPABASE_DB_URL;
if (!dbUrl) {
  console.error(`SUPABASE_DB_URL 이 .env에 없습니다.

Supabase 대시보드 → 상단 "Connect" 버튼 → Session pooler 탭의 연결 문자열을 복사해
scripts/.env 에 한 줄 추가하세요:

SUPABASE_DB_URL=postgresql://postgres.<ref>:<DB비밀번호>@aws-0-ap-northeast-2.pooler.supabase.com:5432/postgres
`);
  process.exit(1);
}

const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
const MIGRATIONS_DIR = path.resolve(import.meta.dirname, '../supabase/migrations');

async function main() {
  await client.connect();
  await client.query(`
    create table if not exists public._migrations (
      name text primary key,
      applied_at timestamptz not null default now()
    )`);

  const files = (await fs.readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  const { rows } = await client.query('select name from public._migrations');
  const applied = new Set(rows.map((r) => r.name));

  for (const file of files) {
    if (applied.has(file)) { console.log(`⏭  ${file} (이미 적용됨)`); continue; }
    const sql = await fs.readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    console.log(`▶ ${file} 적용 중…`);
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into public._migrations (name) values ($1)', [file]);
      await client.query('commit');
      console.log(`✅ ${file}`);
    } catch (e: any) {
      await client.query('rollback');
      console.error(`❌ ${file} 실패: ${e.message}`);
      process.exit(1);
    }
  }
  console.log('\n마이그레이션 완료');
  await client.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
