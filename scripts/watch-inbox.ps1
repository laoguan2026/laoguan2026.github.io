param(
  [string]$Inbox = 'C:\Users\guan\Documents\Codex\Shamirsol-Blog-Inbox',
  [int]$IntervalSeconds = 12,
  [switch]$Once
)

$ErrorActionPreference = 'Continue'
$root = (Resolve-Path $PSScriptRoot).Path
$token = $env:SHAMIRSOL_GITHUB_TOKEN
if ([string]::IsNullOrWhiteSpace($token)) {
  $secure = Read-Host '请输入 GitHub Fine-grained token（仅保留在本次监听进程内）' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
if ([string]::IsNullOrWhiteSpace($token)) { throw '没有提供令牌。' }
$env:SHAMIRSOL_GITHUB_TOKEN = $token
$lastSignature = ''
do {
  $files = @(Get-ChildItem -LiteralPath (Join-Path $Inbox '文章'),(Join-Path $Inbox '专辑') -File -Recurse -ErrorAction SilentlyContinue | Sort-Object FullName)
  $signature = ($files | ForEach-Object { $_.FullName + '|' + $_.Length + '|' + $_.LastWriteTimeUtc.Ticks }) -join "`n"
  if ($signature -and $signature -ne $lastSignature) {
    Write-Output "检测到投递内容：$(Get-Date -Format 'HH:mm:ss')"
    & (Join-Path $root 'publish-inbox.ps1') -Inbox $Inbox
    if ($LASTEXITCODE -eq 0) { $lastSignature = '' } else { $lastSignature = $signature; Write-Warning '本次发布失败，保留投递内容，下一轮会重试。' }
  }
  if (-not $Once) { Start-Sleep -Seconds ([Math]::Max(3,$IntervalSeconds)) }
} while (-not $Once)
