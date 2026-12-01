#Requires -Version 7.0
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$package = Join-Path (Split-Path $PSScriptRoot) 'Package'
$manifest = ([xml](Get-Content -LiteralPath (Join-Path $package 'manifest.xml') -Raw)).Manifest
$content = (Resolve-Path -LiteralPath $package).Path.Replace('\','/')
$preview = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'wall-tv.jpg')).Path.Replace('\','/')
$output = Join-Path $PSScriptRoot 'workshop.local.vdf'
$description = (Get-Content -LiteralPath (Join-Path $PSScriptRoot 'description.bbcode') -Raw).TrimEnd()
$itemId = '0'
$visibility = '2'
if (Test-Path -LiteralPath $output) {
    $old = Get-Content -LiteralPath $output -Raw
    if ($old -notmatch '"publishedfileid"\s+"(\d+)"') { throw '无法读取已有作品 ID，请检查原 VDF。' }
    $itemId = $Matches[1]
    if ($old -notmatch '"visibility"\s+"([0-3])"') { throw '无法读取已有可见性，请检查原 VDF。' }
    $visibility = $Matches[1]
}
$expected = @('manifest.xml', [string]$manifest.Assemblies.Assembly)
$actual = @(Get-ChildItem -LiteralPath $package -Force | ForEach-Object Name)
if (Compare-Object $expected $actual) { throw '请确认 Package 只有清单和模组 DLL。' }
if ($description.Contains('"') -or $description.Contains('\')) { throw '工坊正文含有需要 VDF 转义的字符。' }
@"
"workshopitem"
{
    "appid" "4348910"
    "publishedfileid" "$itemId"
    "contentfolder" "$content"
    "previewfile" "$preview"
    "visibility" "$visibility"
    "title" "$($manifest.Name)"
    "description" "$description"
    "changenote" "$($manifest.ModVersion)"
}
"@ | Set-Content -LiteralPath $output -Encoding utf8NoBOM
Write-Output "已准备 $output"
