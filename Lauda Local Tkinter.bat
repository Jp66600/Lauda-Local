@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist ".venv\Scripts\pythonw.exe" (
    start "" ".venv\Scripts\pythonw.exe" -m lauda.desktop
    exit /b 0
)
echo  O ambiente Python nao esta instalado nesta pasta.
pause
exit /b 1
