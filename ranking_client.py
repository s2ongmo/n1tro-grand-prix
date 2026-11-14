"""Durable, signed delivery of server-measured finish times."""
import hashlib, hmac, json, os, secrets, sqlite3, threading, time, urllib.request
from pathlib import Path
ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
DATA.mkdir(exist_ok=True)
KEY_FILE = DATA / 'ranking.key'
try:
    with KEY_FILE.open('x') as f:
        f.write(secrets.token_hex(32))
except FileExistsError:
    pass
KEY = os.environ.get('RANKING_KEY', KEY_FILE.read_text().strip()).encode()
URL = os.environ.get('RANKING_URL', 'http://127.0.0.1:8080')
def db():
    c = sqlite3.connect(DATA / 'ranking-outbox.sqlite', timeout=15)
    c.execute('CREATE TABLE IF NOT EXISTS pending (id TEXT PRIMARY KEY, body TEXT NOT NULL)')
    return c
def record(sid, name, elapsed):
    body = json.dumps(dict(id=sid, name=name, elapsed_ms=max(1, round(elapsed*1000)), finished_at=int(time.time())), ensure_ascii=False)
    with db() as c:
        c.execute('INSERT OR IGNORE INTO pending VALUES (?, ?)', (sid, body))
def deliver():
    while True:
        try:
            with db() as c:
                rows = c.execute('SELECT id,body FROM pending').fetchall()
            for sid, body in rows:
                raw = body.encode()
                req = urllib.request.Request(URL+'/api/record', data=raw, headers={'Content-Type':'application/json','X-Signature':hmac.new(KEY,raw,hashlib.sha256).hexdigest()})
                with urllib.request.urlopen(req,timeout=3) as r:
                    if r.status != 200: continue
                with db() as c:
                    c.execute('DELETE FROM pending WHERE id=?',(sid,))
        except Exception:
            pass
        time.sleep(3)
threading.Thread(target=deliver,daemon=True).start()
