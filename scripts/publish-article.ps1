param([string]$Message = 'Publish article', [switch]$DryRun)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$hugo = 'C:\Users\guan\Documents\Codex\Blog-Redesign\tools\hugo\hugo.exe'
if (-not (Test-Path -LiteralPath $hugo)) { $hugo = 'hugo' }
$status = git -C $repo status --short -- content
if ([string]::IsNullOrWhiteSpace(($status -join "`n"))) { throw 'content 没有新的文章、专辑或图片变化。' }
& $hugo --source $repo --destination (Join-Path $repo '.publish-preview') --minify --gc --cleanDestinationDir
if ($LASTEXITCODE -ne 0) { throw 'Hugo 构建失败，未发布。' }
git -C $repo diff --check -- content
if ($LASTEXITCODE -ne 0) { throw '文章存在格式错误，未发布。' }
if ($DryRun) { Write-Output '检查通过（DryRun），没有提交或发布。'; exit 0 }
$token = $env:SHAMIRSOL_GITHUB_TOKEN
if ([string]::IsNullOrWhiteSpace($token)) {
  $secure = Read-Host '请输入 GitHub Fine-grained token（不会写入文件）' -AsSecureString
  $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try { $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
}
if ([string]::IsNullOrWhiteSpace($token)) { throw '没有提供令牌。' }
$env:SHAMIRSOL_GITHUB_TOKEN = $token
$env:SHAMIRSOL_COMMIT_MESSAGE = $Message
git -C $repo add -- content
git -C $repo commit -m $Message
if ($LASTEXITCODE -ne 0) { throw '提交失败，未发布。' }
$python = 'C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1123-915-0_26.1123.915.0_x64__3k8sg7r9htsxt\dependencies\python\python.exe'
if (-not (Test-Path -LiteralPath $python)) { $python = 'python' }
& $python -X utf8 (Join-Path $PSScriptRoot 'publish-article.py')
if ($LASTEXITCODE -ne 0) { throw 'GitHub 发布失败；本地提交已保留，可修复后重试。' }
