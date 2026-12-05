#requires -Version 5.1

# .\build.ps1 dev                         debug binary only
# .\build.ps1                             release installer
# .\build.ps1 release --target <triple>   release for one Windows target

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if ($env:OS -ne 'Windows_NT') {
    throw 'build.ps1 must be run on Windows.'
}

function Invoke-Checked {
    param(
        [Parameter(Mandatory = $true)]
        [string] $CommandName,
        [string[]] $CommandArguments = @()
    )

    & $CommandName @CommandArguments
    if ($LASTEXITCODE -ne 0) {
        throw "$CommandName exited with code $LASTEXITCODE."
    }
}

function Get-RustHost {
    $Version = & rustc -vV
    if ($LASTEXITCODE -ne 0) {
        throw "rustc exited with code $LASTEXITCODE."
    }
    $HostLine = $Version | Where-Object { $_ -match '^host:\s+(\S+)$' } | Select-Object -First 1
    if (-not $HostLine) {
        throw 'Could not determine the Rust host target from rustc -vV.'
    }
    return $Matches[1]
}

function Get-RemoteFile {
    param(
        [Parameter(Mandatory = $true)]
        [string] $Uri,
        [Parameter(Mandatory = $true)]
        [string] $Destination
    )

    $LastError = $null
    for ($Attempt = 1; $Attempt -le 3; $Attempt++) {
        try {
            Invoke-WebRequest -Uri $Uri -OutFile $Destination -UseBasicParsing
            return
        } catch {
            $LastError = $_
            if ($Attempt -lt 3) {
                Write-Warning "Download failed ($Attempt/3): $Uri"
            }
        }
    }
    throw $LastError
}

function Build-Sidecar {
    param(
        [Parameter(Mandatory = $true)]
        [string] $SidecarRoot
    )

    $Esbuild = $env:ESBUILD
    if (-not $Esbuild) {
        $EsbuildCommand = Get-Command esbuild -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($EsbuildCommand) {
            $Esbuild = $EsbuildCommand.Source
        } else {
            $LocalEsbuild = Join-Path $SidecarRoot 'node_modules\.bin\esbuild.cmd'
            if (Test-Path -LiteralPath $LocalEsbuild) {
                $Esbuild = $LocalEsbuild
            }
        }
    }
    if (-not $Esbuild) {
        throw 'esbuild not found; run npm ci in the sidecar directory or set ESBUILD to the esbuild executable.'
    }

    $Dist = Join-Path $SidecarRoot 'dist'
    if (Test-Path -LiteralPath $Dist) {
        Remove-Item -LiteralPath $Dist -Recurse -Force
    }
    $NodeModules = Join-Path $Dist 'node_modules'
    New-Item -ItemType Directory -Path $NodeModules -Force | Out-Null

    $WebExternals = @(
        '--external:@mozilla/readability'
        '--external:turndown'
        '--external:turndown-plugin-gfm'
        '--external:unpdf'
    )
    $CommonArguments = @(
        '--bundle'
        '--platform=node'
        '--format=esm'
        '--target=node22'
        '--external:@huggingface/transformers'
        '--external:ogg-opus-decoder'
        "--banner:js=import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);"
        '--log-level=warning'
    )

    Push-Location $SidecarRoot
    try {
        foreach ($Entry in @('sidekick.mjs', 'agentrun.mjs')) {
            $Output = "dist/$([System.IO.Path]::GetFileNameWithoutExtension($Entry)).mjs"
            Invoke-Checked $Esbuild (@($Entry) + $CommonArguments + @("--outfile=$Output") + $WebExternals)
        }

        Invoke-Checked 'node' @('rebrand.mjs', 'dist/sidekick.mjs', 'dist/agentrun.mjs')

        $CopyDependencies = @'
const fs = require('node:fs'), path = require('node:path');
const done = new Set();
function copy(name, from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const src = path.join(dir, 'node_modules', name);
    if (fs.existsSync(path.join(src, 'package.json'))) {
      if (dir !== process.cwd() || done.has(name)) return;
      done.add(name);
      fs.cpSync(src, path.join('dist/node_modules', name), { recursive: true, dereference: true });
      const pkg = JSON.parse(fs.readFileSync(path.join(src, 'package.json'), 'utf8'));
      for (const dep of Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies })) copy(dep, src);
      return;
    }
    if (dir === process.cwd()) return console.error(`bundle: ${name} isn't installed; web_fetch will read pages as plain text`);
  }
}
for (const name of process.argv.slice(1)) copy(name, process.cwd());
'@
        $WebDependencies = @('linkedom', '@mozilla/readability', 'turndown', 'turndown-plugin-gfm', 'unpdf')
        Invoke-Checked 'node' (@('-e', $CopyDependencies, '--') + $WebDependencies)

        $Beats = Join-Path $SidecarRoot 'dist\beats'
        New-Item -ItemType Directory -Path $Beats -Force | Out-Null
        Copy-Item -LiteralPath (Join-Path $SidecarRoot 'beats\index.json') -Destination $Beats
        $BeatAudio = @(Get-ChildItem -LiteralPath (Join-Path $SidecarRoot 'beats') -Filter '*.pcm' -File)
        if ($BeatAudio.Count -eq 0) {
            throw 'No beat audio files found in the sidecar beats directory.'
        }
        foreach ($Beat in $BeatAudio) {
            Copy-Item -LiteralPath $Beat.FullName -Destination $Beats
        }
        [System.IO.File]::WriteAllText((Join-Path $Dist 'package.json'), '{"type":"module"}')
    } finally {
        Pop-Location
    }
}

function Install-NodeRuntime {
    param(
        [Parameter(Mandatory = $true)]
        [string] $Target,
        [Parameter(Mandatory = $true)]
        [string] $BinariesRoot
    )

    # Keep this version in sync with sidecar/fetch-node.sh.
    $NodeVersion = 'v24.22.2'
    switch ($Target) {
        'x86_64-pc-windows-msvc' { $NodePlatform = 'win-x64'; break }
        'aarch64-pc-windows-msvc' { $NodePlatform = 'win-arm64'; break }
        default { throw "fetch-node: no Windows Node build for $Target" }
    }

    $Name = "node-$NodeVersion-$NodePlatform"
    $NodePath = Join-Path $BinariesRoot "jarvis-node-$Target.exe"
    $Stamp = "$NodePath.version"
    if ((Test-Path -LiteralPath $NodePath) -and (Test-Path -LiteralPath $Stamp)) {
        if ([System.IO.File]::ReadAllText($Stamp).Trim() -eq $NodeVersion) {
            return
        }
    }

    New-Item -ItemType Directory -Path $BinariesRoot -Force | Out-Null
    $TempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("jarvis-node-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $TempRoot | Out-Null
    $ProgressPreference = 'SilentlyContinue'
    try {
        $ArchiveName = "$Name.zip"
        $Archive = Join-Path $TempRoot $ArchiveName
        $Sums = Join-Path $TempRoot 'SHASUMS256.txt'
        $BaseUri = "https://nodejs.org/dist/$NodeVersion"
        Write-Host "fetch-node: $Name"
        Get-RemoteFile -Uri "$BaseUri/$ArchiveName" -Destination $Archive
        Get-RemoteFile -Uri "$BaseUri/SHASUMS256.txt" -Destination $Sums

        $ChecksumLine = Get-Content -LiteralPath $Sums | Where-Object { $_ -match "  $([regex]::Escape($ArchiveName))$" } | Select-Object -First 1
        $ExpectedHash = if ($ChecksumLine) { ($ChecksumLine.Trim() -split '\s+')[0] } else { '' }
        $ActualHash = (Get-FileHash -LiteralPath $Archive -Algorithm SHA256).Hash
        if (-not $ExpectedHash -or $ExpectedHash -ne $ActualHash) {
            throw "fetch-node: checksum mismatch for $ArchiveName"
        }

        Expand-Archive -LiteralPath $Archive -DestinationPath $TempRoot
        Copy-Item -LiteralPath (Join-Path $TempRoot "$Name\node.exe") -Destination $NodePath -Force
        [System.IO.File]::WriteAllText($Stamp, $NodeVersion)
    } finally {
        Remove-Item -LiteralPath $TempRoot -Recurse -Force
    }
}

foreach ($RequiredCommand in @('cargo', 'rustc', 'node')) {
    if (-not (Get-Command $RequiredCommand -ErrorAction SilentlyContinue)) {
        throw "$RequiredCommand was not found on PATH."
    }
}

$BuildArguments = @($args)
$Mode = 'release'
if ($BuildArguments.Count -gt 0 -and $BuildArguments[0] -in @('dev', 'release')) {
    $Mode = $BuildArguments[0]
    $BuildArguments = @($BuildArguments | Select-Object -Skip 1)
}
if ($Mode -ne 'dev' -and -not (Get-Command cargo-tauri -ErrorAction SilentlyContinue)) {
    throw 'Tauri CLI is not installed. Run: cargo install tauri-cli --version "^2" --locked'
}

$Target = $null
for ($Index = 0; $Index -lt $BuildArguments.Count; $Index++) {
    if ($BuildArguments[$Index] -eq '--target') {
        if ($Index + 1 -ge $BuildArguments.Count) {
            throw '--target requires a Rust target triple.'
        }
        $Target = $BuildArguments[$Index + 1]
        $Index++
    }
}
if (-not $Target) {
    $Target = Get-RustHost
}
if ($Target -notin @('x86_64-pc-windows-msvc', 'aarch64-pc-windows-msvc')) {
    throw "build.ps1 only supports Windows targets; got $Target."
}

$TauriRoot = $PSScriptRoot
$SharedRoot = Join-Path $TauriRoot '..'
$SidecarRoot = Join-Path $TauriRoot 'sidecar'
$RustRoot = Join-Path $TauriRoot 'src-tauri'
$BinariesRoot = Join-Path $RustRoot 'binaries'

Push-Location $TauriRoot
try {
    $Dist = Join-Path $TauriRoot 'dist'
    if (Test-Path -LiteralPath $Dist) {
        Remove-Item -LiteralPath $Dist -Recurse -Force
    }
    New-Item -ItemType Directory -Path $Dist | Out-Null
    Copy-Item -LiteralPath (Join-Path $SharedRoot 'desktop.html') -Destination $Dist
    foreach ($Directory in @('jarvis', 'onboarding', 'panel')) {
        Copy-Item -LiteralPath (Join-Path $SharedRoot $Directory) -Destination $Dist -Recurse
    }

    Build-Sidecar -SidecarRoot $SidecarRoot
    Install-NodeRuntime -Target $Target -BinariesRoot $BinariesRoot

    New-Item -ItemType Directory -Path $BinariesRoot -Force | Out-Null
    $VcruntimeRoot = Join-Path $RustRoot 'vcruntime'
    New-Item -ItemType Directory -Path $VcruntimeRoot -Force | Out-Null
    $SystemRoot = if ($env:SYSTEMROOT) { $env:SYSTEMROOT } else { 'C:\Windows' }
    $System32 = Join-Path $SystemRoot 'System32'
    if ($env:PROCESSOR_ARCHITEW6432) {
        $System32 = Join-Path $SystemRoot 'Sysnative'
    }
    foreach ($Dll in @('msvcp140.dll', 'msvcp140_1.dll', 'vcruntime140.dll', 'vcruntime140_1.dll')) {
        Copy-Item -LiteralPath (Join-Path $System32 $Dll) -Destination $VcruntimeRoot -Force
    }

    foreach ($Helper in @('voice', 'hands')) {
        $Manifest = Join-Path $RustRoot "$Helper-win\Cargo.toml"
        Invoke-Checked 'cargo' @('build', '--release', '--locked', '--manifest-path', $Manifest, '--target', $Target)
        $HelperBinary = Join-Path $RustRoot "$Helper-win\target\$Target\release\jarvis-$Helper.exe"
        $Destination = Join-Path $BinariesRoot "jarvis-$Helper-$Target.exe"
        Copy-Item -LiteralPath $HelperBinary -Destination $Destination -Force
    }

    Push-Location $RustRoot
    try {
        if ($Mode -eq 'dev') {
            Invoke-Checked 'cargo' (@('build') + $BuildArguments)
        } else {
            $CargoArguments = @('tauri', 'build')
            if (-not [string]::IsNullOrWhiteSpace($env:TAURI_BUNDLES)) {
                $CargoArguments += @('--bundles', $env:TAURI_BUNDLES)
            }
            $CargoArguments += $BuildArguments
            Invoke-Checked 'cargo' $CargoArguments
        }
    } finally {
        Pop-Location
    }
} finally {
    Pop-Location
}
