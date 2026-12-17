# Run Mawja Project
# PowerShell script to start the whole Mawja platform (Docker containers + Angular dev server)
# -------------------------------------------------
$workspace = Split-Path -Parent $PSCommandPath
$backend = Join-Path $workspace "Backend"
$frontend = Join-Path $workspace "frontend"

# 1. Start Docker containers (backend, mysql, redis) from Backend folder
Set-Location $backend
Write-Host "Starting Docker containers..."
docker compose up -d
if ($LASTEXITCODE -ne 0) {
    Write-Error "Docker Compose failed to start the backend services."
    exit $LASTEXITCODE
}

# 2. Wait for containers to be ready
Write-Host "Waiting for containers to be ready..."
Start-Sleep -Seconds 10

# 3. Sync latest backend source & migrations into container and restart API
Write-Host "Syncing latest backend code into container..."
$apiContainer = docker compose ps -q api
if ([string]::IsNullOrWhiteSpace($apiContainer)) {
    Write-Error "Could not find the API container."
    exit 1
}
docker cp (Join-Path $backend "src.") "${apiContainer}:/app/src/"
docker compose restart api
Start-Sleep -Seconds 6

# 4. Run DB migrations
Write-Host "Applying database migrations..."
docker compose exec api npm run migrate
if ($LASTEXITCODE -ne 0) {
    Write-Error "Database migrations failed."
    exit $LASTEXITCODE
}

# 5. Start Angular development server (frontend)
Set-Location $frontend
Write-Host "Launching Angular dev server on http://localhost:4200 ..."
& (Join-Path $frontend "node_modules\.bin\ng.cmd") serve --port 4200
