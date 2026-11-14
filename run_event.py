"""Start both servers after checking the prepared lab. Ctrl+C stops both."""
import os, subprocess, sys, time
from pathlib import Path
import lab_link
ROOT=Path(__file__).resolve().parent
def main():
    if not lab_link.lab_health()['ok']:
        print('먼저 python3 -I lab/reset.py --build 로 랩을 준비하세요.')
        return 1
    env=dict(os.environ,LAB_RESET='0')
    children=[]
    try:
        for file in ('ranking_server.py','server.py'):
            children.append(subprocess.Popen([sys.executable,str(ROOT/file)],cwd=ROOT,env=env))
            time.sleep(.5)
        print('게임 http://localhost:8079/ | 랭킹 http://localhost:8079/ranking | 종료 Ctrl+C',flush=True)
        while all(p.poll() is None for p in children): time.sleep(.5)
        return 1
    except KeyboardInterrupt:
        return 0
    finally:
        for p in children:
            if p.poll() is None: p.terminate()
        for p in children: p.wait()
if __name__=='__main__': sys.exit(main())

