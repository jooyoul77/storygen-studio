#Requires -Version 5.1
# StoryGen-Atelier 포크 Windows 시작 스크립트
# 1) Node 22+ 확인  2) 의존성 없으면 npm ci  3) ffmpeg 확인
# 4) backend(127.0.0.1:3005) / frontend(127.0.0.1:5180) 기동  5) 브라우저 열기
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

function Fail([string]$message) {
  Write-Host "[start_studio] ERROR: $message" -ForegroundColor Red
  exit 1
}

# 1. Node 22 이상
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) { Fail 'Node.js 22 LTS 이상이 필요합니다. https://nodejs.org 에서 설치한 뒤 다시 실행하세요.' }
$nodeVersion = (& node --version).TrimStart('v')
$nodeMajor = [int]($nodeVersion.Split('.')[0])
if ($nodeMajor -lt 22) { Fail "Node.js 22 이상이 필요합니다 (현재 v$nodeVersion)." }
Write-Host "[start_studio] Node v$nodeVersion 확인"

# 2. 의존성 설치 (없을 때만 npm ci)
foreach ($part in @('backend', 'frontend')) {
  $dir = Join-Path $Root $part
  if (-not (Test-Path (Join-Path $dir 'node_modules'))) {
    Write-Host "[start_studio] $part 의존성 설치 (npm ci)..."
    Push-Location $dir
    & npm ci
    $code = $LASTEXITCODE
    Pop-Location
    if ($code -ne 0) { Fail "$part npm ci 실패 (exit $code)" }
  }
}

# 3. ffmpeg 확인
$ffmpeg = $env:FFMPEG_PATH
if (-not $ffmpeg) {
  $ffmpegCmd = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($ffmpegCmd) { $ffmpeg = $ffmpegCmd.Source }
}
if (-not $ffmpeg -or -not (Test-Path $ffmpeg)) {
  Fail 'FFMPEG_PATH 환경변수 또는 PATH의 ffmpeg.exe가 필요합니다.'
}
& $ffmpeg -version *> $null
if ($LASTEXITCODE -ne 0) { Fail "ffmpeg 실행에 실패했습니다: $ffmpeg" }
Write-Host "[start_studio] ffmpeg 확인: $ffmpeg"

# 4. 기본 환경변수
if (-not $env:STORYGEN_DATA_DIR) { $env:STORYGEN_DATA_DIR = Join-Path $Root 'data' }
New-Item -ItemType Directory -Force -Path $env:STORYGEN_DATA_DIR | Out-Null
if (-not $env:FFMPEG_PATH) { $env:FFMPEG_PATH = $ffmpeg }
if (-not $env:VITE_API_BASE_URL) { $env:VITE_API_BASE_URL = 'http://127.0.0.1:3005/api' }
if (-not $env:PORT) { $env:PORT = '3005' }

$logs = Join-Path $Root 'logs'
New-Item -ItemType Directory -Force -Path $logs | Out-Null
$backendLog = Join-Path $logs 'backend.log'
$frontendLog = Join-Path $logs 'frontend.log'

# 5. 백엔드·프론트 기동
Write-Host '[start_studio] 백엔드 시작 (http://127.0.0.1:3005)...'
Start-Process -FilePath 'cmd.exe' -WorkingDirectory (Join-Path $Root 'backend') -WindowStyle Hidden `
  -ArgumentList '/c', "npm start > `"$backendLog`" 2>&1" | Out-Null
Write-Host '[start_studio] 프론트 시작 (http://127.0.0.1:5180)...'
Start-Process -FilePath 'cmd.exe' -WorkingDirectory (Join-Path $Root 'frontend') -WindowStyle Hidden `
  -ArgumentList '/c', "npm run dev -- --host 127.0.0.1 --port 5180 > `"$frontendLog`" 2>&1" | Out-Null

function Wait-Url([string]$url, [int]$seconds) {
  for ($i = 0; $i -lt $seconds; $i++) {
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2
      if ($response.StatusCode -lt 500) { return $true }
    } catch { }
    Start-Sleep -Seconds 1
  }
  return $false
}

$backendOk = Wait-Url 'http://127.0.0.1:3005/' 40
$frontendOk = Wait-Url 'http://127.0.0.1:5180/' 40
if (-not $backendOk -or -not $frontendOk) {
  Write-Host '[start_studio] 서버 기동에 실패했습니다. 마지막 로그 20줄:' -ForegroundColor Red
  if (Test-Path $backendLog) { Write-Host '--- backend.log ---'; Get-Content $backendLog -Tail 20 }
  if (Test-Path $frontendLog) { Write-Host '--- frontend.log ---'; Get-Content $frontendLog -Tail 20 }
  exit 1
}

Write-Host '[start_studio] 준비 완료: http://127.0.0.1:5180'
Start-Process 'http://127.0.0.1:5180'
if ($env:STORYGEN_NO_PAUSE -ne '1') {
  Read-Host 'Enter를 누르면 이 창을 닫습니다 (서버는 계속 실행)' | Out-Null
}
exit 0
