@echo off
echo.
echo ========================================
echo   Med-Verify - Clinical Fact-Checker
echo   Local Development with Docker
echo ========================================
echo.

echo Checking Docker...
docker --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Docker is not installed or not in PATH
    echo Please install Docker Desktop from https://docker.com
    pause
    exit /b 1
)

echo Checking Docker Compose...
docker compose version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Docker Compose is not available
    pause
    exit /b 1
)

echo.
echo [1/4] Checking environment files...
if not exist server\.env (
    echo Creating server\.env from template...
    copy server\.env.example server\.env >nul
    echo [WARN] Please edit server\.env with your API keys before continuing!
    echo.
)

if not exist client\.env (
    echo Creating client\.env from template...
    copy client\.env.example client\.env >nul
)

echo.
echo [2/4] Starting PostgreSQL database...
docker compose up -d --wait postgres
if %errorlevel% neq 0 (
    echo [ERROR] Failed to start PostgreSQL database
    pause
    exit /b 1
)

echo.
echo [3/4] Applying database schema and starting server...
docker compose up -d --build --wait server
if %errorlevel% neq 0 (
    echo [ERROR] Failed to start backend server
    pause
    exit /b 1
)

docker compose exec -T server sh -c "if [ -d prisma/migrations ] && [ -n \"$(ls -A prisma/migrations 2>/dev/null)\" ]; then npx prisma migrate deploy; else npx prisma db push --skip-generate; fi"
if %errorlevel% neq 0 (
    echo [ERROR] Database migration/schema sync failed
    pause
    exit /b 1
)

echo.
echo [4/4] Starting frontend client...
docker compose up -d --build client
if %errorlevel% neq 0 (
    echo [ERROR] Failed to start frontend client
    pause
    exit /b 1
)

echo.
echo ========================================
echo   Med-Verify is starting up!
echo ----------------------------------------
echo   Frontend: http://localhost:5173
echo   Backend:  http://localhost:5000
echo   Health:   http://localhost:5000/health
echo   API Docs: http://localhost:5000/api
echo ========================================
echo.

echo Opening browser...
timeout /t 3 /nobreak >nul
start http://localhost:5173

echo.
echo Press Ctrl+C to stop logs (containers keep running; run 'docker compose down' to stop)
echo.

docker compose logs -f
