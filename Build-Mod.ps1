[CmdletBinding()]
param([string]$GameDirectory)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) {
    # The game's scanner uses APIs absent from the .NET Framework used by Windows PowerShell 5.1.
    $modernShell = Get-Command pwsh -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$modernShell) { throw 'Run Build-Mod.ps1 with PowerShell 7 to load the original game scanner.' }
    $forward = @('-NoProfile','-File',$PSCommandPath)
    if ($GameDirectory) { $forward += @('-GameDirectory',$GameDirectory) }
    & $modernShell.Source @forward
    if ($LASTEXITCODE -ne 0) { throw "PowerShell 7 build failed ($LASTEXITCODE)." }
    return
}
$dllName = 'DeepSpaceBilibili.dll'
$resourceName = 'DeepSpaceBilibili.Surface.js'

function Find-GameDirectory {
    $steamRoots = @(
        (Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam' -ErrorAction SilentlyContinue).InstallPath
        (Get-ItemProperty 'HKLM:\SOFTWARE\Valve\Steam' -ErrorAction SilentlyContinue).InstallPath
        (Get-ItemProperty 'HKCU:\Software\Valve\Steam' -ErrorAction SilentlyContinue).SteamPath
    ) | Where-Object {$_} | Select-Object -Unique
    foreach ($steam in $steamRoots) {
        $libraries = @($steam)
        $index = Join-Path $steam 'steamapps/libraryfolders.vdf'
        if (Test-Path -LiteralPath $index) {
            foreach ($match in [regex]::Matches([IO.File]::ReadAllText($index), '"path"\s+"([^"]+)"')) {
                $libraries += $match.Groups[1].Value.Replace('\\','\')
            }
        }
        foreach ($library in $libraries) {
            if (![IO.Directory]::Exists($library)) { continue }
            $acf = Join-Path $library 'steamapps/appmanifest_4348910.acf'
            if (!(Test-Path -LiteralPath $acf -PathType Leaf)) { continue }
            $install = [regex]::Match([IO.File]::ReadAllText($acf), '"installdir"\s+"([^"]+)"').Groups[1].Value
            $folder = Join-Path $library "steamapps/common/$install"
            if (Test-Path -LiteralPath (Join-Path $folder 'Probably Stolen.exe') -PathType Leaf) { return $folder }
        }
    }
    throw 'Steam app 4348910 was not found. Pass -GameDirectory with the installed Probably Stolen directory.'
}

function Find-Roslyn {
    $sdks = @(& dotnet --list-sdks)
    if ($LASTEXITCODE -ne 0) { throw 'Cannot list installed .NET SDKs.' }
    $candidates = foreach ($line in $sdks) {
        if ($line -match '^([\d.]+) \[(.+)\]$') {
            $path = Join-Path $Matches[2] "$($Matches[1])/Roslyn/bincore/csc.dll"
            if (Test-Path -LiteralPath $path) { [pscustomobject]@{Version=[version]$Matches[1]; Path=$path} }
        }
    }
    $compiler = $candidates | Sort-Object Version -Descending | Select-Object -First 1
    if (!$compiler) { throw 'A .NET SDK with Roslyn csc.dll is required.' }
    return $compiler.Path
}

if (!$GameDirectory) { $GameDirectory = Find-GameDirectory }
$managed = (Resolve-Path -LiteralPath (Join-Path $GameDirectory 'Probably Stolen_Data/Managed')).Path
$compiler = Find-Roslyn
$sources = @(Get-ChildItem -LiteralPath $PSScriptRoot -Filter '*.cs' -File | Sort-Object Name)
$references = @('mscorlib','netstandard','System','System.Core','Assembly-CSharp','0Harmony','com.rlabrecque.steamworks.net',
    'UnityEngine','UnityEngine.CoreModule','UnityEngine.UIModule','UnityEngine.UI','UnityEngine.IMGUIModule',
    'UnityEngine.TextRenderingModule','UnityEngine.InputLegacyModule','UnityEngine.Physics2DModule','UnityEngine.PhysicsModule')
$arguments = @('/nologo','/noconfig','/nostdlib+','/target:library','/optimize+','/deterministic+','/utf8output')
foreach ($name in $references) {
    $arguments += '/reference:' + (Resolve-Path -LiteralPath (Join-Path $managed "$name.dll")).Path
}

# The staging folder contains only this build. The current package is left usable if compilation or inspection fails.
$stage = Join-Path $PSScriptRoot ('.build-' + [Guid]::NewGuid().ToString('N'))
$stagedPackage = Join-Path $stage 'Package'
$scriptPath = Join-Path $stage $resourceName
$stagedDll = Join-Path $stagedPackage $dllName
$stagedManifest = Join-Path $stagedPackage 'manifest.xml'
$package = Join-Path $PSScriptRoot 'Package'
[void][IO.Directory]::CreateDirectory($stagedPackage)
try {
    & node (Join-Path $PSScriptRoot 'Offscreen/game-surface.mjs') $scriptPath
    if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $scriptPath -PathType Leaf)) { throw 'Game surface generation failed.' }
    $arguments += "/resource:$scriptPath,$resourceName"
    $arguments += "/out:$stagedDll"
    $arguments += $sources.FullName
    & dotnet $compiler @arguments
    if ($LASTEXITCODE -ne 0) { throw 'Mod compilation failed.' }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'manifest.xml') -Destination $stagedManifest

    # Read CLI metadata without activating the mod or creating Unity objects.
    [void][Reflection.Assembly]::LoadFrom((Join-Path $managed 'DseCecil.dll'))
    $assembly = [DseCecil.AssemblyDefinition]::ReadAssembly($stagedDll)
    try {
        $entries = @($assembly.MainModule.Types | Where-Object {
            $_.IsPublic -and !$_.IsAbstract -and 'IMod' -in $_.Interfaces.InterfaceType.FullName
        })
        if ($entries.Count -ne 1) { throw 'The DLL must expose exactly one public IMod entry point.' }
        $entry = $entries[0]
        $hooks = @($entry.Methods | Where-Object { $_.IsPublic -and !$_.IsStatic } | ForEach-Object FullName)
        foreach ($signature in @('Init(ModManifest)','OnEnable()','OnDisable()')) {
            if ("System.Void $($entry.FullName)::$signature" -notin $hooks) { throw "Missing IMod hook: $signature" }
        }
        $resource = $assembly.MainModule.Resources | Where-Object Name -eq $resourceName
        if (!$resource -or $resource.ResourceType -ne [DseCecil.ResourceType]::Embedded) { throw "Missing embedded resource: $resourceName" }
        $stream = $resource.GetResourceStream()
        try {
            if ($stream.Length -eq 0 -or (Get-FileHash -InputStream $stream).Hash -ne (Get-FileHash -LiteralPath $scriptPath).Hash) {
                throw 'Embedded JS does not match the generated surface.'
            }
        } finally { $stream.Dispose() }
    } finally { $assembly.Dispose() }

    # Use the scanner and manifest parser shipped with the installed game, using only the original Managed references.
    $game = [Reflection.Assembly]::LoadFrom((Join-Path $managed 'Assembly-CSharp.dll'))
    $parser = $game.GetType('ModLoader',$true).GetMethod('ParseManifestForTools')
    $parserArgs = [object[]]@("$stagedPackage",'')
    $manifest = $parser.Invoke($null,$parserArgs)
    if (!$manifest -or $parserArgs[1]) { throw "Manifest rejected: $($parserArgs[1])" }
    if ($manifest.ID -ne 'deep_space_bilibili_probe' -or $manifest.Assemblies.Count -ne 1 -or $manifest.Assemblies[0] -ne $dllName) {
        throw 'Manifest no longer identifies the installed mod or its DLL.'
    }
    $gameNames = [string[]](Get-ChildItem -LiteralPath $managed -File -Filter '*.dll' | ForEach-Object BaseName)
    $scan = $game.GetType('ModScanner',$true).GetMethod('Scan').Invoke($null,
        [object[]]@([string[]]@($stagedDll),$gameNames,"$stagedPackage",$true))
    if ($scan.Error -or $scan.Refused -or $scan.MethodsScanned -lt 1) {
        throw "Game scanner rejected the package: $($scan.Error) $($scan.FormatFindings(20))"
    }
    $undeclared = @($scan.Capabilities | Where-Object {$_ -notin $manifest.Capabilities})
    if ($undeclared.Count) { throw "Declare the detected capabilities: $($undeclared -join ', ')" }
    [void][IO.Directory]::CreateDirectory($package)
    foreach ($file in @($dllName,'manifest.xml')) {
        Copy-Item -LiteralPath (Join-Path $stagedPackage $file) -Destination (Join-Path $package $file) -Force
    }
    Write-Output "Built $($manifest.Name) v$($manifest.ModVersion): $package"
    Write-Output "IMod: $($entry.FullName). Embedded JS: $((Get-Item -LiteralPath $scriptPath).Length) bytes."
    Write-Output "Original game scanner: $($scan.MethodsScanned) methods; capabilities: $($scan.Capabilities -join ', ')."
    Write-Output "SHA256: $((Get-FileHash -LiteralPath (Join-Path $package $dllName)).Hash)"
} finally {
    foreach ($generated in @($scriptPath,$stagedDll,$stagedManifest)) {
        if (Test-Path -LiteralPath $generated -PathType Leaf) { [IO.File]::Delete($generated) }
    }
    [IO.Directory]::Delete($stagedPackage)
    [IO.Directory]::Delete($stage)
}
