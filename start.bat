@echo off
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
cd /d "%~dp0"
echo ========================================
echo   Doom II Web - تشغيل الخادم المحلي
echo ========================================
echo.
where python >nul 2>nul
if %errorlevel%==0 (
    python server.py
    goto :end
)
where py >nul 2>nul
if %errorlevel%==0 (
    py server.py
    goto :end
)
echo [خطأ] لم يتم العثور على Python.
echo ثبّت Python من https://www.python.org/downloads/
echo أو شغّل الخادم بأمر: npx serve . ثم افتح http://localhost:3000
:end
pause
