param([string]$Inbox = 'C:\Users\guan\Documents\Codex\Shamirsol-Blog-Inbox')

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$inbox = (Resolve-Path $Inbox).Path
$articleRoot = Join-Path $inbox '文章'
$albumRoot = Join-Path $inbox '专辑'
$archive = Join-Path $inbox ('已处理\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
New-Item -ItemType Directory -Force -Path $archive | Out-Null

function Slug([string]$value) {
  $result = $value.ToLowerInvariant() -replace '[^a-z0-9\u4e00-\u9fff_-]+','-' -replace '(^-+|-+$)',''
  if ([string]::IsNullOrWhiteSpace($result)) { throw "无法从名称生成 slug：$value" }
  return $result
}
function Add-Album([string]$path, [string]$album) {
  $text = Get-Content -LiteralPath $path -Raw
  if ($text -match '(?m)^album:\s*') { $text = $text -replace '(?m)^album:\s*.*$', "album: `"$album`"" }
  elseif ($text -match '(?m)^---\s*\r?$') { $text = Add-FrontmatterLine $text "album: `"$album`"" }
  else { $text = "---`r`nalbum: `"$album`"`r`n---`r`n`r`n$text" }
  Set-Content -LiteralPath $path -Value $text -Encoding utf8NoBOM
}
function Add-FrontmatterLine([string]$text, [string]$line) {
  $lines = @($text -split '\r?\n'); $closing = -1
  for ($i = 1; $i -lt $lines.Count; $i++) { if ($lines[$i].Trim() -eq '---') { $closing = $i; break } }
  if ($closing -lt 1) { return $text }
  return (($lines[0..($closing-1)] + $line + $lines[$closing..($lines.Count-1)]) -join "`r`n")
}
function Copy-Article([string]$sourceDir, [string]$markdown, [string]$slug, [string]$album = '') {
  $target = Join-Path $repo (Join-Path 'content\posts' $slug)
  if (Test-Path -LiteralPath (Join-Path $target 'index.md')) { Write-Output "跳过已存在文章：$slug"; return $false }
  New-Item -ItemType Directory -Force -Path $target | Out-Null
  if ($sourceDir -eq (Split-Path $markdown -Parent)) {
    Copy-Item -LiteralPath $markdown -Destination (Join-Path $target 'index.md')
  } else {
    Get-ChildItem -LiteralPath $sourceDir -File -Recurse | ForEach-Object {
      $relative = $_.FullName.Substring($sourceDir.Length).TrimStart('\')
      $destination = Join-Path $target $relative
      New-Item -ItemType Directory -Force -Path (Split-Path $destination -Parent) | Out-Null
      Copy-Item -LiteralPath $_.FullName -Destination $destination
    }
    if (-not (Test-Path -LiteralPath (Join-Path $target 'index.md'))) {
      Copy-Item -LiteralPath $markdown -Destination (Join-Path $target 'index.md')
    }
  }
  if (-not [string]::IsNullOrWhiteSpace($album)) { Add-Album (Join-Path $target 'index.md') $album }
  Write-Output "导入文章：$slug"
  return $true
}
function Ensure-Album([string]$text, [string]$slug, [string]$title) {
  if ($text -notmatch '(?m)^---\s*$') {
    return "---`r`ntitle: `"$title`"`r`nlayout: `"collection`"`r`nalbum_id: `"$slug`"`r`ncollection_category: `"日常学习`"`r`ndescription: `"$title`"`r`ndraft: true`r`nsearchHidden: true`r`n---`r`n`r`n$text"
  }
  $text = $text -replace '(?m)^layout:\s*.*$', 'layout: "collection"'
  if ($text -notmatch '(?m)^album_id:') { $text = Add-FrontmatterLine $text "album_id: `"$slug`"" }
  if ($text -notmatch '(?m)^collection_category:') { $text = Add-FrontmatterLine $text 'collection_category: "日常学习"' }
  return $text
}

$count = 0
if (Test-Path -LiteralPath $articleRoot) {
  Get-ChildItem -LiteralPath $articleRoot -File -Filter '*.md' | ForEach-Object {
    if (Copy-Article (Split-Path $_.FullName -Parent) $_.FullName (Slug $_.BaseName)) { Move-Item -LiteralPath $_.FullName -Destination (Join-Path $archive $_.Name); $count++ }
  }
  Get-ChildItem -LiteralPath $articleRoot -Directory | ForEach-Object {
    $index = Join-Path $_.FullName 'index.md'
    if (Test-Path -LiteralPath $index) { if (Copy-Article $_.FullName $index (Slug $_.Name)) { Move-Item -LiteralPath $_.FullName -Destination (Join-Path $archive $_.Name); $count++ } }
  }
}
if (Test-Path -LiteralPath $albumRoot) {
  Get-ChildItem -LiteralPath $albumRoot -File -Filter '*.md' | ForEach-Object {
    $slug = Slug $_.BaseName; $target = Join-Path $repo "content\collections\$slug.md"
    if (Test-Path -LiteralPath $target) { Write-Output "跳过已存在专辑：$slug"; return }
    $text = Get-Content -LiteralPath $_.FullName -Raw
    Set-Content -LiteralPath $target -Value (Ensure-Album $text $slug $_.BaseName) -Encoding utf8NoBOM
    Move-Item -LiteralPath $_.FullName -Destination (Join-Path $archive $_.Name)
    Write-Output "导入专辑：$slug"; $count++
  }
  Get-ChildItem -LiteralPath $albumRoot -Directory | ForEach-Object {
    $index = Join-Path $_.FullName 'index.md'
    if (-not (Test-Path -LiteralPath $index)) { $index = (Get-ChildItem -LiteralPath $_.FullName -File -Filter '*.md' | Select-Object -First 1).FullName }
    if ($index) {
      $slug = Slug $_.Name; $target = Join-Path $repo "content\collections\$slug.md"
      if (Test-Path -LiteralPath $target) { Write-Output "跳过已存在专辑：$slug"; return }
      $text = Get-Content -LiteralPath $index -Raw
      Set-Content -LiteralPath $target -Value (Ensure-Album $text $slug $_.Name) -Encoding utf8NoBOM
      Get-ChildItem -LiteralPath $_.FullName -File -Filter '*.md' | Where-Object { $_.FullName -ne $index } | ForEach-Object {
        if (Copy-Article $_.DirectoryName $_.FullName (Slug $_.BaseName) $slug) { $count++ }
      }
      Get-ChildItem -LiteralPath $_.FullName -Directory | ForEach-Object {
        $articleIndex = Join-Path $_.FullName 'index.md'
        if (Test-Path -LiteralPath $articleIndex) { if (Copy-Article $_.FullName $articleIndex (Slug $_.Name) $slug) { $count++ } }
      }
      Move-Item -LiteralPath $_.FullName -Destination (Join-Path $archive $_.Name)
      Write-Output "导入专辑及其文章：$slug"; $count++
    }
  }
}
Write-Output "本次导入 $count 项。"
