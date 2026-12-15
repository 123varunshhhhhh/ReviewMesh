# ReviewMesh Status Checker
# Run this anytime to check if everything is working

Write-Host "`n=== ReviewMesh Status Check ===" -ForegroundColor Cyan
Write-Host ""

# Check Docker Containers
Write-Host "1. Checking Docker Containers..." -ForegroundColor Yellow
$containers = docker ps --format "table {{.Names}}\t{{.Status}}" 2>$null
if ($LASTEXITCODE -eq 0) {
    Write-Host $containers -ForegroundColor Green
    
    $mongoRunning = docker ps --filter "name=reviewmesh-mongodb" --format "{{.Names}}" 2>$null
    $redisRunning = docker ps --filter "name=reviewmesh-redis" --format "{{.Names}}" 2>$null
    
    if ($mongoRunning) {
        Write-Host "   ✓ MongoDB is running" -ForegroundColor Green
    } else {
        Write-Host "   ✗ MongoDB is NOT running" -ForegroundColor Red
        Write-Host "     Run: docker-compose up -d" -ForegroundColor Yellow
    }
    
    if ($redisRunning) {
        Write-Host "   ✓ Redis is running" -ForegroundColor Green
    } else {
        Write-Host "   ✗ Redis is NOT running" -ForegroundColor Red
        Write-Host "     Run: docker-compose up -d" -ForegroundColor Yellow
    }
} else {
    Write-Host "   ✗ Docker is not running or not installed" -ForegroundColor Red
}

Write-Host ""

# Check API Server
Write-Host "2. Checking API Server (http://localhost:4000)..." -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "http://localhost:4000/health" -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
    if ($response.StatusCode -eq 200) {
        Write-Host "   ✓ API Server is running" -ForegroundColor Green
        $health = $response.Content | ConvertFrom-Json
        Write-Host "   - Status: $($health.status)" -ForegroundColor Gray
        Write-Host "   - MongoDB: $($health.mongodb)" -ForegroundColor Gray
        Write-Host "   - Redis: $($health.redis)" -ForegroundColor Gray
    }
} catch {
    Write-Host "   ✗ API Server is NOT responding" -ForegroundColor Red
    Write-Host "     Start it: cd apps/api; pnpm dev" -ForegroundColor Yellow
}

Write-Host ""

# Check Web Frontend
Write-Host "3. Checking Web Frontend (http://localhost:5173)..." -ForegroundColor Yellow
try {
    $response = Invoke-WebRequest -Uri "http://localhost:5173" -UseBasicParsing -TimeoutSec 5 -ErrorAction Stop
    if ($response.StatusCode -eq 200) {
        Write-Host "   ✓ Web Frontend is running" -ForegroundColor Green
    }
} catch {
    Write-Host "   ✗ Web Frontend is NOT responding" -ForegroundColor Red
    Write-Host "     Start it: cd apps/web; pnpm dev" -ForegroundColor Yellow
}

Write-Host ""

# Check Node Processes
Write-Host "4. Checking Node.js Processes..." -ForegroundColor Yellow
$nodeProcesses = Get-Process -Name "node" -ErrorAction SilentlyContinue
if ($nodeProcesses) {
    Write-Host "   ✓ Found $($nodeProcesses.Count) Node.js process(es)" -ForegroundColor Green
} else {
    Write-Host "   ✗ No Node.js processes running" -ForegroundColor Red
    Write-Host "     You need to start both servers!" -ForegroundColor Yellow
}

Write-Host ""

# Check Environment Files
Write-Host "5. Checking Environment Files..." -ForegroundColor Yellow
if (Test-Path ".env") {
    Write-Host "   ✓ .env file exists" -ForegroundColor Green
    
    $envContent = Get-Content ".env" -Raw
    if ($envContent -match "GITHUB_CLIENT_ID") {
        Write-Host "   ✓ GitHub OAuth configured" -ForegroundColor Green
    } else {
        Write-Host "   ✗ GitHub OAuth NOT configured" -ForegroundColor Red
    }
} else {
    Write-Host "   ✗ .env file missing" -ForegroundColor Red
}

if (Test-Path "apps/web/.env") {
    Write-Host "   ✓ apps/web/.env file exists" -ForegroundColor Green
} else {
    Write-Host "   ✗ apps/web/.env file missing" -ForegroundColor Red
}

Write-Host ""
Write-Host "=== Summary ===" -ForegroundColor Cyan

# Count how many things are working
$workingCount = 0
$totalChecks = 5

if ($mongoRunning -and $redisRunning) { $workingCount++ }
try { 
    $apiCheck = Invoke-WebRequest -Uri "http://localhost:4000/health" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    if ($apiCheck.StatusCode -eq 200) { $workingCount++ }
} catch {}
try {
    $webCheck = Invoke-WebRequest -Uri "http://localhost:5173" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
    if ($webCheck.StatusCode -eq 200) { $workingCount++ }
} catch {}
if ($nodeProcesses) { $workingCount++ }
if (Test-Path ".env") { $workingCount++ }

Write-Host ""
Write-Host "$workingCount out of $totalChecks checks passed" -ForegroundColor $(if ($workingCount -eq $totalChecks) { "Green" } else { "Yellow" })

if ($workingCount -eq $totalChecks) {
    Write-Host ""
    Write-Host "🎉 Everything is running perfectly!" -ForegroundColor Green
    Write-Host ""
    Write-Host "Open your browser: http://localhost:5173" -ForegroundColor Cyan
} else {
    Write-Host ""
    Write-Host "⚠️  Some components are not running. Check the errors above." -ForegroundColor Yellow
}

Write-Host ""
