-- 랜딩 "해외(가이드) 예시"용 영구 샘플 트립 (하나투어 동유럽 3국 패키지).
-- token='sample02', expires_at=2035(purge_expired_trips는 expires_at<now()만 지우므로 영구 보존).
-- functions/api/trip/[token].ts가 이 토큰을 SAMPLE_TRIP_TOKEN으로 비번 없이 공개 열람 허용.
-- is_domestic=false: 해외여행 가이드(여행사 일정표) 예시. 유명 관광지는 실제 좌표로 큐레이션해 지도 핀이 보이게 하고,
-- 이동/기내/자유식/현지식당처럼 특정 장소가 아닌 항목은 좌표를 비워 isNonGeocodable로 처리.
-- 재실행 가능(idempotent): 기존 sample02를 지우고 다시 심는다.

do $$
declare
  sid uuid;
begin
  delete from public.trips where trip_token = 'sample02';

  insert into public.trips (trip_token, title, destination, is_domestic, start_date, end_date, is_sandbox, expires_at, paid_at, payment_id)
  values ('sample02', '하나투어 동유럽 3국(오스트리아·헝가리·체코) 패키지 (예시)', '오스트리아, 헝가리, 체코', false,
          '2026-06-26', '2026-07-04', false, '2035-01-01T00:00:00Z', now(), 'sample')
  returning id into sid;

  insert into public.places (trip_id, day, seq, name, kind, time, lat, lng, memo) values
    -- Day 1
    (sid, 1, 1, '인천국제공항 제2여객터미널', 'transport', '07:40', null, null, '3층 출국장 1번 출입구 오른편 하나투어 테이블 미팅'),
    (sid, 1, 2, '인천국제공항 (KE0937)',      'transport', '10:40', null, null, '대한항공 탑승, 빈으로 출발 (12시간 40분 소요, 기내식 2회)'),
    (sid, 1, 3, '빈 국제공항',                'transport', '16:20', null, null, '빈 도착 및 석식(샌드위치 도시락)'),
    (sid, 1, 4, '아르코텔 카이저바서 (Arcotel Kaiserwasser)', 'hotel', null, null, null, '4성급 호텔 체크인 및 휴식'),

    -- Day 2
    (sid, 2, 1, '쇤브룬 궁전',                     'sight',    '오전', 48.1845, 16.3122, '합스부르크 왕가 여름 별궁 (내부 입장)'),
    (sid, 2, 2, '빈 신시청',                       'sight',    '오전', null, null, '외관 및 차창 관광'),
    (sid, 2, 3, '빈 국립 오페라 극장',             'sight',    '오전', 48.2029, 16.3690, '외관 및 차창 관광'),
    (sid, 2, 4, '빈 현지 식당',                    'food',     '점심', null, null, '현지식(양식) 호이리게와 와인 한 잔'),
    (sid, 2, 5, '빈 -> 부다페스트 이동',           'transport','오후', null, null, '버스로 이동 (약 3시간 30분 소요)'),
    (sid, 2, 6, '부다페스트 어부의 요새 (야경)',   'activity', '저녁', 47.5020, 19.0347, '부다페스트 야간 투어 (방문 후보지 중 1곳 진행)'),
    (sid, 2, 7, '부다페스트 국회의사당 앞 바챠니 광장 (야경)', 'activity', '저녁', 47.5072, 19.0455, '부다페스트 야간 투어 (방문 후보지 중 1곳 진행)'),
    (sid, 2, 8, '부다페스트 세체니 다리 (야경)',   'activity', '저녁', 47.4986, 19.0439, '부다페스트 야간 투어 (방문 후보지 중 1곳 진행)'),
    (sid, 2, 9, '부다페스트 현지 식당',            'food',     '저녁', null, null, '현지식(중식)'),
    (sid, 2, 10, '머큐어 부다페스트 캐슬 힐 (Mercure Budapest Castle Hill)', 'hotel', null, null, null, '4성급 호텔 체크인'),

    -- Day 3
    (sid, 3, 1, '부다페스트 어부의 요새',          'sight',    '오전', 47.5020, 19.0347, '내부 입장 관람'),
    (sid, 3, 2, '성 이스트반 성당',                'sight',    '오전', 47.5008, 19.0537, '내부 입장 관람 (미사 시 외관 대체)'),
    (sid, 3, 3, '마차시 사원',                     'sight',    '오전', 47.5020, 19.0339, '외부 관광'),
    (sid, 3, 4, '부다 왕궁',                       'sight',    '오전', 47.4960, 19.0397, '외부 관광'),
    (sid, 3, 5, '영웅광장',                        'sight',    '오전', 47.5147, 19.0779, '외부 관광'),
    (sid, 3, 6, '부다페스트 현지 식당',            'food',     '점심', null, null, '현지식(양식) 굴라쉬 스프 포함'),
    (sid, 3, 7, '부다페스트 -> 브르노 이동',       'transport','오후', null, null, '버스로 이동 (약 4시간 30분 소요)'),
    (sid, 3, 8, '브르노 호텔 식당',                'food',     '저녁', null, null, '호텔식'),
    (sid, 3, 9, '코트야드 바이 메리어트 브르노 (Courtyard by Marriott Brno)', 'hotel', null, null, null, '4성급 호텔 체크인'),

    -- Day 4
    (sid, 4, 1, '브르노 -> 프라하 이동',           'transport','오전', null, null, '버스로 이동 (약 3시간 소요)'),
    (sid, 4, 2, '콜코브나 첼리체 (Kolkovna Celnice)', 'food',  '점심', null, null, '필스너 우르켈 직영점 특식 (스비치코바와 맥주 한 잔)'),
    (sid, 4, 3, '프라하 성',                       'sight',    '오후', 50.0910, 14.4016, '프라하 야경의 상징'),
    (sid, 4, 4, '성 비투스 성당',                  'sight',    '오후', 50.0909, 14.4006, '내부 입장 관람 (미사 시 외관 대체)'),
    (sid, 4, 5, '황금소로',                        'sight',    '오후', 50.0917, 14.4045, '내부 입장 관람'),
    (sid, 4, 6, '카를교',                          'sight',    '오후', 50.0865, 14.4114, '외부 관광 및 휴식'),
    (sid, 4, 7, '프라하 트램',                     'transport','오후', null, null, '시민들의 발, 트램 탑승 이동'),
    (sid, 4, 8, '프라하 현지 식당',                'food',     '저녁', null, null, '현지식(한식)'),
    (sid, 4, 9, '프라하 성 (야경)',                'activity', '저녁', 50.0910, 14.4016, '프라하 야간 투어 (자유 관광)'),
    (sid, 4, 10, '구시가지 (야경)',                'activity', '저녁', 50.0875, 14.4210, '프라하 야간 투어 (자유 관광)'),
    (sid, 4, 11, '엠버서더 즐라타 후사 (Ambassador Zlatá husa)', 'hotel', null, null, null, '5성급 시내 호텔 체크인 후 자유 시간'),

    -- Day 5
    (sid, 5, 1, '구시가지 광장',                   'sight',    '오전', 50.0875, 14.4210, '버스킹 감상 등 자유시간 추천 일정'),
    (sid, 5, 2, '천문시계',                        'sight',    '오전', 50.0870, 14.4208, '구시청사 명물 관람'),
    (sid, 5, 3, '하벨 시장',                       'sight',    '오전', 50.0855, 14.4230, '소소한 기념품 구경 (재래시장)'),
    (sid, 5, 4, '프라하 시내',                     'food',     '점심', null, null, '불포함 (자유식)'),
    (sid, 5, 5, '프라하 -> 체스키 크룸로프 이동',  'transport','오후', null, null, '버스로 이동 (약 2시간 30분 소요)'),
    (sid, 5, 6, '체스키 크룸로프 성',              'sight',    '오후', 48.8127, 14.3153, '유네스코 세계유산, 외관 관광'),
    (sid, 5, 7, '라트란 거리',                     'sight',    '오후', 48.8110, 14.3170, '중세 모습을 간직한 거리, 외관 관광'),
    (sid, 5, 8, '체스키 크룸로프 현지 식당',       'food',     '저녁', null, null, '전통 돼지 정강이 요리 ''꼴레뇨'' 특식'),
    (sid, 5, 9, '체스키 크룸로프 -> 체스키 부데요비치 이동', 'transport', '저녁', null, null, '버스로 이동 (약 30분 소요)'),
    (sid, 5, 10, '클라리온 콩그레스 호텔 세스케 부데오비차', 'hotel', null, null, null, '4성급 호텔 체크인'),

    -- Day 6
    (sid, 6, 1, '체스키 부데요비치 -> 할슈타트 이동', 'transport', '오전', null, null, '버스로 이동 (약 3시간 30분 소요)'),
    (sid, 6, 2, '할슈타트 마을',                   'sight',    '오후', 47.5622, 13.6493, '알프스 호수 마을 외부 관광'),
    (sid, 6, 3, '할슈타트 현지 식당',              'food',     '점심', null, null, '현지식(양식)'),
    (sid, 6, 4, '할슈타트 -> 잘츠부르크 이동',     'transport','오후', null, null, '버스로 이동 (약 1시간 30분 소요)'),
    (sid, 6, 5, '미라벨 궁전 앞 정원',             'sight',    '오후', 47.8060, 13.0410, '사운드 오브 뮤직 명소 외부 관광'),
    (sid, 6, 6, '게트라이드 가세',                 'sight',    '오후', 47.8000, 13.0430, '잘츠부르크 구시가지 쇼핑 거리 산책'),
    (sid, 6, 7, '잘츠부르크 대성당',               'sight',    '오후', 47.7979, 13.0472, '잘츠부르크의 상징 외부 관광'),
    (sid, 6, 8, '호엔잘츠부르크 성',               'sight',    '오후', 47.7947, 13.0477, '푸니쿨라 탑승 및 내부 관광'),
    (sid, 6, 9, '잘츠부르크 시내',                 'food',     '저녁', null, null, '불포함 (자유식) / 토마젤리 또는 자허 카페 추천'),
    (sid, 6, 10, '호텔 후베르투스호프 (Hotel Hubertushof)', 'hotel', null, null, null, '4성급 호텔 체크인 (또는 인근 지역 동급)'),

    -- Day 7
    (sid, 7, 1, '잘츠부르크 -> 잘츠카머구트 이동', 'transport','오전', null, null, '버스로 이동 (약 1시간 소요)'),
    (sid, 7, 2, '쯔뵐프호른 케이블카',             'activity', '오전', 47.7360, 13.4490, '알프스 바람을 맞는 케이블카 탑승'),
    (sid, 7, 3, '잘츠카머구트 유람선',             'activity', '오전', 47.7400, 13.4400, '볼프강 호수 유람선 탑승'),
    (sid, 7, 4, '잘츠카머구트 현지 식당',          'food',     '점심', null, null, '현지식(양식) 슈니첼'),
    (sid, 7, 5, '잘츠카머구트 -> 빈 이동',         'transport','오후', null, null, '버스로 이동 (약 3시간 50분 소요)'),
    (sid, 7, 6, '립스 오브 비엔나 (Ribs of Vienna)', 'food',   '저녁', null, null, '비엔나 명물 립 요리 특식'),
    (sid, 7, 7, '비엔나 음악회 공연장',            'activity', '저녁', null, null, '[하나팩 2.0] 클래식 음악회 감상 (약 1시간~1시간 20분)'),
    (sid, 7, 8, '아르코텔 도나우젠트룸 (ARCOTEL Donauzentrum)', 'hotel', null, null, null, '4성급 호텔 체크인'),

    -- Day 8
    (sid, 8, 1, '벨베데레 궁전 상궁',              'sight',    '오전', 48.1915, 16.3809, '클림트 ''키스'' 소장 (내부 입장)'),
    (sid, 8, 2, '성 슈테판 성당',                  'sight',    '오전', 48.2085, 16.3731, '모차르트 결혼식/장례식 진행 장소 (자유 탐방)'),
    (sid, 8, 3, '케른트너 거리',                   'sight',    '오전', 48.2050, 16.3714, '비엔나의 중심 쇼핑 거리 및 전통 카페 체험'),
    (sid, 8, 4, '빈 시내',                         'food',     '점심', null, null, '불포함 (자유식) / 피그뮐러 등 추천'),
    (sid, 8, 5, '빈 국제공항 (KE0938)',            'transport','18:30', null, null, '빈 출발, 인천으로 비행 (11시간 소요, 기내식)'),
    (sid, 8, 6, '기내 숙박',                       'hotel',    null, null, null, '기내 숙박'),

    -- Day 9
    (sid, 9, 1, '인천국제공항',                    'transport','12:30', null, null, '인천국제공항 도착 및 해산');

  insert into public.budget (trip_id, item, amount, memo) values
    (sid, '패키지 기본 비용',            0, ''),
    (sid, '5일차 중식 (자유식)',          0, '개인 부담'),
    (sid, '6일차 석식 (자유식)',          0, '개인 부담'),
    (sid, '8일차 중식 (자유식)',          0, '개인 부담'),
    (sid, '기타 개인 경비 및 매너팁',     0, '가이드/기사 경비 포함 여부 확인 필요');

  insert into public.checklist (trip_id, text, done) values
    (sid, '여권 (만료일이 출발일 기준 6개월 이상 남아있어야 합니다)', false),
    (sid, '편안하고 단정한 복장 (7일차 비엔나 음악회 관람 시 반바지/민소매 제한 권장)', false),
    (sid, '환전 (유로화 및 체코, 헝가리 현지 화폐 혹은 해외 결제 가능 카드)', false),
    (sid, '개인 세면도구 및 상비약', false);

  -- 추억 모드 예시: 종료된 여행이라 '추억' 탭에 장소별 한줄 소감이 표시된다. 체험적 장소 위주로 예시 작성.
  update public.places set review = '노란 궁전이 정말 웅장했어요. 정원 산책도 좋고 사진 명소!' where trip_id = sid and day = 2 and seq = 1;
  update public.places set review = '야경이 최고였어요… 강 건너 국회의사당 불빛에 감탄. 부다페스트 온 이유!' where trip_id = sid and day = 2 and seq = 6;
  update public.places set review = '내부 천장이 화려해서 한참 올려다봤어요.' where trip_id = sid and day = 3 and seq = 2;
  update public.places set review = '굴라쉬 스프 따뜻하고 든든. 빵이랑 먹으니 딱이었어요.' where trip_id = sid and day = 3 and seq = 6;
  update public.places set review = '필스너 생맥주 신선하고 스비치코바 소스 최고. 특식 강추!' where trip_id = sid and day = 4 and seq = 2;
  update public.places set review = '언덕에서 내려다본 프라하 시내가 동화 같았어요.' where trip_id = sid and day = 4 and seq = 3;
  update public.places set review = '다리 위 버스킹 들으며 걷는 낭만 그 자체.' where trip_id = sid and day = 4 and seq = 6;
  update public.places set review = '성에서 본 붉은 지붕 마을이 그림엽서 같았어요.' where trip_id = sid and day = 5 and seq = 6;
  update public.places set review = '돼지 정강이 요리 겉바속촉! 양 많아 둘이 하나로도 충분.' where trip_id = sid and day = 5 and seq = 8;
  update public.places set review = '호수와 알프스 반영이 비현실적으로 예뻤어요. 아침 일찍 가길 잘했다.' where trip_id = sid and day = 6 and seq = 2;
  update public.places set review = '푸니쿨라 타고 오르니 잘츠부르크 전경이 한눈에.' where trip_id = sid and day = 6 and seq = 8;
  update public.places set review = '볼프강 호수 바람 맞으며 유람선, 힐링됐어요.' where trip_id = sid and day = 7 and seq = 3;
  update public.places set review = '립이 부드럽고 양념 진해 맥주랑 최고 조합.' where trip_id = sid and day = 7 and seq = 6;
  update public.places set review = '클림트 ''키스'' 실물 앞에서 한참 서 있었어요. 금빛이 압도적.' where trip_id = sid and day = 8 and seq = 1;

  -- 전체 후기 (추억 모드 하단). 읽기전용에선 편집란은 숨지만 데이터로 보존.
  update public.trips set meta = jsonb_build_object('review',
    '8박 9일 알찬 동유럽 3국! 이동은 많았지만 도시마다 색이 달라 지루할 틈이 없었어요. 부다페스트 야경과 할슈타트가 특히 기억에 남아요. 다음엔 프라하만 며칠 더 있고 싶네요.')
  where id = sid;
end $$;
