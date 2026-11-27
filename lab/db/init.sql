-- 라이브 타이밍 화면이 읽는 표. 1단계 SQL 인젝션의 대상입니다.
-- 칸이 네 개 고정이라는 사실은 브리핑에 적어 둡니다 (10분 예산을 지키려고
-- 컬럼 개수 맞히기 단계를 뺐습니다).

CREATE TABLE timing (
    pos      integer NOT NULL,
    driver   text    NOT NULL,
    team     text    NOT NULL,
    best_lap text    NOT NULL,
    hidden   boolean NOT NULL DEFAULT false
);

INSERT INTO timing (pos, driver, team, best_lap, hidden) VALUES
    ( 1, '마르코 벨루치',   'APEX',      '52.407', false),
    ( 2, '카이 노르드',     'VORTEX',    '53.102', false),
    ( 3, '루카스 메이어',   'HALCYON',   '53.488', false),
    ( 4, '소피아 란다',     'MERIDIAN',  '53.901', false),
    ( 5, '다니엘 오카포',   'KESTREL',   '54.016', false),
    ( 6, '유키 하세가와',   'ORBIT',     '54.233', false),
    ( 7, '참가자',          'N1TRO',     '54.120', false),
    ( 8, '엘레나 소콜로바', 'SOLSTICE',  '54.602', false),
    ( 9, '마테오 로시',     'TALON',     '54.880', false),
    (10, '아르준 메타',     'QUASAR',    '55.214', false);

-- 1단계의 보상. ' OR 1=1 -- 를 넣으면 이 줄이 보이고, 2단계로 가는 단서가 됩니다.
INSERT INTO timing (pos, driver, team, best_lap, hidden) VALUES
    (99, '[레이스 컨트롤 메모]', 'RACE CONTROL',
     'TODO: 검색 API 가 아직 postgres 슈퍼유저로 DB 에 붙습니다. PostgreSQL 장비 점검은 COPY FROM PROGRAM 기능을 씁니다. 출력은 접속마다 생기는 maint_out 표에 담고 SELECT 로 다시 읽으세요.', true),
    (98, '[레이스 컨트롤 메모]', 'RACE CONTROL',
     '장비 점검 경로는 DB 서버에서 직접 확인하세요. 운영 메모는 postgres 홈에 있습니다.', true);

-- 화면이 쓰는 정상 경로. 참가자가 이걸 깨뜨리지 않았는지 보는 대조군으로도 씁니다.
CREATE VIEW leaderboard AS
    SELECT pos, driver, team, best_lap FROM timing WHERE NOT hidden ORDER BY pos;
