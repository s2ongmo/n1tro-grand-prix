@echo off
chcp 65001 >nul
cd /d "%~dp0"
title N1TRO GP 서버
echo.
echo   N1TRO GP 해킹 레이스 서버
echo.
echo   부스 화면    http://localhost:8079/booth
echo   타이밍 타워  http://localhost:8079/tower
echo.
echo   이 검은 창을 닫으면 서버가 꺼집니다. 게임하는 동안 열어 두세요.
echo.
where py >nul 2>nul && goto run_py
where python >nul 2>nul && goto run_python
echo   Python 이 없어요. python.org 에서 설치할 때 "Add python.exe to PATH" 를 체크해 주세요.
goto end
:run_py
py -3 server.py
goto end
:run_python
python server.py
:end
echo.
pause
