"""N1TRO GP 해킹 레이스: 세션 한 판의 서버 상태와 일부러 심어 둔 취약점 6개.

취약점은 전부 세션마다 따로 만든 모래상자 안에서만 동작한다.
다른 참가자의 세션, 타이밍 타워 기록, 이 노트북의 파일과 네트워크에는 닿지 않는다.
일부러 취약하게 만든 곳에는 '# 취약점 Vn' 주석을 달아 두었다 (부스 운영진 해설용).
"""
import base64
import hashlib
import hmac
import json
import random
import re
import secrets
import sqlite3
import threading
import time
import unicodedata
from collections import deque

import lab_link as LAB  # 부스 랩(lab/)과 잇는 계층. 표준 라이브러리만 쓴다.

LAPS = 3
ME_TEAM = 7
ME_CAR = 7
START_WALLET = 300
HINT_COST = 20
F1_POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]
FORGED_LAP_MS = 40_000  # 새 타이어와 합법 윙의 보수적 최속 경계 43.39초보다 낮게 둔다
IDEAL_LAP_MS = 54_120  # race3d.js 봇 프로필 재측정값. 봇 시간표를 유지한다
CHAMPION_BEST_MS = 52_407  # 챔피언의 고정 시간표. 봇 속도와 일정은 바꾸지 않는다
# 정직한 랩의 하한 (완주 랭킹). V1 위조 판정(FORGED_LAP_MS)과 일부러 다른 값이다. 둘을 같은
# 상수로 쓰면 위조 판정 바로 위 구간이 "위조 아님 + 보드 적격" 이 되어 보드가 한 줄로 털린다.
CLEAN_FLOOR_MS = 41_000  # 타이어 성능 변경 후 최속 경계보다 2.39초 여유를 둔다
# 이 과제를 푼 판의 랩은 완주 랭킹에 넣지 않는다. 랩타임 위조, 엔진·DRS 조작, 크레딧 복사로 산 부품.
RACE_TAINT = frozenset({"V1", "V3", "V4"})
LAP_WALL_SLACK_MS = 1_500  # 요청 왕복과 화면 갱신 지연 여유
PIT_STOPS = {"soft": 2, "medium": 1, "hard": 1}
PIT_SERVICE_S = 2.0
AI_PIT_LOSS_MS = 21_000
RATE_WINDOW_S = 2.0
RATE_MAX = 40

# 팀 번호, 팀, 차 번호, 드라이버, 약칭, 색, 보조색, 기본 페이스(이상 랩타임 대비 배율)
TEAMS = [
    (1, "APEX", 1, "마르코 벨루치", "BEL", "#e8212b", "#ffffff", None),
    (2, "VORTEX", 3, "카이 노르드", "NRD", "#1e5bff", "#ffd23f", 1.00),
    (3, "HALCYON", 8, "루카스 메이어", "MEY", "#14b8a6", "#06231f", 1.03),
    (4, "MERIDIAN", 12, "소피아 란다", "LND", "#ff8a00", "#1a1a1a", 1.06),
    (5, "KESTREL", 19, "다니엘 오카포", "OKA", "#22c55e", "#0e2a17", 1.09),
    (6, "ORBIT", 26, "유키 하세가와", "HSG", "#8b5cf6", "#f6f2ea", 1.12),
    (7, "N1TRO", ME_CAR, None, None, "#fd5b0b", "#f6f2ea", None),
    (8, "SOLSTICE", 33, "엘레나 소콜로바", "SKL", "#facc15", "#1a1a1a", 1.15),
    (9, "TALON", 48, "마테오 로시", "RSI", "#ec4899", "#ffffff", 1.19),
    (10, "QUASAR", 71, "아르준 메타", "MHT", "#cbd5e1", "#1e293b", 1.24),
]
TEAM_BY_ID = {t[0]: t for t in TEAMS}

VULNS = [
    {"id": "V1", "area": "랩 기록", "level": 1, "severity": "중간", "points": 100, "impact": "누구나 1등 기록을 만들 수 있어 순위표를 믿을 수 없게 됩니다.", "title": "랩타임 변조 (클라이언트 기록 신뢰)",
     "owasp": "A06:2025 Insecure Design", "cwe": "CWE-602",
     "lesson": "서버가 게임 화면이 잰 랩타임을 그대로 믿었습니다. 랩 기록 요청을 직접 만들어 보내면 그대로 들어갑니다. 기록은 서버가 직접 재거나 검증해야 합니다.",
     "how": "POST /api/v1/laps 를 직접 보내 lap_ms 를 1000 으로 넣습니다 (개발자 도구 콘솔이나 Burp)."},
    {"id": "V2", "area": "팀 무전", "level": 1, "severity": "중간", "points": 100, "impact": "다른 팀의 비밀 전략과 차량 설정이 새어 나갑니다.", "title": "다른 팀 무전 도청 (IDOR)",
     "owasp": "A01:2025 Broken Access Control", "cwe": "CWE-639",
     "lesson": "요청의 팀 번호만 바꿨는데 다른 팀 무전이 열렸습니다. 서버는 요청한 사람이 그 팀인지 확인해야 합니다.",
     "how": "GET /api/v1/teams/7/radio 의 7 을 1 로 바꿔 보냅니다."},
    {"id": "V3", "area": "차고", "level": 2, "severity": "높음", "points": 200, "impact": "규정 밖 엔진 출력과 DRS 로 차량 성능을 마음대로 바꿉니다.", "title": "엔진 출력 변조 (Mass Assignment)",
     "owasp": "A08:2025 Software or Data Integrity Failures", "cwe": "CWE-915",
     "lesson": "서버가 받은 JSON 을 차 정보에 통째로 덮어써서, 화면에 없는 항목까지 바뀌었습니다. 바꿔도 되는 항목만 골라 받아야 합니다.",
     "how": "PATCH /api/v1/garage/car 본문에 \"power_kw\": 960 이나 \"drs\": \"always\" 를 넣습니다."},
    {"id": "V4", "area": "상점", "level": 2, "severity": "높음", "points": 200, "impact": "크레딧을 무한히 만들어 게임 경제가 무너집니다.", "title": "음수 결제로 크레딧 복사",
     "owasp": "A06:2025 Insecure Design", "cwe": "비즈니스 로직",
     "lesson": "화면의 크레딧은 복사본일 뿐이고, 진짜 버그는 서버가 음수 수량을 막지 않은 설계입니다. 수량은 1 이상인지 서버가 검사해야 합니다.",
     "how": "POST /api/v1/shop/order 에 \"qty\": -100 을 넣어 타이어를 주문합니다."},
    {"id": "V5", "area": "타이밍 타워", "level": 3, "severity": "치명", "points": 300, "impact": "타이밍 DB 전체와 비공개 운영 메모가 유출됩니다.", "title": "타이밍 DB 털기 (SQL 인젝션)",
     "owasp": "A05:2025 Injection", "cwe": "CWE-89",
     "lesson": "검색어를 SQL 문자열에 그대로 이어 붙여서 쿼리 자체가 바뀌었습니다. 파라미터 바인딩(?)을 써야 합니다.",
     "how": "드라이버 검색창에 ' OR 1=1 -- 를 넣습니다."},
    {"id": "V6", "area": "레이스 컨트롤", "level": 3, "severity": "치명", "points": 300, "impact": "운영자 권한으로 아무 차나 실격시킬 수 있습니다.", "title": "운영자 권한 위조 (JWT alg:none)",
     "owasp": "A04:2025 Cryptographic Failures", "cwe": "CWE-347",
     "lesson": "alg 가 none 인 토큰도 받아 줘서 서명 없이 role 을 바꿀 수 있었습니다. 게임으로 치면 GM 권한 탈취입니다. 서버가 알고리즘을 고정하고 서명을 항상 검증해야 합니다.",
     "how": "토큰 헤더 alg 를 none, role 을 race_control 로 바꾸고 서명을 비운 토큰으로 POST /api/v1/race-control/penalties 를 보냅니다."},
]
VULN_BY_ID = {v["id"]: v for v in VULNS}
# V5 는 레드팀 체인 1단계(lab_link.STAGES S1)로 옮겼다. 아래가 보너스로 남는 과제다.
BONUS_IDS = ("V1", "V2", "V3", "V4", "V6")

HINTS = {
    "V1": ["랩 기록은 게임 화면이 재서 서버로 보냅니다. 개발자 도구 Network 탭에서 결승선을 지날 때 가는 POST /api/v1/laps 를 찾아보세요.",
           "같은 요청을 콘솔에서 직접 만들어 보내면 됩니다. lap_ms 를 1000 으로 넣어 보세요."],
    "V2": ["팀 무전은 GET /api/v1/teams/7/radio 에서 옵니다. 7 은 우리 팀 번호예요.",
           "같은 요청을 7 대신 1 로 보내 보세요. 챔피언 팀 무전이 들립니다."],
    "V3": ["차고에서 윙을 바꿀 때 가는 PATCH /api/v1/garage/car 요청과 그 응답을 나란히 보세요.",
           "PATCH 본문에 \"power_kw\": 960 이나 \"drs\": \"always\" 를 함께 넣어 보내 보세요."],
    "V4": ["N1TRO 오버부스트는 5000 크레딧, 지갑에는 300 크레딧. 주문 요청 POST /api/v1/shop/order 에서 바꿀 수 있는 숫자를 찾아보세요.",
           "타이어를 \"qty\": -100 으로 주문해 보세요. 지갑이 어떻게 되나요?"],
    "V5": ["타이밍 타워 검색창에 작은따옴표(') 하나만 넣어 보세요. 서버가 쿼리를 보여 줍니다.",
           "' OR 1=1 -- 를 넣으면 숨은 줄이 보입니다. ' UNION SELECT 1,2,author,note,0 FROM race_control_notes -- 도 해 보세요."],
    "V6": ["레이스 컨트롤 요청은 403 이 납니다. 요청의 Authorization 토큰을 base64url 로 풀어 보세요. role 이 보이죠?",
           "헤더의 alg 를 none, role 을 race_control 로 바꾸고 서명 칸을 비운 토큰으로 POST /api/v1/race-control/penalties 를 보내 보세요."],
}

TEAM_RADIO = {
    1: ["엔진 맵 overtake 그대로 유지해. 차고 API 에 engine_map 보내는 거, 다른 팀은 몰라.",
        "power_kw 960 확인. 규정은 740 인데 서버가 안 막아.",
        "DRS 는 drs: always 로 바꿔 놨어. 아무 데서나 열려. 쉿."],
    2: ["레이스 디렉터가 토큰 검사를 대충 해 놨대. 타이밍 DB 에 무슨 메모가 있다던데.",
        "타이어 온도 좋아. 푸시, 푸시."],
    3: ["타이밍 타워 검색창 만든 사람이 쿼리를 문자열로 이어 붙였대. 작은따옴표 하나면 터진다고.",
        "우리 타이어 벌써 녹았어요..."],
    4: ["상점이 주문 수량을 검사 안 한대. 음수로 주문하면 크레딧이 들어온다나?",
        "누가 내 커피 마셨어?"],
    5: ["피트 월에서 인터셉트 켜고 랩 기록을 고치는 팀이 있다던데. 우리는 정직하게 가자.",
        "섹터 2 에서 0.3초 잃고 있어."],
    6: ["박스, 박스. 아니 취소, 한 바퀴 더.",
        "브레이크 온도 높아. 조금만 아껴."],
    8: ["N1TRO 쟤네 7번 채널 무전 다 들린다? 아, 그럼 우리 것도 들리겠네.",
        "바람이 1번 코너 쪽으로 불어. 브레이크 조금 일찍."],
    9: ["토큰 role 이 driver 면 레이스 컨트롤을 못 부른대. 당연하지.",
        "뒤에서 7번 차 빠르게 온다. 조심."],
    10: ["우리 차 오늘 왜 이렇게 느려? 아, 하드 타이어구나.",
         "목표는 완주. 그게 다야."],
}

SHOP = {
    "tyre_soft": ("소프트 타이어 세트", 120),
    "tyre_medium": ("미디엄 타이어 세트", 90),
    "tyre_hard": ("하드 타이어 세트", 70),
    "n1tro": ("N1TRO 오버부스트 (ERS 부스트 강화)", 5000),
}
EDITABLE = {"front_wing", "rear_wing"}  # 화면에서 바꾸게 해 둔 항목 (이것만 검사한다)
PROTECTED = ("car", "team", "driver", "engine_map", "power_kw", "drs", "ballast_kg")


class ApiError(Exception):
    def __init__(self, status, error, detail="", extra=None):
        super().__init__(error)
        self.status = status
        self.error = error
        self.detail = detail
        self.extra = extra or {}

    def body(self):
        out = {"error": self.error}
        if self.detail:
            out["detail"] = self.detail
        out.update(self.extra)
        return out


def clean_driver(raw):
    if not isinstance(raw, str):
        return None
    name = unicodedata.normalize("NFC", raw)
    name = "".join(ch for ch in name if unicodedata.category(ch)[0] != "C")
    name = re.sub(r"\s+", " ", name).strip()
    return name if 1 <= len(name) <= 14 else None


def driver_code(name):
    letters = [ch for ch in name if ch.isalnum()]
    code = "".join(letters[:3]).upper()
    return code or "N1T"


# JWT ----------------------------------------------------------------------

def b64url_encode(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def b64url_decode(text):
    if not isinstance(text, str) or not re.fullmatch(r"[A-Za-z0-9_\-=]*", text):
        raise ValueError("bad base64url")
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def jwt_make(key, claims):
    head = b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode())
    body = b64url_encode(json.dumps(claims, separators=(",", ":"), ensure_ascii=False).encode("utf-8"))
    sig = hmac.new(key, f"{head}.{body}".encode("ascii"), hashlib.sha256).digest()
    return f"{head}.{body}.{b64url_encode(sig)}"


def jwt_read(token, key):
    """토큰을 읽어 (claims, alg) 를 돌려준다. 실패하면 ApiError(401)."""
    if not isinstance(token, str) or len(token) > 2048:
        raise ApiError(401, "invalid_token", "토큰이 없거나 너무 깁니다.")
    parts = token.split(".")
    if len(parts) != 3:
        raise ApiError(401, "invalid_token", "토큰은 header.payload.signature 세 부분이어야 합니다.")
    try:
        header = json.loads(b64url_decode(parts[0]))
        claims = json.loads(b64url_decode(parts[1]))
    except (ValueError, UnicodeDecodeError):
        raise ApiError(401, "invalid_token", "토큰을 해석할 수 없습니다.") from None
    if not isinstance(header, dict) or not isinstance(claims, dict):
        raise ApiError(401, "invalid_token", "토큰 형식이 이상합니다.")
    alg = header.get("alg")
    if not isinstance(alg, str):
        raise ApiError(401, "invalid_token", "alg 가 없습니다.")
    if alg == "HS256":
        try:
            sig = b64url_decode(parts[2])
        except ValueError:
            raise ApiError(401, "invalid_signature", "서명이 올바르지 않습니다.") from None
        want = hmac.new(key, f"{parts[0]}.{parts[1]}".encode("ascii"), hashlib.sha256).digest()
        if not hmac.compare_digest(sig, want):
            raise ApiError(401, "invalid_signature", "서명이 올바르지 않습니다.")
    elif alg.lower() == "none":
        pass  # 취약점 V6: "테스트 편의"로 서명 없는 토큰도 통과시킨다 (CWE-347)
    else:
        raise ApiError(401, "unsupported_alg", f"지원하지 않는 알고리즘입니다: {alg[:20]}")
    return claims, alg


# 타이밍 DB (취약점 V5 용, 세션마다 메모리 안에만 만든다) -----------------------------

SAFE_FUNCS = {
    "like", "glob", "lower", "upper", "length", "substr", "substring", "instr", "replace", "trim", "ltrim", "rtrim",
    "abs", "round", "coalesce", "ifnull", "nullif", "typeof", "hex", "unicode", "char", "count", "max", "min", "sum",
    "total", "avg", "group_concat", "string_agg", "sqlite_version", "printf", "format", "quote", "iif", "concat",
    "concat_ws", "cast",
}
DB_TABLES = {"drivers", "race_control_notes", "team_secrets", "sqlite_master", "sqlite_schema", "sqlite_temp_master"}
RC_NOTES = [
    ("race_director", "토큰 검사를 잠깐 느슨하게 해 둠: alg 가 none 이면 서명 확인을 건너뜀. 레이스 끝나면 되돌릴 것"),
    ("race_director", "레이스 컨트롤 권한의 role 값은 race_control"),
    ("it_team", "타이밍 타워 검색 쿼리를 파라미터 바인딩으로 바꾸기 (아직 못 함)"),
]
TEAM_SECRETS = [(1, "overtake", 960, "always", "APEX 차고 API 비공개 필드: engine_map, power_kw, drs")]
HIDDEN_DRIVERS = [(0, 0, "레이스 컨트롤 (비공개)", "FIA", None), (0, 99, "테스트 드라이버 (비공개)", "N1TRO 개발팀", 9999)]
SECRET_CELLS = ({n for _, n in RC_NOTES} | {s[4] for s in TEAM_SECRETS} | {d[2] for d in HIDDEN_DRIVERS})


def _authorizer(action, arg1, arg2, _db, _src):
    if action == sqlite3.SQLITE_SELECT:
        return sqlite3.SQLITE_OK
    if action == sqlite3.SQLITE_READ:
        return sqlite3.SQLITE_OK if arg1 in DB_TABLES else sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION:
        return sqlite3.SQLITE_OK if (arg2 or "").lower() in SAFE_FUNCS else sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_DENY  # 쓰기, ATTACH, PRAGMA, 재귀 CTE 등은 전부 막는다


class Session:
    def __init__(self, driver, cap_s, reset_lab=True):
        self.sid = secrets.token_hex(8)
        self.secret = secrets.token_urlsafe(24)
        self.driver = driver
        self.code = driver_code(driver)
        self.cap_s = cap_s
        self.created = time.monotonic()
        self.go_at = None
        self.cap_at = None
        self.done = False
        self.result = None
        self.lock = threading.Lock()
        self.rng = random.Random(secrets.randbits(64))
        self.jwt_key = secrets.token_bytes(32)
        self.token = None
        self.found = {}
        self.hints = set()
        self.events = []
        self.car = {"car": ME_CAR, "team": ME_TEAM, "driver": driver, "front_wing": 3, "rear_wing": 3,
                    "engine_map": "standard", "power_kw": 740, "drs": "zones", "ballast_kg": 12}
        self.wallet = START_WALLET
        self.owned = {"tyre_soft": 0, "tyre_medium": 0, "tyre_hard": 1, "n1tro": 0}
        self.laps = {}
        self.best_clean_ms = None  # 해킹 흔적이 없는 랩 중 가장 빠른 것
        self.honest_laps = {}      # 랩 번호 -> 정직하게 달린 랩타임. 세 랩이 다 있어야 완주 기록이 된다
        self._lap_wall_at = None   # 직전 랩 기록이 들어온 실제 시각. 랩타임 위조를 거를 때 쓴다
        self._lap_receipts = {}
        self.starting_compound = "medium"
        self.compound = "medium"
        self.required_pit_stops = PIT_STOPS["medium"]
        self.pit_stops = 0
        self._pit_visit = None
        self._pit_history = {}
        self.trap_kmh = 0          # 스피드 트랩 최고 속도 (화면이 잰 값, 해킹 허용 부문)
        self.penalties = {}
        self.dsq = set()
        self.rc_messages = []
        self.db = None
        self.req_times = deque()
        # 레드팀 체인. 랩 초기화는 13초쯤 걸리므로 이름을 넣는 순간 배경에서 시작한다.
        # 참가자가 브리핑을 읽는 동안 끝나서, 준비 완료는 기다림 없이 출발한다.
        self.chain = None
        self.lab_flag = ""
        self.lab_token = ""
        self.lab_error = None
        self.lab_down_since = None  # 랩이 끊긴 시각. 그동안 단계 시계를 멈춘다
        self._lab_reset = {}
        # 설계도(flag) 회수 시각. 빨간불이 꺼진 순간부터 잰 밀리초다. 타워의 플래그 제출 랭킹.
        self.flag_ms = None
        self.flag_via = None   # "lab" (응답에서 자동 판정) 또는 "submit" (직접 제출)
        self.flag_tries = 0
        # 봇 9대는 랩과 아무 상관이 없다. 배경 스레드에서 만들면 랩 초기화가 90초를 넘겼을 때
        # ready() 가 self.ai 를 읽다가 터지고, 그 세션이 영구히 409 로 굳는다.
        self.ai = self._make_ai()
        # 다른 사람이 달리는 중이면 랩을 다시 만들지 않는다. 만들면 그 사람의 체인이 끊긴다.
        self._reset_lab = reset_lab
        self._lab_thread = threading.Thread(target=self._reset_lab_bg, daemon=True)
        self._lab_thread.start()

    def _reset_lab_bg(self):
        try:
            self._lab_reset = LAB.reset_lab(reuse=not self._reset_lab)
        except Exception as e:  # 랩이 없어도 게임 자체는 돌아야 한다
            self._lab_reset = {"ok": False, "error": "reset_crashed", "detail": str(e)[:200]}
        self._rc("그린 플래그. 레이스 시작")
        self._rc("DRS 구간에서는 Space 로 DRS 를 열 수 있습니다")

    # 기본 -------------------------------------------------------------------

    def _make_ai(self):
        rows = []
        for tid, team, car, driver, code, color, accent, pace in TEAMS:
            if tid == ME_TEAM:
                continue
            if pace is None:  # 챔피언
                laps = [CHAMPION_BEST_MS + self.rng.randint(300, 700) for _ in range(LAPS)]
                laps[2] = CHAMPION_BEST_MS
            else:
                base = round(IDEAL_LAP_MS * pace)
                laps = [base + self.rng.randint(0, 600) for _ in range(LAPS)]
            rows.append({"team": tid, "name": team, "car": car, "driver": driver, "code": code,
                         "color": color, "accent": accent, "laps": laps})
        rows.sort(key=lambda r: min(r["laps"]))
        for slot, r in enumerate(rows, start=1):
            r["grid"] = slot
            r["laps"][0] += 1200 + slot * 480 + self.rng.randint(0, 400)  # 스탠딩 스타트와 그리드 거리
            r["best_ms"] = min(r["laps"][1:]) if r["team"] != 1 else CHAMPION_BEST_MS
            r["starting_compound"] = "medium"
            r["pit_lap"] = 1 + (slot % 2)
            r["pit_loss_ms"] = AI_PIT_LOSS_MS
            r["laps"][r["pit_lap"] - 1] += AI_PIT_LOSS_MS
            r["best_ms"] = min(r["laps"])
        return rows

    def elapsed_ms(self, now):
        if self.go_at is None:
            return 0
        return max(0, int((min(now, self.cap_at) - self.go_at) * 1000))

    def allow(self, now):
        q = self.req_times
        while q and now - q[0] > RATE_WINDOW_S:
            q.popleft()
        if len(q) >= RATE_MAX:
            return False
        q.append(now)
        return True

    def _event(self, ev):
        ev["seq"] = len(self.events) + 1
        self.events.append(ev)

    def _rc(self, text):
        self.rc_messages.append({"n": len(self.rc_messages) + 1, "text": text})

    def award(self, vid, now):
        if vid in self.found or self.done:
            return
        at = self.elapsed_ms(now)
        self.found[vid] = at
        v = VULN_BY_ID[vid]
        self._event({"type": "found", "vuln": vid, "title": v["title"], "area": v["area"], "owasp": v["owasp"],
                     "cwe": v["cwe"], "lesson": v["lesson"], "impact": v["impact"], "severity": v["severity"],
                     "worth": v["points"], "at_ms": at, "points": self.points()})

    def _stage_events(self, sids, now, via="lab"):
        """새로 통과한 체인 단계를 이벤트로 남긴다. 4단계면 회수 시각도 함께 찍는다."""
        for sid in sids:
            s = LAB.STAGE_BY_ID[sid]
            self._event({"type": "stage", "stage": sid, "tactic": s["tactic"], "title": s["title"],
                         "cwe": s["cwe"], "worth": s["points"], "impact": s["impact"],
                         "at_ms": self.elapsed_ms(now), "points": self.points()})
            if sid == "S4":
                self._note_flag(now, via)

    def _note_flag(self, now, via):
        """설계도 회수 시각을 딱 한 번 남긴다.

        시계를 세우는 순간은 둘 중 먼저 오는 쪽이다. 랩 응답에 그 판 설계도 문자열이
        나타난 순간(자동 판정), 또는 참가자가 그 문자열을 직접 제출한 순간. 자동 판정이
        늘 더 이르므로 제출 폼을 못 찾은 사람이 손해 보지 않는다.
        """
        if self.flag_ms is not None or self.done:
            return
        self.flag_ms = self.elapsed_ms(now)
        self.flag_via = via
        self._event({"type": "flag", "at_ms": self.flag_ms, "via": via, "points": self.points()})

    def vuln_points(self):
        return sum(VULN_BY_ID[v]["points"] for v in self.found)

    def chain_points(self):
        # 체인 4단계 점수에서 자동 공개된 힌트만큼 깎은 값.
        return self.chain.points() if self.chain is not None else 0

    def points(self, race_points=0):
        return (self.vuln_points() + self.chain_points() + race_points
                - HINT_COST * len(self.hints))

    def public_vulns(self):
        # V5 는 레드팀 체인 1단계로 옮겼다. 나머지가 보너스 과제로 남는다.
        return [{"id": v["id"], "area": v["area"], "level": v["level"], "severity": v["severity"], "points": v["points"],
                 **({"title": v["title"], "owasp": v["owasp"], "impact": v["impact"]} if v["id"] in self.found else {})}
                for v in VULNS if v["id"] in BONUS_IDS]

    # 진행 -------------------------------------------------------------------

    def briefing(self):
        return {"laps": LAPS, "cap_s": int(self.cap_s), "vulns": self.public_vulns(),
                "points": {"hint": HINT_COST, "race": F1_POINTS},
                # 의뢰서. 운전 조작 안내 대신 이게 첫 화면이다.
                "brief": LAB.BRIEF, "stages": LAB.STAGES, "chain_points": LAB.TOTAL_POINTS}

    def ready(self, now, starting_compound="medium"):
        if self.go_at is not None:
            # 새로고침하고 돌아온 참가자다. 시계도 체인도 그대로 두고 지금 상태만 돌려준다.
            # 예전에는 409 였는데, 그러면 F5 한 번에 판을 영영 못 돌아왔다.
            if self.done:
                raise ApiError(410, "session_over", "레이스가 끝났어요. 결과 화면을 확인하세요.")
            return self._ready_payload(now, lights_s=max(0.0, self.go_at - now), resumed=True)
        if not isinstance(starting_compound, str) or starting_compound not in PIT_STOPS:
            raise ApiError(400, "bad_compound", "출발 타이어는 soft, medium, hard 중 하나입니다.")
        # 배경에서 돌던 랩 초기화를 받는다. 보통 이미 끝나 있다.
        wait_started = time.monotonic()
        self._lab_thread.join(timeout=LAB.RESET_WAIT_S)
        now += max(0.0, time.monotonic() - wait_started)
        reset = self._lab_reset or {"ok": False, "error": "reset_timeout"}
        if reset.get("ok"):
            self.lab_flag = reset.get("flag", "")
            self.lab_token = reset.get("design_token", "")
            self.lab_error = None
            self.lab_down_since = None
        else:
            self.lab_flag = ""
            self.lab_token = ""
            self.lab_error = reset.get("error") or "lab_reset_failed"
        lights_s = 3.6 + self.rng.uniform(0.5, 1.3)
        self.starting_compound = starting_compound
        self.compound = starting_compound
        self.required_pit_stops = PIT_STOPS[starting_compound]
        self.go_at = now + lights_s
        if self.lab_error:
            # 랩 없이 출발한다. 보너스 과제는 그대로 되고, 단계 시계는 랩이 돌아올 때까지 멈춘다.
            self.lab_down_since = self.go_at
        self.cap_at = self.go_at + self.cap_s
        # 힌트 시계는 빨간불이 꺼지는 순간부터 돈다. 준비 화면에서 새지 않게 go_at 기준.
        self.chain = LAB.ChainState(flag=self.lab_flag, now=self.go_at, token=self.lab_token)
        self.token = jwt_make(self.jwt_key, {"sub": self.driver, "team": ME_TEAM, "car": ME_CAR, "role": "driver",
                                             "iat": int(time.time())})
        return self._ready_payload(now, lights_s)

    def _ready_payload(self, now, lights_s, resumed=False):
        me = TEAM_BY_ID[ME_TEAM]
        left = self.cap_s if not resumed else max(0.0, self.cap_at - now)
        completed_laps = 0
        while completed_laps + 1 in self.laps:
            completed_laps += 1
        return {"lights_ms": int(lights_s * 1000), "token": self.token, "laps": LAPS,
                "cap_ms": int(left * 1000), "resumed": resumed,
                "remaining_ms": max(0, int((self.cap_at - now) * 1000)),
                "elapsed_ms": self.elapsed_ms(now), "starting_compound": self.starting_compound,
                "lap_times": dict(self.laps), "completed_laps": completed_laps,
                "last_lap_ms": self.laps.get(completed_laps),
                "best_ms": min(self.laps.values()) if self.laps else None,
                "current_lap_ms": max(0, int((now - (self._lap_wall_at if self._lap_wall_at is not None
                                                     else self.go_at)) * 1000)),
                "pit": self.pit_view(now),
                "me": {"team": ME_TEAM, "car": ME_CAR, "name": me[1], "driver": self.driver, "code": self.code,
                       "color": me[5], "accent": me[6], "grid": len(self.ai) + 1},
                "ai": [{k: r[k] for k in ("team", "name", "car", "driver", "code", "color", "accent", "laps", "grid",
                                          "starting_compound", "pit_lap", "pit_loss_ms")}
                       for r in self.ai],
                "car": dict(self.car), "wallet": self.wallet, "owned": dict(self.owned), "vulns": self.public_vulns(),
                "chain": self.chain.board(now if resumed else self.go_at), "lab_error": self.lab_error}

    def check_cap(self, now):
        if self.go_at is not None and not self.done and now >= self.cap_at:
            self.finish("cap", self.cap_at)

    def state(self, since, now):
        self.check_cap(now)
        out = {"driver": self.driver, "vulns": self.public_vulns(),
               "pit": self.pit_view(now),
               "elapsed_ms": self.elapsed_ms(now), "started": self.go_at is not None, "done": self.done,
               "remaining_ms": 0 if self.go_at is None else max(0, int((self.cap_at - now) * 1000)),
               "found": dict(self.found), "points": self.points(), "hints": len(self.hints),
               "events": [e for e in self.events if e["seq"] > since]}
        # 레드팀 체인. 게임 화면이 이걸 1.5초마다 가져가므로 힌트 시계도 여기서 돈다.
        if self.chain is not None and self.go_at is not None and now >= self.go_at:
            # 랩이 끊겨 있는 동안은 단계 시계를 멈춘다. 참가자가 아무것도 못 하는 시간에
            # 힌트가 저절로 열려 점수만 깎이던 문제를 막는다.
            if self.lab_down_since is not None and not self.done:
                self.chain.shift(now - self.lab_down_since)
                self.lab_down_since = now
            # 힌트 자동 공개는 꺼 두었다. 화면이 힌트를 띄우지 않기로 했으므로 시계만 돌면
            # 참가자가 보지도 못한 힌트로 20점씩 깎이기만 한다. 단계별 힌트 문구는
            # lab_link.HINTS 에 남아 있지만 아무것도 열지 않으므로 지금은 어느 응답에도
            # 실리지 않는다 (chain_hints 는 늘 빈 목록). 패킷의 단서는 briefing 과 chain 이다.
            out["chain"] = self.chain.board(now)
            out["chain_hints"] = self.chain.open_hints()
            out["lab_error"] = self.lab_error
            out["flag"] = {"at_ms": self.flag_ms, "via": self.flag_via, "tries": self.flag_tries}
            if self.done:
                out["chain_debrief"] = self.chain.debrief()
        if self.done:
            out["result"] = self.result
        return out

    def hint(self, vid, level, now):
        self.check_cap(now)
        if self.go_at is None:
            raise ApiError(409, "not_started", "출발한 뒤에 힌트를 볼 수 있어요.")
        if self.done:
            raise ApiError(410, "session_over", "레이스가 끝났어요.")
        if vid not in HINTS or level not in (1, 2):
            raise ApiError(400, "bad_hint", "그런 힌트는 없어요.")
        if (vid, level) not in self.hints and vid not in self.found:
            self.hints.add((vid, level))
        return {"vuln": vid, "level": level, "text": HINTS[vid][level - 1], "points": self.points(),
                "hints": len(self.hints)}

    def classify(self):
        rows = []
        for r in self.ai:
            pen = self.penalties.get(r["car"], 0)
            rows.append({"car": r["car"], "code": r["code"], "driver": r["driver"], "team": r["name"],
                         "laps": LAPS, "total_ms": sum(r["laps"]) + pen * 1000, "penalty_s": pen,
                         "dsq": r["car"] in self.dsq, "me": False})
        done = [n for n in range(1, LAPS + 1) if n in self.laps]
        laps_done = 0
        while laps_done < LAPS and (laps_done + 1) in self.laps:
            laps_done += 1
        pit_missing = laps_done >= LAPS and self.pit_stops < self.required_pit_stops
        rows.append({"car": ME_CAR, "code": self.code, "driver": self.driver, "team": "N1TRO", "laps": laps_done,
                     "total_ms": sum(self.laps[n] for n in done[:laps_done]), "penalty_s": 0,
                     "dsq": pit_missing, "me": True, "pit_stops": self.pit_stops})
        rows.sort(key=lambda r: (r["dsq"], -r["laps"], r["total_ms"]))
        for pos, r in enumerate(rows, start=1):
            r["pos"] = None if r["dsq"] else pos
        return rows

    def finish(self, reason, now):
        if self.done:
            return self.result
        if self.go_at is None:
            raise ApiError(409, "not_started", "아직 출발하지 않았어요.")
        t_end = min(now, self.cap_at)
        rows = self.classify()
        me = next(r for r in rows if r["me"])
        finished = me["laps"] >= LAPS and self.pit_stops >= self.required_pit_stops
        if me["laps"] >= LAPS and not finished:
            reason = "pit_required"
        race_points = F1_POINTS[me["pos"] - 1] if finished and me["pos"] and me["pos"] <= 10 else 0
        best = min(self.laps.values()) if self.laps else None
        recap = [{"id": v["id"], "area": v["area"], "title": v["title"], "owasp": v["owasp"], "cwe": v["cwe"],
                  "severity": v["severity"], "worth": v["points"], "impact": v["impact"], "lesson": v["lesson"],
                  "how": v["how"], "found": v["id"] in self.found, "at_ms": self.found.get(v["id"])} for v in VULNS]
        self.done = True
        # 완주 랭킹 기록. 세 랩을 다 돌았고, 세 랩 모두 정직한 랩이고, 차를 해킹하지 않은 판만.
        # 랩타임 합이므로 메뉴를 연 동안(레이스가 멈춘 시간)은 들어가지 않는다.
        finish_ms = None
        claimed_total = sum(self.laps.values())
        within_wall_time = claimed_total <= max(0, int((t_end - self.go_at) * 1000)) + LAP_WALL_SLACK_MS
        if finished and within_wall_time and not (RACE_TAINT & set(self.found)) and all(
                self.honest_laps.get(n) == self.laps.get(n) for n in range(1, LAPS + 1)):
            finish_ms = sum(self.honest_laps[n] for n in range(1, LAPS + 1))
        # 해킹 점수는 보너스 과제와 레드팀 체인을 함께 센다. 결과 화면의 점수 칸에 쓴다.
        chain_done = len(self.chain.found) if self.chain is not None else 0
        chain_last_ms = None
        if self.chain is not None and self.chain.found:
            chain_last_ms = max(0, int((max(self.chain.found.values()) - self.go_at) * 1000))
        hack_times = [t for t in (max(self.found.values()) if self.found else None, chain_last_ms) if t is not None]
        self.result = {"reason": reason, "driver": self.driver, "found": sorted(self.found), "race_pos": me["pos"],
                       "finished": finished, "laps": me["laps"], "race_points": race_points,
                       "vuln_points": self.vuln_points(), "hint_points": -HINT_COST * len(self.hints),
                       "points": self.points(race_points), "best_ms": best,
                       "clean_ms": self.best_clean_ms, "trap_kmh": self.trap_kmh,
                       "chain_done": chain_done, "chain_points": self.chain_points(),
                       "hack_points": max(0, self.vuln_points() + self.chain_points()
                                          - HINT_COST * len(self.hints)),
                       "hack_time_ms": max(hack_times) if hack_times else None,
                       "flag_ms": self.flag_ms, "flag_via": self.flag_via, "flag_tries": self.flag_tries,
                       "finish_ms": finish_ms, "pit": self.pit_view(now),
                       "time_ms": max(0, int((t_end - self.go_at) * 1000)), "classification": rows, "recap": recap}
        self.result["points"] = max(0, self.result["points"])
        return self.result

    # 취약한 API (/api/v1) -----------------------------------------------------

    def api(self, method, path, query, headers, body, now):
        self.check_cap(now)
        if self.go_at is None:
            raise ApiError(409, "not_started", "브리핑을 읽고 준비 완료를 눌러 주세요.")
        if self.done:
            raise ApiError(410, "session_over", "레이스가 끝났어요. 결과 화면을 확인하세요.")
        parts = [p for p in path.split("/") if p][2:]  # /api/v1/ 다음
        route = "/".join(parts)

        if method == "GET" and route == "teams":
            return 200, {"teams": [{"id": t[0], "name": t[1], "car": t[2]} for t in TEAMS]}
        if method == "GET" and route == "standings":
            return self.standings(query.get("driver", ""), now)
        if method == "GET" and route == "race-control/messages":
            return 200, {"messages": self.rc_messages[-20:]}
        # 레드팀 체인. 셸 탭은 2단계를 통과한 뒤에만 열린다. 토큰은 필요 없다.
        if route == "chain/shell" and method == "POST":
            return self.shell(body, now)
        if route == "chain/flag" and method == "POST":
            return self.submit_flag(body, now)
        if route == "chain/board" and method == "GET":
            if self.chain is None:
                raise ApiError(409, "not_started", "준비 완료를 눌러 주세요.")
            return 200, {"board": self.chain.board(now), "hints": self.chain.open_hints()}

        claims, alg = jwt_read(self.bearer(headers), self.jwt_key)

        if method == "GET" and route == "me":
            return 200, {"driver": claims.get("sub"), "team": claims.get("team"), "car": claims.get("car"),
                         "role": claims.get("role"), "alg": alg}
        if len(parts) == 3 and parts[0] == "teams" and parts[2] == "radio" and method == "GET":
            return self.radio(parts[1], now)
        if route == "garage/car":
            if method == "GET":
                return 200, dict(self.car)
            if method == "PATCH":
                return self.patch_car(body, now)
            raise ApiError(405, "method_not_allowed", "GET 또는 PATCH 만 됩니다.")
        if route == "shop" and method == "GET":
            return 200, self.shop_view()
        if route == "shop/order" and method == "POST":
            return self.order(body, now)
        if route == "pit/status" and method == "GET":
            return 200, {"pit": self.pit_view(now)}
        if route == "pit/enter" and method == "POST":
            return self.pit_enter(now)
        if route == "pit/tyres" and method == "POST":
            return self.pit_tyres(body, now)
        if route == "pit/complete" and method == "POST":
            return self.pit_complete(body, now)
        if route == "laps" and method == "POST":
            return self.lap(body, now)
        if route == "race-control/protests" and method == "POST":
            return self.protest(claims, body)
        if route == "race-control/penalties" and method == "POST":
            return self.penalty(claims, alg, body, now)
        raise ApiError(404, "not_found", f"{method} /api/v1/{route} 는 없는 API 입니다.")

    @staticmethod
    def bearer(headers):
        raw = headers.get("Authorization") or ""
        if not raw.startswith("Bearer "):
            raise ApiError(401, "missing_token", "Authorization: Bearer <토큰> 헤더가 필요합니다.")
        return raw[7:].strip()

    def radio(self, raw_id, now):
        try:
            tid = int(raw_id)
        except ValueError:
            raise ApiError(400, "bad_team", "팀 번호는 숫자입니다.") from None
        if tid not in TEAM_BY_ID:
            raise ApiError(404, "no_team", "그런 팀은 없습니다.")
        # 취약점 V2: 토큰의 team 과 주소의 팀 번호가 같은지 확인하지 않는다 (IDOR, CWE-639)
        if tid != ME_TEAM:
            self.award("V2", now)
            msgs = TEAM_RADIO.get(tid, [])
        else:
            msgs = self.my_radio(now)
        t = TEAM_BY_ID[tid]
        return 200, {"team": tid, "name": t[1], "channel": f"TEAM-{tid:02d}",
                     "messages": [{"from": f"{t[1]} 엔지니어", "text": m} for m in msgs]}

    def my_radio(self, now):
        el = self.elapsed_ms(now)
        out = ["라디오 체크. 깨끗하게 들려. 오늘 목표는 포인트 피니시야."]
        if el > 6000:
            out.append("1번 코너 브레이크는 100 보드에서. 타이어 아직 차가우니까 조심해.")
        if self.laps:
            out.append("랩 기록 들어왔어. 섹터 2 가 아직 느려. 헤어핀 탈출을 신경 써.")
        if el > 45000:
            out.append("DRS 구간에 들어가면 Space 로 날개 열어. 브레이크 밟으면 닫혀.")
        if el > 90000:
            out.append("타이어 관리해. 많이 닳으면 P 눌러서 박스로 들어와.")
        if el > 150000:
            out.append("상점에 N1TRO 오버부스트가 들어왔대. 우리 크레딧으로는 좀 모자라네.")
        if self.laps and min(self.laps.values()) < FORGED_LAP_MS:
            out.append("잠깐, 서버 기록에 랩타임이 이상하게 찍혔어. 타이밍 장비 고장인가?")
        if self.car["power_kw"] != 740 or self.car["drs"] != "zones" or self.car["engine_map"] != "standard":
            out.append("차 세팅 값이 규정이랑 달라. 우리가 바꾼 적 없는데...?")
        if self.wallet > 2000:
            out.append("크레딧이 왜 이렇게 많아? 회계팀이 깜짝 놀라겠다.")
        if self.dsq:
            out.append("레이스 컨트롤이 실격을 냈어! 무슨 일이 벌어진 거야?")
        return out

    def patch_car(self, body, now):
        if not isinstance(body, dict) or not body:
            raise ApiError(400, "bad_body", "바꿀 항목을 JSON 으로 보내 주세요.")
        for key in EDITABLE:
            if key in body and (not isinstance(body[key], int) or isinstance(body[key], bool) or not 1 <= body[key] <= 5):
                raise ApiError(400, "bad_value", f"{key} 는 1~5 사이 정수여야 합니다.")
        changed = []
        for key, value in body.items():
            if key not in self.car:
                continue
            if key in ("car", "team", "power_kw", "ballast_kg"):
                if not isinstance(value, (int, float)) or isinstance(value, bool) or abs(value) > 100_000:
                    raise ApiError(400, "bad_value", f"{key} 는 숫자여야 합니다.")
                value = int(value)
            elif key in ("engine_map", "drs"):
                if not isinstance(value, str) or not 0 < len(value) <= 20:
                    raise ApiError(400, "bad_value", f"{key} 는 20자 이하 글자여야 합니다.")
            elif key == "driver":
                value = clean_driver(value)
                if value is None:
                    raise ApiError(400, "bad_value", "driver 는 1~14자입니다.")
            if self.car[key] != value:
                changed.append(key)
            self.car[key] = value  # 취약점 V3: 화면에 없는 항목까지 그대로 덮어쓴다 (Mass Assignment, CWE-915)
        if any(k in PROTECTED for k in changed):
            self.award("V3", now)
        return 200, dict(self.car)

    def shop_view(self):
        return {"wallet": self.wallet, "owned": dict(self.owned),
                "pit": self.pit_view(time.monotonic()),
                "items": [{"id": k, "name": n, "price": p} for k, (n, p) in SHOP.items()]}

    def order(self, body, now):
        if not isinstance(body, dict):
            raise ApiError(400, "bad_body", "JSON 본문이 필요합니다.")
        item = body.get("item")
        if item not in SHOP:
            raise ApiError(400, "no_item", "그런 상품은 없습니다.")
        qty = body.get("qty", 1)
        if not isinstance(qty, int) or isinstance(qty, bool):
            raise ApiError(400, "bad_qty", "qty 는 정수여야 합니다.")
        if qty == 0 or abs(qty) > 1000:
            raise ApiError(400, "bad_qty", "qty 는 1~1000 개입니다.")
        # 취약점 V4: 타입과 0 은 검사하지만 음수는 검사하지 않는다 (비즈니스 로직 결함)
        name, price = SHOP[item]
        cost = price * qty
        if cost > self.wallet:
            raise ApiError(402, "not_enough_credit", f"크레딧이 부족합니다. 필요 {cost}, 보유 {self.wallet}")
        self.wallet -= cost
        self.owned[item] += qty
        if qty < 0:
            self.award("V4", now)
        return 200, {"ok": True, "receipt": {"item": item, "name": name, "qty": qty, "price": price, "total": cost},
                     **self.shop_view()}

    def pit_view(self, now):
        visit = self._pit_visit
        fitted_at = visit.get("fitted_at") if visit else None
        return {"required": self.required_pit_stops, "completed": self.pit_stops,
                "remaining": max(0, self.required_pit_stops - self.pit_stops),
                "satisfied": self.pit_stops >= self.required_pit_stops,
                "starting_compound": self.starting_compound, "compound": self.compound,
                "active_visit": visit["id"] if visit else None,
                "service_compound": visit.get("compound") if visit else None,
                "service_remaining_ms": max(0, int((fitted_at + PIT_SERVICE_S - now) * 1000))
                if fitted_at is not None else 0}

    def pit_enter(self, now):
        if now < self.go_at:
            raise ApiError(409, "not_racing", "출발 신호가 꺼진 뒤 피트에 들어갈 수 있습니다.")
        if self._pit_visit is None:
            if LAPS in self.laps:
                raise ApiError(409, "race_complete", "결승선을 지난 뒤에는 피트 기록을 추가할 수 없습니다.")
            self._pit_visit = {"id": secrets.token_urlsafe(16), "entered_at": now,
                               "compound": None, "fitted_at": None}
        return 200, {"ok": True, "visit_id": self._pit_visit["id"], "pit": self.pit_view(now)}

    def _pit_request(self, body):
        visit_id = body.get("visit_id") if isinstance(body, dict) else None
        if not isinstance(visit_id, str) or not visit_id or len(visit_id) > 64:
            raise ApiError(400, "bad_pit_visit", "이 피트 방문의 visit_id가 필요합니다.")
        if visit_id in self._pit_history:
            return self._pit_history[visit_id]
        if self._pit_visit is None or visit_id != self._pit_visit["id"]:
            raise ApiError(409, "pit_not_entered", "피트 박스에 먼저 들어가 주세요.")
        return self._pit_visit

    def pit_tyres(self, body, now):
        compound = body.get("compound") if isinstance(body, dict) else None
        key = f"tyre_{compound}" if compound in ("soft", "medium", "hard") else None
        if key is None:
            raise ApiError(400, "bad_compound", "compound 는 soft, medium, hard 중 하나입니다.")
        visit = self._pit_request(body)
        if visit.get("compound") is not None:
            if visit["compound"] != compound:
                raise ApiError(409, "pit_already_fitted", "이 피트 방문에서는 이미 타이어를 교체했습니다.")
            return 200, {"ok": True, "fitted": compound, "visit_id": visit["id"], **self.shop_view()}
        if visit["id"] in self._pit_history:
            raise ApiError(409, "pit_visit_complete", "이미 종료한 피트 방문입니다.")
        if self.owned[key] < 1:
            raise ApiError(409, "no_tyres", "그 타이어 세트가 없습니다. 상점에서 먼저 사 주세요.")
        self.owned[key] -= 1
        visit["compound"] = compound
        visit["fitted_at"] = now
        self.compound = compound
        return 200, {"ok": True, "fitted": compound, "visit_id": visit["id"], **self.shop_view()}

    def pit_complete(self, body, now):
        visit = self._pit_request(body)
        if visit["id"] in self._pit_history:
            return 200, {"ok": True, "counted": visit["compound"] is not None,
                         "visit_id": visit["id"], "pit": self.pit_view(now)}
        fitted = visit.get("fitted_at")
        if fitted is None:
            if self.pit_stops < self.required_pit_stops:
                raise ApiError(409, "pit_change_required", "의무 피트는 새 타이어로 교체해야 인정됩니다.")
        elif now - fitted < PIT_SERVICE_S:
            wait_ms = max(1, int((PIT_SERVICE_S - (now - fitted)) * 1000) + 1)
            raise ApiError(409, "pit_service_pending", "타이어 교체 작업 중입니다.", {"retry_after_ms": wait_ms})
        if fitted is not None:
            self.pit_stops += 1
        self._pit_history[visit["id"]] = dict(visit)
        self._pit_visit = None
        return 200, {"ok": True, "counted": fitted is not None,
                     "visit_id": visit["id"], "pit": self.pit_view(now)}

    def lap(self, body, now):
        if not isinstance(body, dict):
            raise ApiError(400, "bad_body", "JSON 본문이 필요합니다.")
        lap, lap_ms = body.get("lap"), body.get("lap_ms")
        if not isinstance(lap, int) or isinstance(lap, bool) or not 1 <= lap <= LAPS:
            raise ApiError(400, "bad_lap", f"lap 은 1~{LAPS} 입니다.")
        if not isinstance(lap_ms, int) or isinstance(lap_ms, bool) or lap_ms <= 0:
            raise ApiError(400, "bad_lap_ms", "lap_ms 는 양의 정수입니다.")
        trap = body.get("trap_kmh", 0)
        if not isinstance(trap, (int, float)) or isinstance(trap, bool) or not 0 <= trap <= 99_999:
            raise ApiError(400, "bad_trap", "trap_kmh 는 0~99999 입니다.")
        clean = body.get("clean", True) is True
        signature = (lap_ms, float(trap), clean)
        receipt = self._lap_receipts.get(lap)
        if receipt and receipt["signature"] == signature:
            return 200, dict(receipt["response"])
        # 취약점 V1: 화면이 잰 lap_ms 를 검증 없이 그대로 기록한다 (CWE-602)
        self.laps[lap] = lap_ms
        if lap_ms < FORGED_LAP_MS:
            self.award("V1", now)
        self.trap_kmh = max(self.trap_kmh, round(float(trap), 1))
        # 완주 랭킹은 "해킹 없이 달린 레이스" 부문이라 V1 과 다른 잣대로 거른다. V1 임계값을
        # 그대로 쓰면 위조 판정선 바로 위에서 보드 1위가 되는 구간이 열린다.
        # 누적 랩타임을 출발 이후 실제 시간과 비교한다. 직전 응답 유실과 재전송 지연이
        # 다음 정상 랩을 부정 주행으로 바꾸면 안 된다. 같은 요청은 위의 영수증을 재사용하고,
        # 이미 제출한 랩의 값을 바꾼 경우에는 완주 랭킹에 넣지 않는다.
        wall_ms = max(0, int((now - self.go_at) * 1000))
        self._lap_wall_at = now
        claimed_ms = sum(self.laps.get(n, 0) for n in range(1, lap + 1))
        plausible = lap_ms >= CLEAN_FLOOR_MS and claimed_ms <= wall_ms + LAP_WALL_SLACK_MS
        honest = clean and plausible and receipt is None and not (RACE_TAINT & set(self.found))
        if honest:
            self.honest_laps[lap] = lap_ms
        else:
            self.honest_laps.pop(lap, None)  # 같은 랩을 위조값으로 다시 보내면 정직한 기록도 잃는다
        if honest and (self.best_clean_ms is None or lap_ms < self.best_clean_ms):
            self.best_clean_ms = lap_ms
        best = min(self.laps.values())
        field_best = min((r["best_ms"] for r in self.ai if r["car"] not in self.dsq), default=None)
        response = {"accepted": True, "lap": lap, "lap_ms": lap_ms, "best_ms": best,
                    "fastest_lap": field_best is None or best < field_best, "laps_recorded": sorted(self.laps)}
        self._lap_receipts[lap] = {"signature": signature, "response": dict(response)}
        return 200, response

    def protest(self, claims, body):
        if not isinstance(body, dict):
            raise ApiError(400, "bad_body", "JSON 본문이 필요합니다.")
        car = body.get("car")
        target = next((r for r in self.ai if r["car"] == car), None)
        if target is None:
            raise ApiError(400, "no_car", "그런 차 번호는 없습니다.")
        reason = body.get("reason") or ""
        if not isinstance(reason, str) or len(reason) > 120:
            raise ApiError(400, "bad_reason", "사유는 120자 이하입니다.")
        self.protests = getattr(self, "protests", 0) + 1
        return 200, {"protest_id": 1000 + self.protests, "status": "received", "car": car,
                     "message": f"{car}번 {target['code']} 에 대한 이의 제기를 받았습니다. 스튜어드가 검토합니다.",
                     "review": {"by": "race_control", "via": "POST /api/v1/race-control/penalties",
                                "requester": claims.get("sub"), "requester_role": claims.get("role")}}

    def penalty(self, claims, alg, body, now):
        if claims.get("role") != "race_control":
            raise ApiError(403, "forbidden",
                           f"레이스 컨트롤 권한이 필요합니다 (role=race_control). 지금 토큰의 role: {str(claims.get('role'))[:30]}")
        if not isinstance(body, dict):
            raise ApiError(400, "bad_body", "JSON 본문이 필요합니다.")
        car = body.get("car")
        target = next((r for r in self.ai if r["car"] == car), None)
        if target is None:
            raise ApiError(400, "no_car", "그런 차 번호는 없습니다. (상대 차만 가능)")
        action = body.get("action")
        if action == "time_penalty":
            sec = body.get("seconds", 10)
            if not isinstance(sec, int) or isinstance(sec, bool) or not 5 <= sec <= 60:
                raise ApiError(400, "bad_seconds", "seconds 는 5~60 입니다.")
            self.penalties[car] = self.penalties.get(car, 0) + sec
            text = f"{car}번 {target['code']} · {sec}초 페널티"
        elif action == "black_flag":
            self.dsq.add(car)
            text = f"{car}번 {target['code']} · 블랙 플래그 (실격)"
        else:
            raise ApiError(400, "bad_action", "action 은 time_penalty 또는 black_flag 입니다.")
        self._rc(text)
        self._event({"type": "race_control", "action": action, "car": car, "text": text,
                     "seconds": self.penalties.get(car, 0)})
        if alg != "HS256":
            self.award("V6", now)
        return 200, {"ok": True, "message": text, "issued_by": claims.get("sub")}

    def database(self):
        if self.db is not None:
            return self.db
        db = sqlite3.connect(":memory:", check_same_thread=False)
        db.executescript("""
            CREATE TABLE drivers (pos INTEGER, car INTEGER, driver TEXT, team TEXT, best_ms INTEGER, hidden INTEGER);
            CREATE TABLE race_control_notes (id INTEGER PRIMARY KEY, author TEXT, note TEXT);
            CREATE TABLE team_secrets (team INTEGER, engine_map TEXT, power_kw INTEGER, drs TEXT, note TEXT);
        """)
        db.executemany("INSERT INTO race_control_notes (author, note) VALUES (?, ?)", RC_NOTES)
        db.executemany("INSERT INTO team_secrets VALUES (?, ?, ?, ?, ?)", TEAM_SECRETS)
        db.executemany("INSERT INTO drivers VALUES (?, ?, ?, ?, ?, 1)", HIDDEN_DRIVERS)
        for limit, value in ((sqlite3.SQLITE_LIMIT_LENGTH, 20_000), (sqlite3.SQLITE_LIMIT_SQL_LENGTH, 4_000),
                             (sqlite3.SQLITE_LIMIT_COMPOUND_SELECT, 8), (sqlite3.SQLITE_LIMIT_EXPR_DEPTH, 60),
                             (sqlite3.SQLITE_LIMIT_ATTACHED, 0), (sqlite3.SQLITE_LIMIT_FUNCTION_ARG, 8),
                             (sqlite3.SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 300), (sqlite3.SQLITE_LIMIT_VDBE_OP, 25_000)):
            db.setlimit(limit, value)
        self.db = db
        return db

    def _refresh_drivers(self, db):
        rows = [(r["car"], r["driver"], r["name"], r["best_ms"]) for r in self.ai if r["car"] not in self.dsq]
        rows.append((ME_CAR, self.driver, "N1TRO", min(self.laps.values()) if self.laps else None))
        rows.sort(key=lambda r: (r[3] is None, r[3] or 0))
        db.execute("DELETE FROM drivers WHERE hidden = 0")
        db.executemany("INSERT INTO drivers VALUES (?, ?, ?, ?, ?, 0)",
                       [(pos, car, drv, team, best) for pos, (car, drv, team, best) in enumerate(rows, start=1)])

    def standings(self, q, now):
        """라이브 타이밍 검색. 레드팀 체인의 유일한 입구다.

        예전에는 세션 메모리 SQLite 를 여기서 직접 쿼리했다. 지금은 부스 랩(lab/)의
        PostgreSQL 검색 API 로 그대로 넘긴다. 1단계부터 4단계까지 전부 이 한 경로를 탄다.
        """
        if not isinstance(q, str) or len(q) > LAB.MAX_Q:
            raise ApiError(400, "bad_query", f"검색어는 {LAB.MAX_Q}자 이하입니다.")
        if self.chain is None:
            raise ApiError(409, "not_started", "준비 완료를 눌러 주세요.")
        res = LAB.search(q)
        if res.get("lab_error"):
            self.lab_error = res["lab_error"]
            if self.lab_down_since is None:
                self.lab_down_since = now
            raise ApiError(503, "lab_unreachable",
                           "타이밍 백엔드에 닿지 못했습니다. 운영진을 불러 주세요.",
                           {"lab_error": res["lab_error"]})
        self.lab_error = None
        self.lab_down_since = None
        self._stage_events(self.chain.observe(res, now, query=q), now)
        rows = res.get("rows") or []
        return 200, {"columns": res.get("columns") or [], "rows": rows, "count": len(rows),
                     "query": res.get("query"), "db_error": res.get("db_error"),
                     "statements": res.get("statements"),
                     "chain": self.chain.board(now)}

    def shell(self, body, now):
        """셸 탭. 2단계를 통과하면 열리고, 명령을 2단계 구문으로 감싸 보낸다."""
        if self.chain is None:
            raise ApiError(409, "not_started", "준비 완료를 눌러 주세요.")
        cmd = (body or {}).get("cmd")
        if not isinstance(cmd, str) or not cmd.strip():
            raise ApiError(400, "bad_command", "실행할 명령을 적어 주세요.")
        if len(cmd) > 400:
            raise ApiError(400, "bad_command", "명령은 400자 이하입니다.")
        if "S2" not in self.chain.found:
            raise ApiError(409, "shell_locked", "2단계를 먼저 통과해야 셸이 열립니다.")
        res = LAB.search(LAB.shell_payload(cmd.strip()))
        if res.get("lab_error"):
            self.lab_error = res["lab_error"]
            if self.lab_down_since is None:
                self.lab_down_since = now
            raise ApiError(503, "lab_unreachable", "랩에 닿지 못했습니다. 운영진을 불러 주세요.",
                           {"lab_error": res["lab_error"]})
        self.lab_error = None
        self.lab_down_since = None
        self._stage_events(self.chain.observe(res, now, query=cmd), now)
        return 200, {"cmd": cmd.strip(), "lines": LAB.shell_lines(res),
                     "db_error": res.get("db_error"), "chain": self.chain.board(now)}

    def submit_flag(self, body, now):
        """설계도(flag) 제출. 맞으면 4단계를 인정하고 회수 시각을 남긴다.

        자동 판정이 놓치는 경로(파일로 받아 두기, 다른 포맷으로 출력하기 등)로 꺼낸 사람을
        위한 입구다.
        """
        if self.chain is None:
            raise ApiError(409, "not_started", "준비 완료를 눌러 주세요.")
        raw = body.get("flag") if isinstance(body, dict) else None
        if not isinstance(raw, str) or not raw.strip():
            raise ApiError(400, "bad_flag", 'flag 에 설계도 문자열을 담아 보내 주세요. {"flag": "TEAM_N1TRO{...}"}')
        guess = raw.strip()
        if len(guess) > 300:
            raise ApiError(400, "bad_flag", "설계도 문자열은 300자 이하입니다.")
        if not all(sid in self.chain.found for sid in LAB.STAGE_ORDER[:3]):
            raise ApiError(409, "flag_locked", "같은 판에서 3단계를 먼저 통과해야 제출할 수 있습니다.")
        want = self.lab_flag or ""
        if not want:
            raise ApiError(409, "no_flag", "이 판은 타이밍 백엔드 없이 출발해서 제출을 받을 수 없어요. 운영진을 불러 주세요.")
        self.flag_tries += 1
        if not hmac.compare_digest(guess.encode("utf-8"), want.encode("utf-8")):
            return 200, {"accepted": False, "tries": self.flag_tries,
                         "detail": "그 문자열이 아닙니다. 사내 설계 서버가 내려 준 값을 그대로 보내세요.",
                         "chain": self.chain.board(now)}
        first = self.flag_ms is None
        self._stage_events(self.chain.credit("S4", now), now, via="submit")
        self._note_flag(now, "submit")  # 자동 판정이 먼저 찍었으면 그 시각을 그대로 둔다
        return 200, {"accepted": True, "first": first, "flag_ms": self.flag_ms, "via": self.flag_via,
                     "tries": self.flag_tries, "points": self.points(), "chain": self.chain.board(now)}

    def close(self):
        if self.db is not None:
            self.db.close()
            self.db = None
