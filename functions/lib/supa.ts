import { createClient, SupabaseClient } from '@supabase/supabase-js';

export interface Env {
  SUPABASE_URL: string;
  SERVICE_ROLE: string;
  GEMINI_API_KEY: string;
  KAKAO_REST_KEY: string;
  NAVER_CLIENT_ID?: string;
  NAVER_CLIENT_SECRET?: string;
  RESEND_API_KEY?: string;
}

export function admin(env: Env): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SERVICE_ROLE, {
    auth: { persistSession: false },
  });
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

// trip 조회 + 만료 검사. 만료·부재 시 null.
export async function getLiveTrip(env: Env, token: string) {
  const { data, error } = await admin(env)
    .from('trips').select('*').eq('trip_token', token).single();
  if (error || !data) return null;
  if (new Date(data.expires_at).getTime() < Date.now()) return null;
  return data;
}
