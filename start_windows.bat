@echo off
setlocal EnableDelayedExpansion
title Memory Machine — Local Photo Curation Studio

cd /d "%~dp0"

echo ============================================================================
echo   MEMORY MACHINE  ^|  100%% Local, Read-Only Photo Curation ^& Print Studio
echo ============================================================================
echo.

:: 1. Verify Python is installed
where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
    echo [ERROR] Python 3.10+ was not found on your PATH.
    echo Please install Python from https://www.python.org/downloads/ and check "Add Python to PATH".
    pause
    exit /b 1
)

:: 2. Create virtual environment if missing
if not exist ".venv\Scripts\python.exe" (
    echo [1/4] Creating local Python virtual environment ^(.venv^)...
    python -m venv .venv
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] Failed to create Python virtual environment.
        pause
        exit /b 1
    )
)

:: 3. Install / verify Python dependencies
if not exist ".venv\.deps_installed" (
    echo [2/4] Installing local photo engine packages ^(FastAPI, Pillow, rawpy, ExifRead, imagehash^)...
    ".venv\Scripts\python.exe" -m pip install --upgrade pip >nul
    ".venv\Scripts\python.exe" -m pip install -r backend\requirements.txt
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] Failed to install backend Python dependencies.
        pause
        exit /b 1
    )
    echo ok > ".venv\.deps_installed"
) else (
    echo [2/4] Python photo engine ready.
)

:: 4. Generate sample photo backlog on first run if sample_photos is empty
if not exist "sample_photos" (
    echo [2.5/4] Generating sample camera roll backlog for optional demo...
    ".venv\Scripts\python.exe" scripts\generate_demo_backlog.py
)

:: 5. Build frontend bundle if dist\index.html is missing (or install node deps)
if not exist "frontend\dist\index.html" (
    where npm.cmd >nul 2>nul
    if %ERRORLEVEL% NEQ 0 (
        echo [ERROR] Node.js / npm was not found on PATH to build the frontend UI.
        echo Install Node.js 20+ from https://nodejs.org/ and re-run start_windows.bat.
        pause
        exit /b 1
    )
    echo [3/4] Installing frontend packages and building UI...
    pushd frontend
    if not exist "node_modules" (
        call npm.cmd install
        if !ERRORLEVEL! NEQ 0 (
            popd
            echo [ERROR] npm install failed.
            pause
            exit /b 1
        )
    )
    call npm.cmd run build
    if !ERRORLEVEL! NEQ 0 (
        popd
        echo [ERROR] Frontend build failed.
        pause
        exit /b 1
    )
    popd
) else (
    echo [3/4] Editorial UI bundle ready.
)

:: 6. Launch local server and open default browser
set "APP_URL=http://127.0.0.1:8000"
echo [4/4] Starting Memory Machine locally at %APP_URL%
echo       ^(100%% offline — your original photo folders are strictly READ-ONLY^)
echo.
echo Press Ctrl+C in this window anytime to stop Memory Machine. Your session auto-saves.
echo.

start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process '%APP_URL%'"
".venv\Scripts\python.exe" -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
pause
