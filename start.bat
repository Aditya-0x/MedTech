@echo off
setlocal
cd /d "%~dp0"

echo.
echo ========================================
echo   MedVerify - Health Fact-Checker ^& TruMeds
echo   Local Development Stack (Docker)
echo ========================================
echo.

echo Checking Docker CLI...
docker --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Docker is not installed or not in PATH.
    echo Please install Docker Desktop from https://www.docker.com/products/docker-desktop/
    pause
    exit /b 1
)

echo Checking Docker Compose...
docker compose version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Docker Compose is not available.
    pause
    exit /b 1
)

echo Checking Docker Desktop engine...
docker info >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Docker Desktop is not running or the Linux engine is not ready yet.
    echo Please start Docker Desktop from the Start Menu, wait until it shows "Running",
    echo and then run start.bat again.
    pause
    exit /b 1
)

echo.
echo [1/4] Checking environment files...
set "CREATED_ENV=0"
if not exist "server\.env" (
    echo Creating server\.env from server\.env.example...
    copy "server\.env.example" "server\.env" >nul
    set "CREATED_ENV=1"
    echo [WARN] Created server\.env - fill in JWT_SECRET, GEMINI_API_KEY, MISTRAL_API_KEY,
    echo        SMTP settings, and optional OLAMAPS/GOOGLE keys before continuing.
)

if not exist "client\.env" (
    echo Creating client\.env from client\.env.example...
    copy "client\.env.example" "client\.env" >nul
    echo [INFO] Created client\.env - optional VITE_GOOGLE_CLIENT_ID, VITE_SUPPORT_EMAIL,
    echo        and VITE_GRIEVANCE_EMAIL can be configured there.
)

if "%CREATED_ENV%"=="1" (
    echo.
    echo Press any key after updating server\.env (or close this window to edit it first).
    pause >nul
)

echo.
echo [2/4] Starting PostgreSQL database...
docker compose up -d --wait postgres
if %errorlevel% neq 0 (
    echo [ERROR] Failed to start PostgreSQL database.
    pause
    exit /b 1
)

echo.
echo [3/4] Building server, syncing dependencies, and running migrations...
docker compose up -d --build --renew-anon-volumes --wait server
if %errorlevel% neq 0 (
    echo [ERROR] Failed to start backend server. Check logs with: docker compose logs server
    pause
    exit /b 1
)

docker compose exec -T server npx prisma migrate deploy
if %errorlevel% neq 0 (
    echo [ERROR] Database migration failed. Check logs with: docker compose logs server
    pause
    exit /b 1
)

echo.
echo [4/4] Building and starting frontend client...
docker compose up -d --build --wait client
if %errorlevel% neq 0 (
    echo [ERROR] Failed to start frontend client. Check logs with: docker compose logs client
    pause
    exit /b 1
)

echo.
echo ========================================
echo   MedVerify is running locally!
echo ----------------------------------------
echo   Frontend: http://localhost:5173
echo   Backend:  http://localhost:5000
echo   Health:   http://localhost:5000/health
echo   API Docs: http://localhost:5000/api
echo ----------------------------------------
echo   Note: For local dev only. Public India
echo   prod deploys use AWS CDK (ap-south-1).
echo ========================================
echo.

echo Opening browser...
timeout /t 2 /nobreak >nul
start "" "http://localhost:5173"

echo.
echo Press Ctrl+C to detach logs (containers keep running).
echo Stop containers later with: docker compose down
echo (Do NOT use 'down -v' unless you want to wipe local Postgres data.)
echo.

docker compose logs -f
endlocal
