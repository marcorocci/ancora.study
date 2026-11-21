<#
.SYNOPSIS
    Avvia l'intera web app Ancora in container Docker isolati (infra/docker-compose.local.yml):
    - Frontend PWA + Gateway Nginx su http://127.0.0.1:3000
    - Backend API + Worker (con ffmpeg, pandoc e qpdf nel container Linux)
    - PostgreSQL 17 + pgvector (porta locale opzionale 5433)
    - Garage S3 auto-inizializzato con CORS (porta 3910)
    - Mailpit per le email simulate su http://127.0.0.1:8026
    Usa -WithTranslate per avviare anche LibreTranslate (~1,5 GB RAM) e -NoBuild per saltare la ricompilazione.
#>
param(
    [switch]$WithTranslate,
    [switch]$NoBuild
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $RepoRoot

$ComposeArgs = @('compose', '-f', 'infra/docker-compose.local.yml')
if ($WithTranslate) {
    $ComposeArgs += @('--profile', 'translate')
}
$ComposeArgs += @('up', '-d')
if (-not $NoBuild) {
    $ComposeArgs += '--build'
}

Write-Host "[Ancora Docker] Avvio stack completo isolato (il primo build può richiedere qualche minuto)..." -ForegroundColor Cyan
& docker @ComposeArgs
if ($LASTEXITCODE -ne 0) {
    throw "Avvio di docker-compose.local.yml fallito con codice $LASTEXITCODE"
}

$AppPort = if ($env:LOCAL_APP_PORT) { $env:LOCAL_APP_PORT } else { '3000' }
$LandingPort = if ($env:LOCAL_LANDING_PORT) { $env:LOCAL_LANDING_PORT } else { '3002' }
$MailPort = if ($env:LOCAL_MAILPIT_PORT) { $env:LOCAL_MAILPIT_PORT } else { '8026' }

for ($i = 0; $i -lt 20; $i++) {
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$AppPort/actuator/health" -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        if ($resp.StatusCode -eq 200) { break }
    } catch {
        Start-Sleep -Seconds 1
    }
}

Write-Host ""
Write-Host "==============================================================" -ForegroundColor Green
Write-Host " Ancora (modalità Docker Compose isolata) pronta:" -ForegroundColor Green
Write-Host "   - Landing Page:   http://127.0.0.1:$LandingPort"
Write-Host "   - App Web + PWA:  http://127.0.0.1:$AppPort"
Write-Host "   - Mailpit (email): http://127.0.0.1:$MailPort"
Write-Host "   - Swagger UI:     http://127.0.0.1:$AppPort/swagger-ui.html"
Write-Host "   - Health check:   http://127.0.0.1:$AppPort/actuator/health"
Write-Host " Per fermare tutto:  .\infra\scripts\stop-docker.cmd"
Write-Host "==============================================================" -ForegroundColor Green
