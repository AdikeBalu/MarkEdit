@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Python 3 is not installed or not in PATH.
    pause
    exit /b 1
)

python -c "import webview" >nul 2>nul
if errorlevel 1 (
    echo Installing pywebview ^(lightweight WebView2 wrapper, ~1 MB^)...
    python -m pip install --upgrade -r requirements.txt
    if errorlevel 1 (
        echo [ERROR] Failed to install pywebview.
        pause
        exit /b 1
    )
)

start "" pythonw markedit_app.py %*
