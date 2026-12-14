# ReviewMesh Development Startup Script

Write-Host "🚀 Starting ReviewMesh Development Servers..." -ForegroundColor Green

# Start API server in background
Write-Host "`n📡 Starting API Server on port 4000..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PSScriptRoot\apps\api'; pnpm dev" -WindowStyle Normal

# Wait a bit for API to start
Start-Sleep -Seconds 3

# Start Web server in background  
Write-Host "🌐 Starting Web Server on port 5173..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "cd '$PSScriptRoot\apps\web'; pnpm dev" -WindowStyle Normal

Write-Host "`n✅ Development servers starting..." -ForegroundColor Green
Write-Host ""
Write-Host "API:  http://localhost:4000" -ForegroundColor Yellow
Write-Host "Web:  http://localhost:5173" -ForegroundColor Yellow
Write-Host ""
Write-Host "Press Ctrl+C in each window to stop the servers" -ForegroundColor Gray
