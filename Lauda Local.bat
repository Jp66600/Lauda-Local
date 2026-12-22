@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" goto preparar
if not exist "dist\electron\main.js" goto preparar
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0
:preparar
echo.
echo  Prepare o aplicativo Electron nesta pasta:
echo.
echo     npm ci
echo     npm run build
echo     npm start
echo.
pause
exit /b 1
