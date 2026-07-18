// GA4 로더 — GA4_ID 없으면 완전 no-op. PII 전송 금지 (익명 id만).
if (window.ENV && window.ENV.GA4_ID) {
  const s = document.createElement('script');
  s.async = true; s.src = 'https://www.googletagmanager.com/gtag/js?id=' + window.ENV.GA4_ID;
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () { dataLayer.push(arguments); };
  gtag('js', new Date());
  gtag('config', window.ENV.GA4_ID, { anonymize_ip: true });
}
window.track = function (name, props) {
  try {
    if (!(window.ENV && window.ENV.GA4_ID)) return;
    // PII 가드: '@'가 포함된 값(이메일 등)이 실수로 들어오면 해당 키를 통째로 제거해 전송을 막는다.
    const safeProps = {};
    for (const k in (props || {})) {
      const v = props[k];
      if (typeof v === 'string' && v.includes('@')) continue;
      safeProps[k] = v;
    }
    gtag('event', name, safeProps);
  } catch (e) {}
};
