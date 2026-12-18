param(
  [Parameter(Mandatory=$true)][string]$Slug,
  [Parameter(Mandatory=$true)][string]$Title,
  [ValidateSet('学习','整活')][string]$Type = '学习',
  [string]$Summary = '',
  [string]$Tags = '',
  [string]$Album = '',
  [switch]$Writeup
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$safeSlug = $Slug.ToLowerInvariant() -replace '[^a-z0-9\u4e00-\u9fff_-]+','-' -replace '(^-+|-+$)',''
if ([string]::IsNullOrWhiteSpace($safeSlug)) { throw 'Slug 不能为空，建议使用英文短横线。' }
$target = Join-Path $repo (Join-Path 'content\posts' $safeSlug)
if (Test-Path -LiteralPath $target) { throw "文章目录已存在：$target" }
New-Item -ItemType Directory -Path $target | Out-Null
$category = if ($Type -eq '整活') { '日常整活' } else { '日常学习' }
$tagList = if ([string]::IsNullOrWhiteSpace($Tags)) { '[]' } else { '[' + (($Tags -split ',' | ForEach-Object { '"' + $_.Trim().Replace('"','\"') + '"' }) -join ', ') + ']' }
$albumLine = if ([string]::IsNullOrWhiteSpace($Album)) { '' } else { "album: `"$Album`"`r`n" }
$date = Get-Date -Format 'yyyy-MM-ddTHH:mm:sszzz'
if ($Writeup) {
  $body = @('## 题目概览','','## 分析','','## 利用思路','','## Exp','','```python','# 在这里放可复制的代码','```','','## 复盘') -join "`r`n"
} else {
  $body = @('## 记录','','从这里开始写正文。支持普通 Markdown、图片和代码块。','','### Mermaid 示例','','```mermaid','flowchart LR','  A[问题] --> B[分析]','  B --> C[结论]','```') -join "`r`n"
}
$front = @('---',"title: `"$($Title.Replace('"','\"'))`"","date: $date",'draft: true',"summary: `"$($Summary.Replace('"','\"'))`"","categories: [`"$category`"]","tags: $tagList",$albumLine+'---','') -join "`r`n"
Set-Content -LiteralPath (Join-Path $target 'index.md') -Value ($front + $body.Trim() + "`r`n") -Encoding utf8NoBOM
Write-Output "已创建：$target\index.md"
Write-Output '把图片放进同一目录后，在 Markdown 中写 ![说明](图片文件名)，完成后运行 publish-article.ps1。'
