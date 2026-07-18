// 클라이언트 공개 키 예시. 실제 값은 web/config.js (도메인/리퍼러 제한 필수)
window.ENV = {
  MAPS_KEY: "구글맵 JS API 키 (리퍼러 제한)",
  KAKAO_JS_KEY: "카카오 JavaScript 키 (플랫폼>Web 도메인 등록)",
  SUPABASE_URL: "https://<ref>.supabase.co",
  SUPABASE_ANON: "",  // Supabase 대시보드 > Settings > API > anon public 키. 넣으면 실시간 동기화 활성화(없으면 5초 폴링 그대로)
  GA4_ID: "",  // GA4 측정 ID G-XXXX — 넣으면 수집 시작
};
