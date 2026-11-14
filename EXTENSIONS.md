# N1TRO 추가 기능 실행 안내

Python 3.11 이상, Docker 랩이 준비된 Ubuntu/WSL에서 사용합니다. 기존 원본 대신 이 폴더 전체를 사용하세요.

## 최초 실행

```bash
cd n1tro-grand-prix-enhanced/lab
python3 -I reset.py --build && python3 -I verify.py
cd ..
python3 ranking_server.py
```

다른 터미널에서 같은 프로젝트 폴더로 이동한 뒤:

```bash
LAB_RESET=0 python3 server.py
```

- 게임: http://localhost:8079/
- 완주 랭킹: http://localhost:8079/ranking — 기본 비밀번호 `slxmfh1!`. 별도 서버의 8080 포트도 유지됩니다.
- 종료: 각 서버 터미널에서 Ctrl+C. 랩 종료는 `python3 -I lab/reset.py --down`.

설계 서버에 완주 확인값이 추가되어 기존 이미지를 반드시 `--build`로 다시 만듭니다. 풀이 명령은 기존과 같습니다. 실제 설계도 JSON을 게임 검색/콘솔을 통해 받아야 랭킹에 기록됩니다. 호스트 터미널에서 직접 curl 또는 verify.py로 얻은 플래그는 참가자 기록이 아닙니다.

## 시간과 순위 기준

시작 화면에서 이름을 제출하여 서버 세션이 만들어진 순간부터, 설계도 응답을 게임 서버가 받은 순간까지 서버의 단조 시계로 측정합니다. 브리핑, 출발 대기, 메뉴 시간도 포함합니다. 타이머 값은 브라우저가 제출하지 않습니다. 최초 성공만 기록하며 같은 이름은 최고 기록과 완주 횟수를 표시합니다. 동명이인은 합산되므로 참가자별 고유 이름을 사용하세요. 실패·시간초과는 완주 랭킹에 올라가지 않습니다.

기록은 `data/ranking.sqlite`, 미전송 기록은 `data/ranking-outbox.sqlite`에 남습니다. 랭킹 서버가 잠시 중단되면 게임 서버가 3초마다 재전송합니다. 게임 서버 재시작 후에도 대기 기록을 복구합니다. `data/ranking.key`는 두 서버 사이의 기록 전송 인증키이며 브라우저에 전달하지 않습니다. `data/`는 배포하거나 참가자에게 제공하지 마세요.

완주 확인값은 현재 랩 토큰으로 서명한 설계도 응답입니다. 단순 FLAG 문자열 출력은 랭킹에 기록되지 않습니다. 다만 의도된 root 권한과 토큰을 획득한 참가자는 확인값을 계산할 수 있으므로, 이는 독립적인 부정행위 방지 시스템은 아닙니다. 기존 게임의 체인 점수 판정은 별개로 유지됩니다.

## 운영

랩은 하나를 공유하므로 기본 운영은 한 번에 한 참가자입니다. `LAB_RESET=0`은 경기 도중 다른 세션이 컨테이너를 재생성하지 않게 합니다. 참가자 교체 시 게임을 시작하기 전에 `python3 -I lab/reset.py`로 초기화하세요. 다수 동시 참가에는 별도의 참가자별 랩이 필요합니다.

다른 PC에서 랭킹을 보려면 `RANKING_HOST=0.0.0.0 python3 ranking_server.py`로 실행하고 운영 PC의 IP와 8080 포트로 접속합니다. 기본값은 로컬 접속입니다. 별도 장비에 랭킹 서버를 둘 경우 두 프로세스에 동일한 `RANKING_KEY`를 설정하고 게임 서버에 `RANKING_URL`을 설정합니다. 공개 인터넷 운영 시 HTTPS를 별도로 구성하세요. `RANKING_PASSWORD` 환경변수로 비밀번호를 바꿀 수 있습니다.

## 검증

```bash
python3 test_extensions.py
python3 tests.py
python3 -I lab/verify.py
```

마지막 명령은 Docker 랩이 실행 중이어야 합니다.

준비된 랩에서 두 서버를 한 번에 실행하려면 프로젝트 폴더에서 `python3 run_event.py`를 실행하세요. Ctrl+C로 두 서버를 종료합니다.

ERS 배터리가 바닥난 상태에서 부스트 키를 계속 누를 때 발생하던 출력·효과의 반복 전환을 수정했습니다. 키를 놓았다가 다시 누르면 충전된 ERS를 사용할 수 있습니다. 검증: `node ers_depletion.test.js`.


