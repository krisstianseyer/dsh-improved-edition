@echo off
rem DSH Server launcher. Reads %ProgramData%\DSH\dsh.env and serves the web profile.
rem The MSI installs this file under C:\Program Files\DSH Server\bin and runs it through
rem the WinSW service wrapper, so the service keeps the Service Control Manager protocol.
setlocal EnableExtensions
set "ROOT=%~dp0.."
set "ENVFILE=%ProgramData%\DSH\dsh.env"
if exist "%ENVFILE%" for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%ENVFILE%") do (
  if not "%%A"=="" set "%%A=%%B"
)
if not defined DSH_HOME set "DSH_HOME=%ProgramData%\DSH\data"
if not exist "%DSH_HOME%" mkdir "%DSH_HOME%"
"%ROOT%\node\node.exe" "%ROOT%\app\lib\bin.js" --profile web --no-open %DSH_LISTEN% %DSH_EXTRA_ARGS%
exit /b %ERRORLEVEL%
