"""Separate password-protected timing board. Standard library only."""
import hashlib, hmac, json, os, secrets, sqlite3, time, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.cookies import SimpleCookie
from pathlib import Path
ROOT = Path(__file__).resolve().parent
DATA = ROOT/'data'
DATA.mkdir(exist_ok=True)
KEY_FILE = DATA/'ranking.key'
try:
    with KEY_FILE.open('x') as f: f.write(secrets.token_hex(32))
except FileExistsError: pass
KEY = os.environ.get('RANKING_KEY', KEY_FILE.read_text().strip()).encode()
PASSWORD = os.environ.get('RANKING_PASSWORD','slxmfh1!')
SESSIONS = {}
ATTEMPTS = {}
LOCK = threading.Lock()
def database():
    c=sqlite3.connect(DATA/'ranking.sqlite',timeout=15)
    c.row_factory=sqlite3.Row
    c.execute('CREATE TABLE IF NOT EXISTS finishes (id TEXT PRIMARY KEY,name TEXT NOT NULL,elapsed_ms INTEGER NOT NULL,finished_at INTEGER NOT NULL)')
    return c
class Handler(BaseHTTPRequestHandler):
    def send(self, code, body, mime='application/json', cookie=None):
        raw=(json.dumps(body,ensure_ascii=False) if mime=='application/json' else body).encode()
        self.send_response(code)
        self.send_header('Content-Type',mime+'; charset=utf-8')
        self.send_header('Content-Length',str(len(raw)))
        self.send_header('Cache-Control','no-store')
        self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self'; frame-ancestors 'none'; base-uri 'none'")
        if cookie: self.send_header('Set-Cookie',cookie)
        self.end_headers(); self.wfile.write(raw)
    def authenticated(self):
        try:
            c=SimpleCookie(self.headers.get('Cookie','')); token=c['n1rank'].value
            with LOCK: return SESSIONS.get(token,0)>time.time()
        except Exception: return False
    def do_GET(self):
        self.path = self.path[len('/ranking'):] or '/' if self.path == '/ranking' or self.path.startswith('/ranking/') else self.path
        if self.path=='/api/board':
            if not self.authenticated(): return self.send(401,{'error':'login_required'})
            with database() as c:
                rows=c.execute('SELECT name, MIN(elapsed_ms) elapsed_ms, COUNT(*) attempts FROM finishes GROUP BY name ORDER BY elapsed_ms,name LIMIT 100').fetchall()
                total=c.execute('SELECT COUNT(*) FROM finishes').fetchone()[0]
            return self.send(200,{'rows':[dict(r) for r in rows],'finishes':total})
        files={'/':('ranking.html','text/html'),'/ranking.css':('ranking.css','text/css'),'/ranking.js':('ranking.js','text/javascript')}
        if self.path not in files: return self.send(404,{})
        file,mime=files[self.path]; self.send(200,(ROOT/'ranking_public'/file).read_text(encoding='utf-8'),mime)
    def do_POST(self):
        self.path = self.path[len('/ranking'):] or '/' if self.path == '/ranking' or self.path.startswith('/ranking/') else self.path
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=4096: return self.send(400,{})
            raw=self.rfile.read(size); b=json.loads(raw)
            if not isinstance(b,dict): return self.send(400,{})
        except Exception: return self.send(400,{})
        if self.path=='/api/login':
            ip=self.client_address[0]; now=time.time()
            with LOCK:
                ATTEMPTS[ip]=[t for t in ATTEMPTS.get(ip,[]) if now-t<60]
                if len(ATTEMPTS[ip])>=10: return self.send(429,{'error':'1분 후 다시 시도하세요.'})
                ATTEMPTS[ip].append(now)
            if not hmac.compare_digest(str(b.get('password','')).encode(),PASSWORD.encode()): return self.send(401,{'error':'비밀번호를 확인하세요.'})
            token=secrets.token_urlsafe(32)
            with LOCK:
                for k in list(SESSIONS):
                    if SESSIONS[k]<now: del SESSIONS[k]
                SESSIONS[token]=now+28800
            return self.send(200,{'ok':True},cookie='n1rank='+token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800')
        if self.path=='/api/logout':
            if self.authenticated():
                c=SimpleCookie(self.headers.get('Cookie',''))
                with LOCK: SESSIONS.pop(c['n1rank'].value,None)
            return self.send(200,{'ok':True},cookie='n1rank=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0')
        if self.path!='/api/record': return self.send(404,{})
        sig=hmac.new(KEY,raw,hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig,self.headers.get('X-Signature','')): return self.send(403,{})
        if (not isinstance(b.get('name'),str) or not 1<=len(b['name'])<=40 or not isinstance(b.get('id'),str) or not 1<=len(b['id'])<=128 or type(b.get('elapsed_ms')) is not int or not 0<b['elapsed_ms']<86400000 or type(b.get('finished_at')) is not int): return self.send(400,{})
        with database() as c: c.execute('INSERT OR IGNORE INTO finishes VALUES (?,?,?,?)',(b['id'],b['name'],b['elapsed_ms'],b['finished_at']))
        self.send(200,{'ok':True})
if __name__=='__main__':
    host=os.environ.get('RANKING_HOST','127.0.0.1'); port=int(os.environ.get('RANKING_PORT','8080'))
    print(f'N1TRO FLAG GRAND PRIX: http://{host}:{port}',flush=True)
    ThreadingHTTPServer((host,port),Handler).serve_forever()


