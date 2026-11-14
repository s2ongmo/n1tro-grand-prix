import hashlib, hmac, json, os, subprocess, sys, tempfile, time, unittest, urllib.request, urllib.error, http.cookiejar, shutil
from pathlib import Path
ROOT=Path(__file__).resolve().parent
class Extensions(unittest.TestCase):
    def test_ranking_through_game_port(self):
        import socket
        def free_port():
            with socket.socket() as s:
                s.bind(('127.0.0.1',0))
                return s.getsockname()[1]
        rank_port, game_port = free_port(), free_port()
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp)
            shutil.copy(ROOT/'ranking_server.py',p)
            shutil.copytree(ROOT/'ranking_public',p/'ranking_public')
            env=dict(os.environ,RANKING_PORT=str(rank_port),RANKING_URL=f'http://127.0.0.1:{rank_port}',PORT=str(game_port),LAB_RESET='0')
            ranking=subprocess.Popen([sys.executable,str(p/'ranking_server.py')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            game=subprocess.Popen([sys.executable,str(ROOT/'server.py')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            try:
                base=f'http://127.0.0.1:{game_port}/ranking'
                for _ in range(50):
                    try:
                        with urllib.request.urlopen(base,timeout=.3) as r:
                            self.assertIn(b'RACE CONTROL ACCESS',r.read())
                        break
                    except (urllib.error.URLError,TimeoutError): time.sleep(.1)
                else: self.fail('game-port ranking proxy did not start')
                jar=http.cookiejar.CookieJar(); client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
                raw=b'{"password":"slxmfh1!"}'
                with client.open(urllib.request.Request(base+'/api/login',data=raw,headers={'Content-Type':'application/json'})) as r:
                    self.assertEqual(r.status,200)
                with client.open(base+'/api/board') as r:
                    self.assertIn(b'rows',r.read())
                with client.open(base+'/ranking.js') as r:
                    self.assertIn(b'/ranking/api/board',r.read())
            finally:
                for proc in (game,ranking):
                    proc.terminate(); proc.wait()
    def test_ranking_auth_persistence_and_idempotency(self):
        import socket
        with socket.socket() as s:
            s.bind(('127.0.0.1',0)); port=s.getsockname()[1]
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp); shutil.copy(ROOT/'ranking_server.py',p); shutil.copytree(ROOT/'ranking_public',p/'ranking_public')
            env=dict(os.environ,RANKING_KEY='test-key',RANKING_PORT=str(port))
            def start():
                proc=subprocess.Popen([sys.executable,str(p/'ranking_server.py')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
                for _ in range(50):
                    try: urllib.request.urlopen(base,timeout=.2).close(); return proc
                    except Exception: time.sleep(.1)
                proc.terminate(); self.fail('server did not start')
            base=f'http://127.0.0.1:{port}'
            jar=http.cookiejar.CookieJar(); client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
            def req(path,body=None,signed=False):
                raw=json.dumps(body).encode() if body is not None else None
                headers={'Content-Type':'application/json'}
                if signed: headers['X-Signature']=hmac.new(b'test-key',raw,hashlib.sha256).hexdigest()
                try:
                    with client.open(urllib.request.Request(base+path,data=raw,headers=headers)) as r: return r.status,json.loads(r.read())
                except urllib.error.HTTPError as e: return e.code,{}
            proc=start()
            try:
                self.assertEqual(req('/api/board')[0],401)
                self.assertEqual(req('/api/login',{'password':'bad'})[0],401)
                self.assertEqual(req('/api/login',{'password':'slxmfh1!'})[0],200)
                row=dict(id='one',name='<img src=x>',elapsed_ms=12000,finished_at=100)
                self.assertEqual(req('/api/record',row)[0],403)
                self.assertEqual(req('/api/record',row,True)[0],200)
                req('/api/record',row,True)
                row.update(id='two',elapsed_ms=9000); req('/api/record',row,True)
                board=req('/api/board')[1]
                self.assertEqual(board['finishes'],2); self.assertEqual(board['rows'][0]['elapsed_ms'],9000)
                req('/api/logout',{}); self.assertEqual(req('/api/board')[0],401)
                proc.terminate(); proc.wait(); proc=start()
                req('/api/login',{'password':'slxmfh1!'})
                self.assertEqual(req('/api/board')[1]['finishes'],2)
            finally: proc.terminate(); proc.wait()
    def test_receipt_and_server_clock(self):
        os.environ['LAB_RESET']='0'
        import game
        from unittest.mock import patch
        s=object.__new__(game.Session)
        s.rank_recorded=False; s.lab_flag='TEAM_N1TRO{test}'; s._lab_reset={'design_token':'token'}
        s.sid='s'; s.driver='driver'; s.created=10
        with patch('ranking_client.record') as record:
            s.record_finish({'rows':[[s.lab_flag]]},15); record.assert_not_called()
            receipt=hmac.new(b'token',s.lab_flag.encode(),hashlib.sha256).hexdigest()
            res={'rows':[[json.dumps({'flag':s.lab_flag,'receipt':receipt})]]}
            s.record_finish(res,22); s.record_finish(res,30)
            record.assert_called_once_with('s','driver',12)
if __name__=='__main__': unittest.main()
