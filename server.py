"""N1TRO GP 해킹 레이스 서버. 표준 라이브러리만 쓴다.

  python server.py          게임 서버 (기본 http://127.0.0.1:8079)
  python server.py --reset  타이밍 타워 기록 지우기

/api/v1/*      참가자가 해킹하는 '게임 서버 API'. 일부러 취약하고, 세션마다 따로 돈다.
/api/session/* 부스 운영용 (출발, 상태, 힌트, 종료). 여기와 타워는 단단하게 만든다.
"""
import json
import os
import secrets
import socket
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
from http.cookies import CookieError, SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import game
from game import ApiError, Session, clean_driver

ROOT = Path(__file__).resolve().parent
PUBLIC = (ROOT / "public").resolve()
TOWER_PATH = Path(os.environ.get("TOWER_PATH", str(ROOT / "data" / "tower.json")))
CAP_S = float(os.environ.get("RACE_CAP_SECONDS", "600"))  # 한 판 최대 10분 (해킹 예산 7분 30초 + 주행)
MAX_BODY = 16 * 1024
MAX_SESSIONS = 200
BRIEF_KEEP_S = 1200  # 브리핑만 보고 떠난 세션을 메모리에 두는 시간
DONE_KEEP_S = 600  # 끝난 세션을 메모리에 두는 시간
COOKIE = "n1gp"

TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}
HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "SAMEORIGIN",  # /booth 가 게임을 iframe 으로 띄운다
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": ("default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; "
                                "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"),
}


BOARDS = {
    # 부문: (기록에 들어갈 조건, 드라이버별 최고 기록을 고르는 정렬 키)
    "circuit": (lambda r: r.get("clean_ms"), lambda r: (r["clean_ms"], r["time_ms"])),
    "hack": (lambda r: r.get("found"), lambda r: (-r["hack_points"], r.get("hack_time_ms") or 0)),
    "trap": (lambda r: r.get("trap_kmh"), lambda r: (-r["trap_kmh"], r["time_ms"])),
}


class Tower:
    """타이밍 타워. 세션 기록을 모아 두고, 부문마다 드라이버별 최고 기록으로 순위를 매긴다."""

    def __init__(self, path):
        self.path = path
        self.lock = threading.Lock()
        self.records = self._load()

    def _load(self):
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return []
        if not isinstance(data, list):
            return []
        need = ("driver", "points", "time_ms", "found", "hack_points", "trap_kmh")
        return [r for r in data if isinstance(r, dict) and all(k in r for k in need)]

    def _save(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        tmp = self.path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.records, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(self.path)

    def _board(self, name):
        keep, key = BOARDS[name]
        best = {}
        for r in self.records:
            if not keep(r):
                continue
            mine = best.get(r["driver"])
            if mine is None or key(r) < key(mine):
                best[r["driver"]] = r
        return sorted(best.values(), key=key)

    def add(self, rec):
        """기록을 넣고, 부문마다 이 드라이버가 몇 위인지 돌려준다 (그 부문에 해당하지 않으면 None)."""
        with self.lock:
            self.records.append(rec)
            self._save()
            out = {}
            for name, (keep, key) in BOARDS.items():
                if not keep(rec):
                    out[name] = None
                    continue
                board = self._board(name)
                me = next(r for r in board if r["driver"] == rec["driver"])
                out[name] = {"pos": board.index(me) + 1, "best": me is rec}
            return out

    def payload(self, n=10):
        with self.lock:
            boards = {name: [dict(r) for r in self._board(name)[:n]] for name in BOARDS}
            drivers = len({r["driver"] for r in self.records})
        return {"boards": boards, "count": drivers, "now": time.strftime("%H:%M:%S"),
                "vulns": [{"id": v["id"], "area": v["area"], "severity": v["severity"], "points": v["points"]}
                          for v in game.VULNS]}

    def reset(self):
        with self.lock:
            self.records = []
            try:
                self.path.unlink()
            except FileNotFoundError:
                pass


TOWER = Tower(TOWER_PATH)
SESSIONS = {}
LOCK = threading.Lock()


def settle(s, now):
    """세션이 끝났으면 타워에 딱 한 번 기록한다. s.lock 을 잡은 상태에서 부른다."""
    if not s.done or getattr(s, "recorded", False):
        return
    s.recorded = True
    s.done_at = now
    r = s.result
    ranks = None
    if r["found"] or r["laps"] > 0:
        rec = {"driver": s.driver, "points": r["points"], "found": r["found"], "race_pos": r["race_pos"],
               "finished": r["finished"], "best_ms": r["best_ms"], "clean_ms": r["clean_ms"], "trap_kmh": r["trap_kmh"],
               "hack_points": r["hack_points"], "hack_time_ms": r["hack_time_ms"], "time_ms": r["time_ms"],
               "at": time.strftime("%H:%M")}
        ranks = TOWER.add(rec)
    r["ranks"] = ranks


def purge(now):
    """LOCK 을 잡은 상태에서 부른다. 제한 시간이 지난 세션은 기록하고, 오래된 세션은 지운다."""
    for sid, s in list(SESSIONS.items()):
        with s.lock:
            if s.go_at is None:
                if now - s.created > BRIEF_KEEP_S:
                    del SESSIONS[sid]
                continue
            s.check_cap(now)
            settle(s, now)
            if s.done and now - s.done_at > DONE_KEEP_S:
                s.close()
                del SESSIONS[sid]


def new_session(driver):
    name = clean_driver(driver)
    if name is None:
        raise ApiError(400, "bad_driver", "드라이버 이름은 1~14자로 적어 주세요.")
    s = Session(name, CAP_S)
    with LOCK:
        purge(time.monotonic())
        if len(SESSIONS) >= MAX_SESSIONS:
            raise ApiError(503, "busy", "동시에 달리는 차가 너무 많아요. 잠시 뒤에 다시 출발하세요.")
        SESSIONS[s.sid] = s
    return s


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 64
    # 윈도에서는 SO_REUSEADDR 가 켜져 있으면 이미 쓰는 포트에 서버가 하나 더 조용히 뜬다 (실측).
    # 그러면 두 서버가 요청을 나눠 받아 세션이 끊기므로, 윈도에서는 포트를 독점한다.
    allow_reuse_address = sys.platform != "win32"

    def server_bind(self):
        if sys.platform == "win32" and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


class Handler(BaseHTTPRequestHandler):
    server_version = "N1TRO-GP"
    sys_version = ""

    def log_message(self, *args):
        pass

    # 응답 ---------------------------------------------------------------------

    def send_body(self, status, data, ctype, extra=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        for k, v in HEADERS.items():
            self.send_header(k, v)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def json(self, status, obj, extra=None):
        self.send_body(status, json.dumps(obj, ensure_ascii=False).encode("utf-8"),
                       "application/json; charset=utf-8", extra)

    # 요청 ---------------------------------------------------------------------

    def body_json(self, required):
        """JSON 본문을 읽는다. 본문이 없으면 None. 형식이 틀리면 ValueError."""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ValueError("Content-Length 가 이상합니다.") from None
        if length <= 0:
            if required:
                raise ValueError("JSON 본문이 필요합니다.")
            return None
        if length > MAX_BODY:
            if length <= 256 * 1024:
                self.rfile.read(length)  # 거절하더라도 본문을 비워야 응답이 끊기지 않는다
            raise ValueError(f"본문이 너무 큽니다 (최대 {MAX_BODY} 바이트).")
        raw = self.rfile.read(length)
        # JSON 만 받는다. 다른 사이트의 폼 전송(CSRF)은 이 형식을 만들 수 없다.
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            raise ValueError("Content-Type: application/json 만 받습니다.")
        try:
            return json.loads(raw)
        except ValueError:
            raise ValueError("JSON 을 해석할 수 없습니다.") from None

    def session(self):
        raw = self.headers.get("Cookie") or ""
        jar = SimpleCookie()
        try:
            jar.load(raw)
        except CookieError:
            return None
        morsel = jar.get(COOKIE)
        if morsel is None:
            return None
        sid, _, secret = morsel.value.partition(".")
        with LOCK:
            s = SESSIONS.get(sid)
        if s is None or not secrets.compare_digest(s.secret.encode(), secret.encode()):
            return None
        return s

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        url = urlparse(self.path)
        path = unquote(url.path)
        if path == "/ranking" or path.startswith("/ranking/"):
            return self.ranking_proxy("GET")
        if path.startswith("/api/v1/"):
            return self.v1("GET")
        if path == "/api/tower":
            return self.json(200, TOWER.payload())
        if path == "/api/session/state":
            s = self.session()
            if s is None:
                return self.json(401, {"error": "no_session", "detail": "게임 세션이 없습니다."})
            try:
                since = int(parse_qs(url.query).get("since", ["0"])[0])
            except ValueError:
                since = 0
            now = time.monotonic()
            with s.lock:
                out = s.state(since, now)
                settle(s, now)
                if s.done:
                    out["result"] = s.result
            return self.json(200, out)
        if path.startswith("/api/"):
            return self.json(404, {"error": "not_found"})
        self.static(path)

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        if path.startswith("/ranking/"):
            return self.ranking_proxy("POST")
        if path.startswith("/api/v1/"):
            return self.v1("POST")
        if not path.startswith("/api/session/"):
            return self.json(404, {"error": "not_found"})
        try:
            body = self.body_json(required=path == "/api/session/start")
        except ValueError as e:
            return self.json(400, {"error": "bad_request", "detail": str(e)})
        if body is not None and not isinstance(body, dict):
            return self.json(400, {"error": "bad_request", "detail": "JSON 객체를 보내 주세요."})
        body = body or {}
        try:
            if path == "/api/session/start":
                s = new_session(body.get("driver"))
                cookie = f"{COOKIE}={s.sid}.{s.secret}; Path=/; HttpOnly; SameSite=Strict"
                return self.json(200, {"driver": s.driver, "briefing": s.briefing()}, {"Set-Cookie": cookie})
            s = self.session()
            if s is None:
                return self.json(401, {"error": "no_session", "detail": "게임 세션이 없습니다. 처음 화면에서 출발해 주세요."})
            now = time.monotonic()
            with s.lock:
                if path == "/api/session/ready":
                    out = s.ready(now)
                elif path == "/api/session/hint":
                    out = s.hint(body.get("vuln"), body.get("level"), now)
                elif path == "/api/session/finish":
                    reason = body.get("reason") if body.get("reason") in ("flag", "quit") else "quit"
                    s.finish(reason, now)
                    settle(s, now)
                    out = s.result
                else:
                    return self.json(404, {"error": "not_found"})
                settle(s, now)
            return self.json(200, out)
        except ApiError as e:
            return self.json(e.status, e.body())
        except Exception:  # 참가자에게 내부 정보를 보여 주지 않는다
            traceback.print_exc()
            return self.json(500, {"error": "server_error", "detail": "서버가 잠깐 멈췄어요. 운영진을 불러 주세요."})

    def do_PATCH(self):
        self.other("PATCH")

    def do_PUT(self):
        self.other("PUT")

    def do_DELETE(self):
        self.other("DELETE")

    def other(self, method):
        if unquote(urlparse(self.path).path).startswith("/api/v1/"):
            return self.v1(method)
        return self.json(405, {"error": "method_not_allowed"})

    def v1(self, method):
        """참가자가 공격하는 게임 서버 API."""
        s = self.session()
        if s is None:
            return self.json(401, {"error": "no_session", "detail": "게임 세션이 없습니다. 처음 화면에서 출발해 주세요."})
        try:
            body = self.body_json(required=False) if method != "GET" else None
        except ValueError as e:
            return self.json(400, {"error": "bad_request", "detail": str(e)})
        url = urlparse(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query, keep_blank_values=True).items()}
        now = time.monotonic()
        with s.lock:
            if not s.allow(now):
                return self.json(429, {"error": "too_many_requests", "detail": "요청이 너무 많아요. 잠깐 쉬었다가 보내세요."})
            try:
                status, obj = s.api(method, unquote(url.path), query, self.headers, body, now)
            except ApiError as e:
                status, obj = e.status, e.body()
            except Exception:
                traceback.print_exc()
                status, obj = 500, {"error": "server_error"}
            settle(s, now)
        return self.json(status, obj)

    def ranking_proxy(self, method):
        """Serve the separate ranking service through the game port for WSL browsers."""
        path = urlparse(self.path).path.removeprefix("/ranking") or "/"
        if path not in ("/", "/ranking.css", "/ranking.js", "/api/board", "/api/login", "/api/logout"):
            return self.json(404, {"error": "not_found"})
        size = int(self.headers.get("Content-Length", "0") or 0) if method == "POST" else 0
        if size > MAX_BODY or (method == "POST" and size == 0):
            return self.json(400, {"error": "bad_request"})
        body = self.rfile.read(size) if size else None
        headers = {"Cookie": self.headers.get("Cookie", "")}
        if body is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(os.environ.get("RANKING_URL", "http://127.0.0.1:8080").rstrip("/") + path, data=body, headers=headers, method=method)
        try:
            response = urllib.request.urlopen(req, timeout=4)
        except urllib.error.HTTPError as e:
            response = e
        except urllib.error.URLError:
            return self.json(503, {"error": "ranking_unavailable", "detail": "랭킹 서버를 확인해 주세요."})
        with response:
            extra = {}
            if response.headers.get("Set-Cookie"):
                extra["Set-Cookie"] = response.headers["Set-Cookie"]
            self.send_body(response.status, response.read(), response.headers.get("Content-Type", "application/json"), extra)

    def static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        elif path in ("/tower", "/booth"):
            path += ".html"
        try:
            target = (PUBLIC / path.lstrip("/\\")).resolve()
        except (OSError, ValueError):
            return self.json(404, {"error": "not_found"})
        ctype = TYPES.get(target.suffix.lower())
        if not ctype or not target.is_relative_to(PUBLIC) or not target.is_file():
            return self.json(404, {"error": "not_found"})
        self.send_body(200, target.read_bytes(), ctype)


def lan_ip():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
            return s.getsockname()[0]
        except OSError:
            return None


def already_running(host, port):
    """그 포트에서 이미 이 게임 서버가 돌고 있으면 True."""
    target = "127.0.0.1" if host in ("", "0.0.0.0", "::") else host
    try:
        with urllib.request.urlopen(f"http://{target}:{port}/api/tower", timeout=2) as resp:
            return "boards" in json.loads(resp.read().decode("utf-8"))
    except (OSError, ValueError):
        return False


def reaper():
    while True:
        time.sleep(5)
        with LOCK:
            purge(time.monotonic())


def main(argv):
    if "--reset" in argv:
        TOWER.reset()
        print("타이밍 타워 기록을 지웠어요.")
        return 0
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8079"))
    try:
        server = Server((host, port), Handler)
    except OSError:
        if already_running(host, port):
            print(f"N1TRO GP 서버가 이미 켜져 있어요. 브라우저에서 http://localhost:{port}/booth 를 여세요.", flush=True)
            return 0
        raise SystemExit(f"{port}번 포트를 다른 프로그램이 쓰고 있어요. PORT 환경변수로 다른 포트를 지정해 주세요.")
    threading.Thread(target=reaper, daemon=True).start()
    shown = "localhost" if host in ("127.0.0.1", "0.0.0.0") else host
    print(f"N1TRO GP 해킹 레이스: http://{shown}:{port}", flush=True)
    if host == "0.0.0.0":
        ip = lan_ip()
        if ip:
            print(f"같은 네트워크의 다른 기기: http://{ip}:{port}", flush=True)
    print(f"타이밍 타워(부스 모니터): http://{shown}:{port}/tower  (기록: {TOWER_PATH})", flush=True)
    print("이 창을 닫거나 Ctrl+C 를 누르면 서버가 꺼집니다.", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))



