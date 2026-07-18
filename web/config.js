// 클라이언트 공개 키 (도메인/리퍼러 제한 필수 — 서버 비밀키는 절대 여기 두지 않는다)
window.ENV = {
  MAPS_KEY: "AIzaSyB1VW_6I0IarNUPvZqDbK-VVcQU1JL6kkE",  // Google Maps JS (리퍼러 제한)
  KAKAO_JS_KEY: "b7fbfc64116f56e2ebea6b52efd8b513",  // 카카오 JavaScript 키 (플랫폼>Web 도메인 등록됨)
  SUPABASE_URL: "https://zwhizodbofecynhpxumb.supabase.co",   // https://<ref>.supabase.co (공개)
  SUPABASE_ANON: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp3aGl6b2Rib2ZlY3luaHB4dW1iIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQyMzA1MjIsImV4cCI6MjA5OTgwNjUyMn0.IBpwqpbWkFY2eDw2Xu-Yi-CwTk764vKfRzqlWdCmdsk",  // Supabase 대시보드 > Settings > API > anon public 키 (공개 설계). SUPABASE_URL과 둘 다 있으면 trip.html이 Realtime broadcast를 구독해 실시간 동기화가 켜지고, 없으면 기존 폴링만 동작
  POSTHOG_KEY: "phc_pKXtBcfaFJp9NnQjfimMeumzzpHvJHyZKNFbfC4MVHa6",  // PostHog (공개 설계)
};
