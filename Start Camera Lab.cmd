@echo off
setlocal
cd /d "%~dp0"
set "PAGE=tracking.html"
set "MODE="
if "%~1"=="--clips" (
  set "PAGE=camera.html"
  set "MODE=--clips"
)
if "%~1"=="--live" (
  set "PAGE=live.html"
  set "MODE=--live"
)
set "RUNTIME=%LOCALAPPDATA%\FlowPilotLab\runtime"
set "PYTHON=%RUNTIME%\Scripts\python.exe"
if not exist "%PYTHON%" (
  echo Setting up AutoPilot for Python 3.10 ...
  py -3.10 -m venv "%RUNTIME%"
  if errorlevel 1 goto failed
)
"%PYTHON%" -c "import cv2,numpy,flask" >nul 2>&1
if errorlevel 1 (
  "%PYTHON%" -m pip install --disable-pip-version-check -r backend\requirements.txt
  if errorlevel 1 goto failed
)
"%PYTHON%" -c "from urllib.request import urlopen; import json,webbrowser; assert json.load(urlopen('http://127.0.0.1:5077/api/status',timeout=5))['ready']; webbrowser.open('http://127.0.0.1:5077/%PAGE%')" 2>nul
if not errorlevel 1 exit /b 0
echo Keep this window open during camera analysis. Press Ctrl+C to stop.
"%PYTHON%" -m backend.server --open %MODE%
if not errorlevel 1 exit /b 0
:failed
echo Cannot start the camera lab. Check Python 3.10 and the local models folder.
pause
exit /b 1

