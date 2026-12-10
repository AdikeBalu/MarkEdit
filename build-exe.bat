@echo off
setlocal
cd /d "%~dp0"
title MarkEdit — Build Standalone Windows EXE

echo ================================================
echo   MarkEdit Standalone Windows EXE Builder
echo ================================================
echo.

python -m pip install --upgrade pywebview pyinstaller
if errorlevel 1 (
    echo [ERROR] Failed to install dependencies.
    pause
    exit /b 1
)

echo Building MarkEdit.exe...
python -m PyInstaller ^
  --noconfirm ^
  --clean ^
  --windowed ^
  --onedir ^
  --distpath build_exe ^
  --name MarkEdit ^
  --icon "assets\icon.ico" ^
  --add-data "dist;dist" ^
  --add-data "assets;assets" ^
  markedit_app.py

if errorlevel 1 (
    echo [ERROR] PyInstaller build failed.
    pause
    exit /b 1
)

echo.
echo ================================================
echo   Build complete!
echo   App folder: build_exe\MarkEdit\MarkEdit.exe
echo ================================================
if exist "build_exe\MarkEdit" (
    explorer "build_exe\MarkEdit"
)
pause
