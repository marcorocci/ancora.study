<#
.SYNOPSIS
    Avvia l'intero ambiente di sviluppo locale di Ancora su Windows:
    1. PostgreSQL 17 + Garage S3 (inizializzato con bucket e CORS) + Mailpit + WireMock
    2. Backend Spring Boot (profili api,dev su porta 8080) in una finestra dedicata
    3. Frontend App Vite + HMR (su http://127.0.0.1:5173) in una finestra dedicata
    4. Landing Page Vite + HMR (su http://127.0.0.1:5174) in una finestra dedicata
#>
$ErrorActionPreference = 'Stop'

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $RepoRoot

function Resolve-Java21Home {
    if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\java.exe'))) {
        $ver = & (Join-Path $env:JAVA_HOME 'bin\java.exe') -version 2>&1 | Out-String
        if ($ver -match 'version "21\.') {
            return $env:JAVA_HOME
        }
    }

    $candidates = Get-ChildItem 'C:\Program Files\Java\jdk-21*' -Directory -ErrorAction SilentlyContinue |
        Sort-Object Name -Descending
    if ($candidates) {
        return $candidates[0].FullName
    }

    throw "JDK 21 non trovato. Imposta `$env:JAVA_HOME sul percorso di Java 21."
}

function Test-LocalPortListening([int]$Port) {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    return $null -ne $conn
}

$Java21Home = Resolve-Java21Home
Write-Host "[Ancora] JDK 21 rilevato in: $Java21Home" -ForegroundColor Cyan

node (Join-Path $RepoRoot 'infra\scripts\init-dev.mjs')

if (Test-LocalPortListening 8080) {
    Write-Host "[Ancora] Backend già in ascolto sulla porta 8080." -ForegroundColor Yellow
} else {
    Write-Host "[Ancora] Avvio finestra Backend Spring Boot (porta 8080)..." -ForegroundColor Cyan
    $BackendCmd = "`$Host.UI.RawUI.WindowTitle = 'Ancora Backend (8080)'; `$env:JAVA_HOME = '$Java21Home'; `$env:SPRING_PROFILES_ACTIVE = 'api,dev'; Set-Location '$RepoRoot'; mvn -f backend/pom.xml spring-boot:run"
    Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-Command', $BackendCmd | Out-Null
}

if (Test-LocalPortListening 5173) {
    Write-Host "[Ancora] Frontend già in ascolto sulla porta 5173." -ForegroundColor Yellow
} else {
    Write-Host "[Ancora] Avvio finestra Frontend Vite (http://127.0.0.1:5173)..." -ForegroundColor Cyan
    $FrontendCmd = "`$Host.UI.RawUI.WindowTitle = 'Ancora Frontend (5173)'; Set-Location '$RepoRoot'; pnpm --dir frontend run dev -- --host 127.0.0.1"
    Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-Command', $FrontendCmd | Out-Null
}

if (Test-LocalPortListening 5174) {
    Write-Host "[Ancora] Landing Page già in ascolto sulla porta 5174." -ForegroundColor Yellow
} else {
    Write-Host "[Ancora] Avvio finestra Landing Page Vite (http://127.0.0.1:5174)..." -ForegroundColor Cyan
    $LandingCmd = "`$Host.UI.RawUI.WindowTitle = 'Ancora Landing (5174)'; `$env:VITE_APP_URL = 'http://127.0.0.1:5173'; Set-Location '$RepoRoot'; pnpm --dir landing run dev -- --host 127.0.0.1"
    Start-Process powershell.exe -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-NoExit', '-Command', $LandingCmd | Out-Null
}

Write-Host ""
Write-Host "==============================================================" -ForegroundColor Green
Write-Host " Ancora in avvio sul tuo PC:" -ForegroundColor Green
Write-Host "   - Landing Page: http://127.0.0.1:5174"
Write-Host "   - App Web PWA:  http://127.0.0.1:5173"
Write-Host "   - Mailpit:      http://127.0.0.1:8025"
Write-Host "   - Swagger UI:   http://127.0.0.1:8080/swagger-ui.html"
Write-Host " Per fermare tutto: .\infra\scripts\stop-dev.ps1"
Write-Host "==============================================================" -ForegroundColor Green
