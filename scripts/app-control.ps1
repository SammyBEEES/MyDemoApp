param(
  [ValidateSet('start', 'stop', 'status')]
  [string]$Action = 'start'
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$proxyDir = Join-Path $root 'ebay-proxy'
$pidFile = Join-Path $root '.app-pids.json'
$expoPort = 8081
$proxyPort = 4000

function Get-ListenerPids([int]$Port) {
  @(
    Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
      Select-Object -ExpandProperty OwningProcess -Unique |
      Where-Object { $_ -and $_ -ne 0 }
  )
}

function Stop-Tree([int]$ProcessId) {
  if ($ProcessId -le 0) { return }
  & taskkill.exe /PID $ProcessId /T /F *> $null
}

function Stop-PortListener([int]$Port) {
  $stopped = $false
  foreach ($processId in Get-ListenerPids $Port) {
    $info = Get-CimInstance Win32_Process -Filter "ProcessId = $processId" -ErrorAction SilentlyContinue
    if (-not $info) { continue }

    $command = [string]$info.CommandLine
    $isOurs = $command -and (
      $command -like "*$root*" -or
      $command -like '*ebay-proxy*' -or
      $command -like '*expo*' -or
      $command -like '*server.js*'
    )
    if (-not $isOurs) { continue }

    Stop-Tree $processId
    $stopped = $true
  }
  return $stopped
}

function Get-SavedPids {
  if (-not (Test-Path $pidFile)) { return $null }
  try {
    return Get-Content $pidFile -Raw | ConvertFrom-Json
  } catch {
    return $null
  }
}

function Stop-App {
  $stopped = $false
  $state = Get-SavedPids

  if ($state) {
    foreach ($name in 'proxy', 'expo') {
      $processId = [int]$state.$name
      if ($processId -gt 0 -and (Get-Process -Id $processId -ErrorAction SilentlyContinue)) {
        Stop-Tree $processId
        $stopped = $true
      }
    }
  }
  Remove-Item $pidFile -Force -ErrorAction SilentlyContinue

  if (Stop-PortListener $proxyPort) { $stopped = $true }
  if (Stop-PortListener $expoPort) { $stopped = $true }

  if ($stopped) {
    Write-Host 'Inventory app stopped.' -ForegroundColor Green
  } else {
    Write-Host 'Nothing was running.' -ForegroundColor Yellow
  }
}

function Show-Status {
  $expoUp = [bool](Get-ListenerPids $expoPort)
  $proxyUp = [bool](Get-ListenerPids $proxyPort)

  Write-Host ''
  Write-Host 'Inventory app status' -ForegroundColor Cyan
  Write-Host ("  Expo dev server (port {0}): {1}" -f $expoPort, $(if ($expoUp) { 'running' } else { 'stopped' })) -ForegroundColor $(if ($expoUp) { 'Green' } else { 'Yellow' })
  Write-Host ("  eBay proxy      (port {0}): {1}" -f $proxyPort, $(if ($proxyUp) { 'running' } else { 'stopped' })) -ForegroundColor $(if ($proxyUp) { 'Green' } else { 'Yellow' })
  Write-Host ''
}

function Wait-ForPort([int]$Port, [int]$TimeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    if (Get-ListenerPids $Port) { return $true }
    Start-Sleep -Milliseconds 500
  }
  return $false
}

function Start-App {
  $state = Get-SavedPids
  if ($state) {
    $running = @()
    foreach ($name in 'proxy', 'expo') {
      $processId = [int]$state.$name
      if ($processId -gt 0 -and (Get-Process -Id $processId -ErrorAction SilentlyContinue)) {
        $running += $name
      }
    }
    if ($running.Count -eq 2) {
      Write-Host 'Inventory app is already running.' -ForegroundColor Yellow
      Show-Status
      Write-Host 'Use "Stop Inventory App" first if you want to restart it.'
      return
    }
    if ($running.Count -eq 1) {
      Write-Host "Only $($running[0]) is still running. Restarting both..." -ForegroundColor Yellow
      Stop-App
    }
    Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
  }

  if (Get-ListenerPids $expoPort) {
    Write-Host "Port $expoPort is already in use." -ForegroundColor Red
    Write-Host 'Run "Stop Inventory App", then try again.' -ForegroundColor Yellow
    return
  }
  if (Get-ListenerPids $proxyPort) {
    Write-Host "Port $proxyPort is already in use." -ForegroundColor Red
    Write-Host 'Run "Stop Inventory App", then try again.' -ForegroundColor Yellow
    return
  }

  if (-not (Test-Path (Join-Path $root 'node_modules'))) {
    Write-Host 'Installing app dependencies (first run, this can take a while)...' -ForegroundColor Cyan
    & npm install --prefix $root
  }
  if (-not (Test-Path (Join-Path $proxyDir 'node_modules'))) {
    Write-Host 'Installing proxy dependencies...' -ForegroundColor Cyan
    & npm install --prefix $proxyDir
  }

  if (-not (Test-Path (Join-Path $proxyDir '.env'))) {
    Write-Host 'Note: ebay-proxy\.env is missing, so eBay features will not work.' -ForegroundColor Yellow
    Write-Host '      Copy ebay-proxy\.env.example to ebay-proxy\.env and add your token.'
  }

  Write-Host 'Starting eBay proxy...' -ForegroundColor Cyan
  $proxy = Start-Process -FilePath 'cmd.exe' `
    -ArgumentList '/k', 'title eBay Proxy && npm start' `
    -WorkingDirectory $proxyDir -PassThru

  Write-Host 'Starting Expo dev server...' -ForegroundColor Cyan
  $expo = Start-Process -FilePath 'cmd.exe' `
    -ArgumentList '/k', 'title Expo Dev Server && npx expo start' `
    -WorkingDirectory $root -PassThru

  @{
    proxy     = $proxy.Id
    expo      = $expo.Id
    startedAt = (Get-Date).ToString('o')
  } | ConvertTo-Json | Set-Content -Path $pidFile -Encoding UTF8

  Write-Host ''
  Write-Host 'Waiting for services to come up...' -ForegroundColor Cyan
  $proxyOk = Wait-ForPort $proxyPort 30
  $expoOk = Wait-ForPort $expoPort 120

  Write-Host ''
  if ($expoOk) {
    Write-Host ("  Expo dev server: running on port {0}" -f $expoPort) -ForegroundColor Green
  } else {
    Write-Host ("  Expo dev server: did NOT start on port {0}" -f $expoPort) -ForegroundColor Red
  }
  if ($proxyOk) {
    Write-Host ("  eBay proxy:      running on port {0}" -f $proxyPort) -ForegroundColor Green
  } else {
    Write-Host ("  eBay proxy:      did NOT start on port {0}" -f $proxyPort) -ForegroundColor Red
  }

  Write-Host ''
  if ($expoOk) {
    Write-Host 'In the "Expo Dev Server" window:'
    Write-Host '  - Scan the QR code with Expo Go on your phone, or'
    Write-Host '  - Press w to open it in a browser.'
  } else {
    Write-Host 'Check the "Expo Dev Server" window for the error message.' -ForegroundColor Yellow
  }
  if (-not $proxyOk) {
    Write-Host 'Check the "eBay Proxy" window for the error message.' -ForegroundColor Yellow
  }
  Write-Host ''
  Write-Host 'Run "Stop Inventory App" when you are done.' -ForegroundColor Cyan
}

try {
  switch ($Action) {
    'stop' { Stop-App }
    'status' { Show-Status }
    default { Start-App }
  }
} catch {
  Write-Host ''
  Write-Host "Error: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
