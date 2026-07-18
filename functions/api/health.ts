import { Env, admin, json } from '../lib/supa';

// 운영 진단용: 환경변수 존재 여부(값 미노출) + Supabase 연결 확인
export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const vars = {
    SUPABASE_URL: !!env.SUPABASE_URL,
    SUPABASE_URL_is_https: (env.SUPABASE_URL || '').startsWith('https://'),
    SERVICE_ROLE: !!env.SERVICE_ROLE,
    GEMINI_API_KEY: !!env.GEMINI_API_KEY,
    KAKAO_REST_KEY: !!env.KAKAO_REST_KEY,
    NAVER_CLIENT_ID: !!env.NAVER_CLIENT_ID,
    NAVER_CLIENT_SECRET: !!env.NAVER_CLIENT_SECRET,
  };
  let supabase = 'skip';
  if (vars.SUPABASE_URL_is_https && vars.SERVICE_ROLE) {
    try {
      const { error } = await admin(env).from('trips').select('id', { count: 'exact', head: true });
      supabase = error ? 'error: ' + error.message : 'ok';
    } catch (e: any) {
      supabase = 'throw: ' + e.message;
    }
  }
  return json({ vars, supabase });
};
