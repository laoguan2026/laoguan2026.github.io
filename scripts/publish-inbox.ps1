param([string]$Inbox = 'C:\Users\guan\Documents\Codex\Shamirsol-Blog-Inbox', [switch]$DryRun)
$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'import-inbox.ps1') -Inbox $Inbox
if ($LASTEXITCODE -ne 0) { throw '投递箱导入失败。' }
& (Join-Path $PSScriptRoot 'publish-article.ps1') -Message 'Publish articles from inbox' -DryRun:$DryRun
