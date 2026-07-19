-- 랜딩 "완성 예시 구경하기"용 영구 샘플 트립.
-- token='sample01', expires_at=2035(purge_expired_trips는 expires_at<now()만 지우므로 영구 보존).
-- functions/api/trip/[token].ts가 이 토큰을 SAMPLE_TRIP_TOKEN으로 비번 없이 공개 열람 허용.
-- 좌표는 카카오 없이도 보이도록 실제 고성 지역 좌표로 큐레이션(근사값).
-- 재실행 가능(idempotent): 기존 sample01을 지우고 다시 심는다.

do $$
declare
  sid uuid;
begin
  delete from public.trips where trip_token = 'sample01';

  insert into public.trips (trip_token, title, destination, is_domestic, start_date, end_date, is_sandbox, expires_at, paid_at, payment_id)
  values ('sample01', '고성 아야진 스노클링 커플 여행 (예시)', '강원 고성', true,
          '2026-07-25', '2026-07-27', false, '2035-01-01T00:00:00Z', now(), 'sample')
  returning id into sid;

  -- 좌표는 OSM 검증값(고성 bbox 한정). 이전 시드는 경도가 ~0.01 동쪽으로 밀려 바다에 찍혔음 — 교정.
  insert into public.places (trip_id, day, seq, name, kind, time, lat, lng, memo) values
    (sid, 1, 1, '아야진해수욕장',       'sight',    '09:00', 38.2768, 128.5533, '도착 · 바다 산책'),
    (sid, 1, 2, '아야진항 물회',         'food',     '12:00', 38.2778, 128.5540, '점심 · 물회 맛집'),
    (sid, 1, 3, '아야진 스노클링 포인트','activity', '14:00', 38.2762, 128.5538, '스노클링'),
    (sid, 1, 4, '청간정',               'sight',    '17:00', 38.2644, 128.5584, '일몰 명소'),
    (sid, 1, 5, '아야진 오션뷰 펜션',    'hotel',    '19:00', 38.2760, 128.5525, '체크인'),

    (sid, 2, 1, '아야진 오션뷰 펜션',    'hotel',    '09:00', 38.2760, 128.5525, '숙소 출발'),
    (sid, 2, 2, '천진해수욕장',         'activity', '10:00', 38.2596, 128.5601, '스노클링'),
    (sid, 2, 3, '고성 왕곡마을',        'sight',    '12:30', 38.2803, 128.4967, '전통 한옥마을'),
    (sid, 2, 4, '송지호해수욕장',       'sight',    '15:00', 38.3397, 128.5183, '해변 산책'),
    (sid, 2, 5, '송지호 회센터',        'food',     '18:00', 38.3388, 128.5175, '저녁 · 자연산 회'),
    (sid, 2, 6, '아야진 오션뷰 펜션',    'hotel',    '20:00', 38.2760, 128.5525, '복귀'),

    (sid, 3, 1, '아야진 오션뷰 펜션',    'hotel',    '09:30', 38.2760, 128.5525, '체크아웃'),
    (sid, 3, 2, '능파대',               'sight',    '10:30', 38.3025, 128.5435, '기암괴석'),
    (sid, 3, 3, '공현진해수욕장',       'activity', '12:00', 38.3586, 128.5086, '스노클링'),
    (sid, 3, 4, '백도해수욕장',         'sight',    '14:00', 38.2994, 128.5464, '에메랄드빛 바다'),
    (sid, 3, 5, '아야진 오션뷰 카페',    'food',     '16:00', 38.2772, 128.5528, '오션뷰 카페 · 귀가 전');

  insert into public.budget (trip_id, item, amount, memo) values
    (sid, '숙소 (2박)', 150000, '아야진 오션뷰 펜션'),
    (sid, '식비',       120000, '물회·회·카페'),
    (sid, '교통·주유',   80000, '왕복'),
    (sid, '액티비티',    50000, '스노클링 장비');

  insert into public.checklist (trip_id, text, done) values
    (sid, '스노클링 장비 (마스크·핀)', false),
    (sid, '수영복 · 래시가드',        false),
    (sid, '자외선차단제 · 방수팩',    false),
    (sid, '방수 카메라',              true);
end $$;
