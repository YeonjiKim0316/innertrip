// 공용 Supabase 클라이언트 헬퍼 — Node 21 호환 (ws 주입) + .env 변수명 별칭 허용
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

export const URL = (process.env.SUPABASE_URL || process.env.PROJECT_URL)!;
export const ANON_KEY = (process.env.SUPABASE_ANON_KEY || process.env.ANON)!;
export const SERVICE_KEY = (process.env.SUPABASE_SERVICE_ROLE || process.env.SERVICE_ROLE)!;

if (!URL || !ANON_KEY || !SERVICE_KEY) {
  throw new Error('필요 환경변수: SUPABASE_URL(PROJECT_URL) / SUPABASE_ANON_KEY(ANON) / SUPABASE_SERVICE_ROLE(SERVICE_ROLE)');
}

export function makeClient(key: string) {
  return createClient(URL, key, {
    auth: { persistSession: false },
    realtime: { transport: WebSocket as any },
  });
}
