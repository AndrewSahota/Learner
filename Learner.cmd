@echo off
REM ─── Learner launcher ──────────────────────────────────────────────────────
REM Starts the local Learner server (if it is not already running) and opens the
REM app. Bookmark http://127.0.0.1:4545/ once and you can just use the bookmark.
REM
REM To start it automatically at logon so the bookmark always works:
REM   press Win+R, run  shell:startup  , and put a shortcut to this file there.

setlocal
set PORT=4545
set URL=http://127.0.0.1:%PORT%/

REM Already running? Then just open the browser.
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 '%URL%api/ping'; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %ERRORLEVEL%==0 goto open

echo Starting Learner...
start "Learner server" /min cmd /c "node "%~dp0server.js""

REM Give it a moment to bind the port before opening the page.
powershell -NoProfile -Command "for ($i=0; $i -lt 40; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 1 '%URL%api/ping'; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 250 }; exit 1" >nul 2>&1
if not %ERRORLEVEL%==0 (
  echo.
  echo Could not start the Learner server. Is Node.js installed and on PATH?
  echo Try running this instead to see the error:  node "%~dp0server.js"
  echo.
  pause
  exit /b 1
)

:open
start "" "%URL%"
endlocal
