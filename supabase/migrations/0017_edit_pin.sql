-- "함께 편집" 토글(meta.collab) 폐지 → "편집 PIN" 모델로 단순화.
-- 공유 비밀번호로 누구나 열람, 편집 PIN을 아는 사람만 편집 모드(role 'o' 세션)로 전환.
-- 해시·검증은 기존 hash_family_pw / verify_family_pw RPC를 재사용(bcrypt).
alter table public.trips add column if not exists edit_pin_hash text;
