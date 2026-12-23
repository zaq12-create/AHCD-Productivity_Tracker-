@echo off
rem The trial on a Windows PC. Double-click for the menu, or type: ahcd-windows.cmd status
rem It runs server/ahcd inside the Ubuntu that Windows installs with: wsl --install -d Ubuntu
setlocal
cd /d "%~dp0.."
set "run=wsl.exe -d Ubuntu -u root -- bash server/ahcd"
if not "%~1"=="" (
  %run% %*
  exit /b
)
:menu
echo.
echo   AHCD Productivity Tracker, trial on this PC
echo   1  Set it up (first time only)
echo   2  Create the main admin, or reset their password
echo   3  Start, and show the link for phones
echo   4  Is everything running?
echo   5  Save a backup into this folder
echo   6  Stop
echo   7  Close this menu
echo.
set "pick="
set /p "pick=Type a number and press Enter: "
rem Windows closes Ubuntu when no window uses it, so a small second window keeps it open.
if "%pick%"=="1" start "AHCD server - keep this open" /min %run% keep-open
if "%pick%"=="1" %run% install trial
if "%pick%"=="2" %run% admin
if "%pick%"=="3" start "AHCD server - keep this open" /min %run% keep-open
if "%pick%"=="3" %run% start
if "%pick%"=="4" %run% status
if "%pick%"=="5" %run% backup .
if "%pick%"=="6" %run% stop
if "%pick%"=="7" exit /b
goto menu
