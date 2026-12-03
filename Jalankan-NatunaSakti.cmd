@echo off
setlocal
set "SIPP_SYNC_REPORTS=%LOCALAPPDATA%\NatunaSakti\monitor-preview"
set "SIPP_SYNC_WINDOWS_JOBS=D:\Sinkron"
set "SIPP_SYNC_WINDOWS_MIS=%USERPROFILE%\Documents\mis-auto-sinkron"
start "NatunaSakti" /min "C:\Users\faris\AppData\Local\NatunaSakti\runtime\python\Scripts\python.exe" "C:\Users\faris\AppData\Local\NatunaSakti\run-local.py"
timeout /t 3 /nobreak >nul
start "" http://127.0.0.1:5173
