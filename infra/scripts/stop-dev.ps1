<#
.SYNOPSIS
    Ferma l'ambiente di sviluppo locale di Ancora (processi sulle porte 5173/8080
    e container Docker di docker-compose.dev.yml), preservando i volumi dati.
    Usa -RemoveVolumes solo se vuoi azzerare database e file locali.
#>
param(
    [switch]$RemoveVolumes
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $RepoRoot

foreach ($Port in @(5173, 5174, 8080)) {
    $listeners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -ExpandProperty OwningProcess -Unique
    foreach ($PidToStop in $listeners) {
        if ($PidToStop -and $PidToStop -gt 4) {
            Write-Host "[Ancora] Arresto processo locale sulla porta $Port (PID $PidToStop)..." -ForegroundColor Cyan
            Stop-Process -Id $PidToStop -Force -ErrorAction SilentlyContinue
        }
    }
}

if ($RemoveVolumes) {
    Write-Host "[Ancora] Rimozione container e volumi dati di sviluppo..." -ForegroundColor Yellow
    docker compose -f infra/docker-compose.dev.yml down -v
} else {
    Write-Host "[Ancora] Arresto container Docker di sviluppo (dati preservati)..." -ForegroundColor Cyan
    docker compose -f infra/docker-compose.dev.yml stop
}

Write-Host "[OK] Ambiente locale fermato." -ForegroundColor Green
