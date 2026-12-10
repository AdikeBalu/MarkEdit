@echo off
setlocal
cd /d "%~dp0"

set "APP_DIR=%~dp0"
set "PY_SCRIPT=%APP_DIR%markedit_app.py"

for /f "delims=" %%i in ('where pythonw 2^>nul') do (
    set "PYTHONW=%%i"
    goto :found_py
)

echo [ERROR] pythonw.exe not found in PATH.
pause
exit /b 1

:found_py
echo Registering .md and .markdown file associations for current user...

reg add "HKCU\Software\Classes\.md" /ve /d "MarkEdit.Markdown" /f >nul
reg add "HKCU\Software\Classes\.markdown" /ve /d "MarkEdit.Markdown" /f >nul
reg add "HKCU\Software\Classes\MarkEdit.Markdown" /ve /d "Markdown Document" /f >nul
reg add "HKCU\Software\Classes\MarkEdit.Markdown\DefaultIcon" /ve /d "\"%APP_DIR%assets\icon.ico\",0" /f >nul
reg add "HKCU\Software\Classes\MarkEdit.Markdown\shell\open\command" /ve /d "\"%PYTHONW%\" \"%PY_SCRIPT%\" \"%%1\"" /f >nul

echo Done! Double-clicking .md or .markdown files will now open them in MarkEdit.
pause
