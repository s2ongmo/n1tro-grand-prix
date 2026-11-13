"""라이브 타이밍 검색 API. 1단계 SQL 인젝션이 들어가는 곳.

게임 서버가 참가자의 검색어를 이쪽으로 넘깁니다. 검색어는 SQL 문자열에
그대로 이어 붙습니다. 이것이 이 랩의 1단계 취약점이고, 2단계와 3단계도
같은 구멍을 통해 들어갑니다.

운영 코드에 이렇게 쓰면 안 됩니다. 올바른 코드는 아래 SAFE_QUERY 처럼
파라미터 바인딩을 씁니다. 해설 화면에서 두 줄을 나란히 보여 주세요.
"""

import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import psycopg

MAX_Q = 2000
MAX_ROWS = 200

# 올바른 코드. 랩에서는 쓰지 않고 해설용으로만 둡니다.
SAFE_QUERY = (
    "SELECT pos, driver, team, best_lap FROM timing "
    "WHERE NOT hidden AND driver ILIKE %s ORDER BY pos"
)


def vulnerable_query(q):
    """취약점 본체. 검색어가 쿼리 문법으로 섞여 들어갑니다."""
    return (
        "SELECT pos, driver, team, best_lap FROM timing "
        "WHERE NOT hidden AND driver ILIKE '%" + q + "%' ORDER BY pos"
    )


def run(sql):
    """여러 문장이 들어오면 마지막으로 결과를 돌려준 문장의 것을 보여 줍니다.

    psycopg 는 파라미터가 없는 execute 에 단순 질의 프로토콜을 써서, 세미콜론으로
    이어 붙인 문장들이 한 번에 실행됩니다. 2단계가 여기에 올라탑니다.
    """
    cols, rows, sets = [], [], 0
    with psycopg.connect(autocommit=True, connect_timeout=5) as conn:
        with conn.cursor() as cur:
            # 장비 점검 출력을 담는 표. 연결마다 새로 만들어지고 연결이 끊기면 사라집니다.
            # 2단계 참가자가 표를 직접 만들지 않아도 되게 하려고 미리 둡니다. 임시 표라서
            # 다른 요청이나 다른 참가자에게 내용이 넘어가지 않습니다.
            cur.execute("CREATE TEMP TABLE maint_out (line text)")
            cur.execute(sql)
            while True:
                sets += 1
                if cur.description is not None:
                    got = cur.fetchmany(MAX_ROWS)
                    if got:
                        cols = [d.name for d in cur.description]
                        rows = got
                if not cur.nextset():
                    break
    return cols, rows, sets


class Handler(BaseHTTPRequestHandler):
    server_version = "n1tro-timing"
    sys_version = ""

    def log_message(self, fmt, *a):
        sys.stderr.write("timing %s\n" % (fmt % a))

    def _send(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/health":
            try:
                cols, rows, _ = run("SELECT 1 AS ok")
                return self._send(200, {"ok": bool(rows)})
            except Exception as e:
                return self._send(503, {"ok": False, "error": str(e)})

        if u.path != "/api/v1/timing/search":
            return self._send(404, {"error": "not_found"})

        q = (parse_qs(u.query).get("q") or [""])[0]
        if len(q) > MAX_Q:
            return self._send(400, {"error": "query_too_long", "max": MAX_Q})

        sql = vulnerable_query(q)
        try:
            cols, rows, sets = run(sql)
        except Exception as e:
            # 1단계가 성립하려면 DB 에러를 그대로 보여 줘야 합니다.
            # 참가자는 이 문장을 읽고 PostgreSQL 이라는 것과 쿼리 모양을 알아냅니다.
            return self._send(
                200,
                {
                    "ok": False,
                    "query": sql,
                    "db_error": str(e).strip(),
                    "rows": [],
                    "columns": [],
                },
            )

        return self._send(
            200,
            {
                "ok": True,
                "query": sql,
                "statements": sets,
                "columns": cols,
                "rows": [list(r) for r in rows],
            },
        )


def main():
    port = int(os.environ.get("PORT", "8000"))
    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    srv.daemon_threads = True
    sys.stderr.write("timing listening on %d\n" % port)
    srv.serve_forever()


if __name__ == "__main__":
    main()
