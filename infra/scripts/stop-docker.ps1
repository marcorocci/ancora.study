<#
.SYNOPSIS
    Ferma lo stack Docker isolato di Ancora (infra/docker-compose.local.yml) preservando i volumi.
    Usa -RemoveVolumes solo se vuoi cancellare completamente database e file S3 dello stack Docker locale.
#>
param(
    [switch]$RemoveVolumes
)

$ErrorActionPreference = 'Stop'
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $RepoRoot

if ($RemoveVolumes) {
    Write-Host "[Ancora Docker] Rimozione container e volumi dati di ancora-local..." -ForegroundColor Yellow
    docker compose -f infra/docker-compose.local.yml --profile translate down -v
} else {
    Write-Host "[Ancora Docker] Arresto container di ancora-local (dati preservati)..." -ForegroundColor Cyan
    docker compose -f infra/docker-compose.local.yml --profile translate stop
}

Write-Host "[OK] Stack Docker locale fermato." -ForegroundColor Green
