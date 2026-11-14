"""사내 차량 설계 서버. 4단계의 목표.

내부망(vault) 안에서만 보입니다. 토큰을 Bearer 로 제시해야 설계도를 줍니다.
그 토큰은 DB 서버의 root 전용 파일에만 있으므로, 3단계를 거치지 않으면 여기서 막힙니다.

이 서버가 보여 주는 교훈은 "내부망이라는 이유로 토큰 하나만 보고 다 내준다"입니다.
실무에서도 사내 서비스가 서로를 무조건 신뢰해서 이런 일이 생깁니다.
"""

import hashlib
import hmac
import json
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ.get("DESIGN_TOKEN", "")
FLAG = os.environ.get("FLAG", "")

BLUEPRINT = {
    "project": "N1TRO 2027 차량 (비공개)",
    "classification": "사내 한정. 외부 공유 금지.",
    "chassis": {"wheelbase_mm": 3520, "floor": "ground-effect venturi, 2단"},
    "power_unit": {
        "architecture": "1.6L V6 터보 하이브리드",
        "deploy_kw": 480,
        "note": "회생 제동 배분이 올해 규정 상한에 맞춰 조정됨",
    },
    "aero": {"drag_cd": 0.72, "downforce_n_at_250kmh": 19400},
    "flag": FLAG,
    "receipt": hmac.new(TOKEN.encode(), FLAG.encode(), hashlib.sha256).hexdigest(),
}


class Handler(BaseHTTPRequestHandler):
    server_version = "n1tro-design"
    sys_version = ""

    def log_message(self, fmt, *a):
        sys.stderr.write("design %s\n" % (fmt % a))

    def _send(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self._send(200, {"ok": True})

        if self.path == "/":
            # 토큰 없이도 보이는 안내. 참가자가 "여기가 목표"라는 걸 알 수 있게 합니다.
            return self._send(
                200,
                {
                    "service": "N1TRO 모터스포츠 사내 설계 서버",
                    "endpoints": ["/api/blueprints/2027"],
                    "auth": "Authorization: Bearer <토큰>",
                    "note": "토큰은 타이밍 DB 서버의 운영 백업 파일에 들어 있습니다.",
                },
            )

        if self.path != "/api/blueprints/2027":
            return self._send(404, {"error": "not_found"})

        auth = self.headers.get("Authorization", "")
        presented = auth[7:].strip() if auth.lower().startswith("bearer ") else ""

        if not presented:
            return self._send(
                401,
                {
                    "error": "missing_token",
                    "hint": "Authorization: Bearer <토큰> 헤더가 필요합니다.",
                },
            )

        if presented != TOKEN:
            return self._send(403, {"error": "bad_token"})

        return self._send(200, BLUEPRINT)


def main():
    if not TOKEN or not FLAG:
        sys.stderr.write("design: DESIGN_TOKEN 과 FLAG 가 필요합니다. reset.py 로 띄우세요.\n")
        return 1
    port = int(os.environ.get("PORT", "8000"))
    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    srv.daemon_threads = True
    sys.stderr.write("design listening on %d\n" % port)
    srv.serve_forever()
    return 0


if __name__ == "__main__":
    sys.exit(main())

