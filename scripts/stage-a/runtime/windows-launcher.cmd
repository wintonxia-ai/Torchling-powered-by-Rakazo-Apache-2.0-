@echo off
setlocal DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
set "NODE_EXTRA_CA_CERTS="
set "NODE_DEBUG="
set "NODE_REDIRECT_WARNINGS="
set "TL_NODE="
for %%I in (node.exe) do set "TL_NODE=%%~$PATH:I"
if not defined TL_NODE goto :missing
"%TL_NODE%" -e "process.exit(process.arch==='x64'&&Number(process.versions.node.split('.')[0])>=24?0:1)" >nul 2>&1
if errorlevel 1 goto :missing
"%TL_NODE%" "%~dp0bin\main.mjs" %*
exit /b %errorlevel%
:missing
echo Please install Node.js 24 or newer for Windows x64. 1>&2
exit /b 1
