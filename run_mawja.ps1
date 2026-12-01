# Run Mawja Project
# PowerShell script to start the whole Mawja platform (Docker containers + Angular dev server)
# -------------------------------------------------
$dockerCompose = "C:\Users\sleim\AppData\Local\Programs\DockerDesktop\resources\bin\docker-compose.exe"
$docker = "C:\Users\sleim\AppData\Local\Programs\DockerDesktop\resources\bin\docker.exe"

# 1. Start Docker containers (backend, mysql, redis) from Backend folder
Set-Location "C:\Users\sleim\Desktop\mawja\Backend"
Write-Host "Starting Docker containers..."
& $dockerCompose up -d

# 2. Wait for containers to be ready
Write-Host "Waiting for containers to be ready..."
Start-Sleep -Seconds 10

# 3. Sync latest backend source & migrations into container and restart API
Write-Host "Syncing latest backend code into container..."
& $docker cp "C:\Users\sleim\Desktop\mawja\Backend\src\." "backend-api-1:/app/src/"
& $docker restart backend-api-1
Start-Sleep -Seconds 6

# 4. Run DB migrations
Write-Host "Applying database migrations..."
& $docker exec backend-api-1 npm run migrate

# 5. Start Angular development server (frontend)
Set-Location "C:\Users\sleim\Desktop\mawja\frontend"
Write-Host "Launching Angular dev server on http://localhost:4200 ..."
.\node_modules\.bin\ng.cmd serve --port 4200
