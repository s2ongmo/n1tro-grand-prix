#!/usr/bin/env python3
"""한 판마다 부스 랩을 초기화합니다.

준비 완료를 누를 때 게임 서버가 이걸 호출합니다. 그 판 전용 난수로 flag 와 토큰과
DB 비밀번호를 새로 만들고 컨테이너 셋을 통째로 다시 만듭니다. 그래서 앞사람이
남긴 흔적도, 앞사람이 알려 준 flag 도 통하지 않습니다.

  py -I reset.py                  한 판 초기화 (stdout 에 JSON)
  py -I reset.py --build          이미지까지 다시 빌드하고 초기화
  py -I reset.py --down           랩 내리기 (행사 끝나고)
  py -I reset.py --status         지금 상태만 보기

--renew-anon-volumes 가 핵심입니다. postgres 이미지가 익명 볼륨을 만들기 때문에
그게 없으면 DB 가 재사용돼서 init.sql 이 다시 돌지 않고, 초기화가 되지 않습니다.
"""

import argparse
import json
import secrets
import string
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
COMPOSE = HERE / "compose.yaml"
ENV_FILE = HERE / ".env"
ALPHABET = string.ascii_lowercase + string.digits

# 고정 flag (leetspeak). 참가자가 외워 가도 되게 두었습니다.
# 대신 설계 서버 토큰과 DB 비밀번호는 매 판 새로 돌립니다. 그래야 앞사람이 알려 준
# 토큰으로 3단계와 4단계를 건너뛰는 일이 없고, 체인을 직접 걸어야 flag 에 닿습니다.
# 게임 점수는 flag 문자열 하나가 아니라 4단계 진행 상태로 매기세요.
FLAG = "TEAM_N1TRO{do_y0u_kn0w_sql_injecti0n}"

# 윈도우 콘솔 기본 코덱이 cp949 라서 한글 JSON 이 깨집니다.
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass


def rnd(n):
    return "".join(secrets.choice(ALPHABET) for _ in range(n))


def compose(*args, timeout=600):
    cmd = ["docker", "compose", "-f", str(COMPOSE), *args]
    # docker 는 UTF-8 로 쓰는데 윈도우 콘솔 기본 코덱은 cp949 라서
    # encoding 을 지정하지 않으면 리더 스레드가 UnicodeDecodeError 로 죽습니다.
    return subprocess.run(
        cmd, capture_output=True, text=True,
        encoding="utf-8", errors="replace", timeout=timeout,
    )


def tail(s, n=1200):
    s = (s or "").strip()
    return s[-n:]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--build", action="store_true", help="이미지를 다시 빌드합니다")
    ap.add_argument("--down", action="store_true", help="랩을 내립니다")
    ap.add_argument("--status", action="store_true", help="상태만 봅니다")
    ap.add_argument("--wait-timeout", type=int, default=180)
    a = ap.parse_args()

    if a.status:
        r = compose("ps", "--format", "json", timeout=60)
        print(json.dumps({"ok": r.returncode == 0, "ps": tail(r.stdout, 4000),
                          "stderr": tail(r.stderr)}, ensure_ascii=False))
        return 0 if r.returncode == 0 else 1

    if a.down:
        r = compose("down", "-v", "--remove-orphans", timeout=180)
        if ENV_FILE.exists():
            ENV_FILE.unlink()
        print(json.dumps({"ok": r.returncode == 0, "action": "down",
                          "stderr": tail(r.stderr)}, ensure_ascii=False))
        return 0 if r.returncode == 0 else 1

    flag = FLAG
    token = "dsn_" + rnd(28)
    dbpw = rnd(32)

    ENV_FILE.write_text(
        "# reset.py 가 매 판 새로 씁니다. 손으로 고치지 마세요.\n"
        "# 이 파일은 부스 노트북에만 있고 컨테이너 안에서는 보이지 않습니다.\n"
        "FLAG=%s\n"
        "DESIGN_TOKEN=%s\n"
        "DB_PASSWORD=%s\n" % (flag, token, dbpw),
        encoding="utf-8",
        newline="\n",
    )

    if a.build:
        rb = compose("build", timeout=1800)
        if rb.returncode != 0:
            print(json.dumps({"ok": False, "stage": "build",
                              "stderr": tail(rb.stderr, 4000)}, ensure_ascii=False))
            return 1

    up = compose(
        "up", "-d",
        "--force-recreate",
        "--renew-anon-volumes",
        "--wait",
        "--wait-timeout", str(a.wait_timeout),
        timeout=a.wait_timeout + 120,
    )
    if up.returncode != 0:
        print(json.dumps({"ok": False, "stage": "up",
                          "stderr": tail(up.stderr, 4000)}, ensure_ascii=False))
        return 1

    print(json.dumps(
        {
            "ok": True,
            "flag": flag,
            "design_token": token,
            "search_api": "http://127.0.0.1:8099/api/v1/timing/search?q=",
            "note": "flag 는 고정입니다. 매 판 바뀌는 것은 설계 서버 토큰과 DB 비밀번호입니다. "
                    "점수는 flag 문자열이 아니라 4단계 진행 상태로 매기세요.",
        },
        ensure_ascii=False))
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except subprocess.TimeoutExpired as e:
        print(json.dumps({"ok": False, "stage": "timeout", "cmd": str(e.cmd)},
                         ensure_ascii=False))
        sys.exit(1)
