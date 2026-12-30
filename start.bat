@echo off
setlocal enabledelayedexpansion
title Voxen Launcher

set "ROOT=%~dp0"
set "VENV_PY=%ROOT%.venv\Scripts\python.exe"
set "PY_CMD="

echo [Voxen] Starting...

where npm >nul 2>nul
if errorlevel 1 (
	echo [Voxen] ERROR: npm is not available in PATH.
	echo [Voxen] Install Node.js, then run this script again.
	pause
	exit /b 1
)

if exist "%VENV_PY%" (
	set PY_CMD="%VENV_PY%"
) else (
	where py >nul 2>nul
	if not errorlevel 1 (
		set "PY_CMD=py -3"
	) else (
		where python >nul 2>nul
		if not errorlevel 1 (
			set "PY_CMD=python"
		) else (
			echo [Voxen] ERROR: Python was not found.
			pause
			exit /b 1
		)
	)
)

echo [Voxen] Using Python: !PY_CMD!

if not exist "%ROOT%frontend\node_modules" (
	echo [Voxen] Installing frontend dependencies...
	pushd "%ROOT%frontend"
	call npm install
	if errorlevel 1 (
		popd
		echo [Voxen] ERROR: npm install failed.
		pause
		exit /b 1
	)
	popd
)

echo [Voxen] Checking backend dependencies...
pushd "%ROOT%"
call !PY_CMD! -c "import fastapi, uvicorn, dotenv, pymongo, cv2, torch, transformers, groq, twilio, websocket" >nul 2>nul
if errorlevel 1 (
	echo [Voxen] Installing backend dependencies...
	call !PY_CMD! -m pip install -r requirements.txt
	if errorlevel 1 (
		popd
		echo [Voxen] ERROR: installing the backend dependencies failed.
		pause
		exit /b 1
	)
)

echo [Voxen] Starting backend on http://localhost:8000 ...
start "Voxen API :8000" cmd /k "!PY_CMD! -m uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload"
popd

timeout /t 2 /nobreak >nul

echo [Voxen] Starting frontend...
cd /d "%ROOT%frontend"
call npm run dev
