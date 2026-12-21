@echo off
REM ============================================================
REM  RESET del Chrome de automatizacion (CDP). Cierra el Chrome saturado y lo
REM  reabre LIVIANO (sin restaurar pestanas) -> websocket estable + paralelo.
REM  Perfil dedicado: las sesiones (LinkedIn/Gmail/getonbrd) PERSISTEN aunque
REM  reabra limpio. NO toca tu navegador personal.
REM  Tu navegador personal queda intacto; este Chrome es solo para automatizar.
REM ============================================================
set DIR=%USERPROFILE%\chrome-automation-profile
REM Cierra SOLO el Chrome que usa el perfil de automatizacion (antes: taskkill /IM chrome.exe cerraba TAMBIEN el
REM navegador personal del usuario y sus pestanas). Auditoria 2026-12-09.
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*chrome-automation-profile*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
timeout /t 3 >nul
REM CDP solo para herramientas locales (sin cabecera Origin). Salida de emergencia: set GARY_CDP_ALLOW_ORIGINS=*
if "%GARY_CDP_ALLOW_ORIGINS%"=="" set GARY_CDP_ALLOW_ORIGINS=http://127.0.0.1:9333,http://localhost:9333
start "" "C:\Program Files\Google\Chrome\Application\chrome.exe" ^
  --remote-debugging-port=9333 ^
  --remote-allow-origins=%GARY_CDP_ALLOW_ORIGINS% ^
  --user-data-dir="%DIR%" ^
  --disable-background-timer-throttling ^
  --disable-backgrounding-occluded-windows ^
  --disable-renderer-backgrounding ^
  --no-first-run --no-default-browser-check
echo Chrome de automatizacion reseteado y listo en 127.0.0.1:9333 (liviano).
