// chat_logs 저장 전 PII 마스킹. 완벽할 수 없으므로 보수적으로 — 대표 패턴만.
// (chat_logs는 trip 만료 시 cascade 삭제되므로 보존 기간도 짧다)
export function maskPii(text: string): string {
  return String(text)
    // 이메일
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[이메일]')
    // 주민등록번호 (6-7 형식)
    .replace(/\b\d{6}[-\s]?[1-4]\d{6}\b/g, '[주민번호]')
    // 휴대폰 (010-xxxx-xxxx 변형 포함)
    .replace(/\b01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}\b/g, '[전화번호]')
    // 일반 전화 (02-xxx-xxxx, 0xx-xxx(x)-xxxx)
    .replace(/\b0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}\b/g, '[전화번호]')
    // 카드번호 (4-4-4-4)
    .replace(/\b\d{4}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}\b/g, '[카드번호]');
}
