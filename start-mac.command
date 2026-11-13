#!/bin/sh
cd "$(dirname "$0")" || exit 1
echo "부스 화면: http://localhost:8079/booth   타이밍 타워: http://localhost:8079/tower"
python3 server.py
