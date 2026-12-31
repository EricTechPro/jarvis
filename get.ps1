# Jarvis one-line installer for Windows 10 and 11 (stock Windows PowerShell 5.1 and the built-in curl.exe).
#
#   curl.exe -fsSL https://raw.githubusercontent.com/EricTechPro/jarvis/main/get.ps1 | powershell -NoProfile -ExecutionPolicy Bypass -Command -
#
# Downloads the latest release's installer, runs it silently (per user, no admin prompt) and opens Jarvis.
# The download is checked against the release's published SHA-256 first (its SHA256SUMS file, or the digest GitHub's
# API lists for the file on releases without one). A mismatch always stops the install. The checksum comes from GitHub
# too, so it catches a damaged or swapped file, not a taken-over GitHub account.
# Use curl.exe, not curl: in Windows PowerShell 5.1, curl is an alias for Invoke-WebRequest.
#
# Environment:
#   JARVIS_VERSION   install that release (for example v0.2.0) instead of the latest
#   JARVIS_REPO      GitHub owner/repo to download from (default EricTechPro/jarvis)
#   JARVIS_URL       exact installer URL to use instead, not checksummed
#   JARVIS_NO_OPEN   set to 1 to install without starting Jarvis
#   JARVIS_ALLOW_UNVERIFIED   set to 1 to install even when no checksum can be found (never past a mismatch)
#
# Read from stdin, PowerShell runs each complete statement as soon as it has it, so everything sits in one
# script block that closes on the last line: a download cut off halfway through runs nothing. Keep this file
# ASCII; Windows PowerShell reads piped text in the console code page.

& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'

  # Keep in step with the "Attach to a draft release" step in .github/workflows/release.yml.
  $name = 'Jarvis-windows-x64-setup.exe'
  $repo = if ($env:JARVIS_REPO) { $env:JARVIS_REPO } else { 'EricTechPro/jarvis' }
  $url = $env:JARVIS_URL
  if (-not $url) {
    if ($env:JARVIS_VERSION) {
      $files = "https://github.com/$repo/releases/download/$($env:JARVIS_VERSION)"
      $api = "https://api.github.com/repos/$repo/releases/tags/$($env:JARVIS_VERSION)"
    } else {
      $files = "https://github.com/$repo/releases/latest/download"
      $api = "https://api.github.com/repos/$repo/releases/latest"
    }
    $url = "$files/$name"
  }

  # Fetches a small file; $true when it arrived. No 2>$null on curl: with 'Stop', 5.1 turns redirected stderr into an error.
  $tryGet = {
    param($from, $to)
    $c = Get-Command curl.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) {
      & $c.Source -fsL --max-time 30 $from -o $to
      return ($LASTEXITCODE -eq 0)
    }
    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $from -OutFile $to -UseBasicParsing -TimeoutSec 30
      return $true
    } catch { return $false }
  }

  if (-not [Environment]::Is64BitOperatingSystem) {
    Write-Host 'error: Jarvis needs 64-bit Windows.' -ForegroundColor Red
    exit 1
  }

  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('jarvis-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  $setup = Join-Path $tmp $name

  try {
    Write-Host 'Jarvis installer'
    Write-Host "-> downloading $url"
    $curl = Get-Command curl.exe -CommandType Application -ErrorAction SilentlyContinue
    if ($curl) {
      & $curl.Source -fsSL $url -o $setup
      if ($LASTEXITCODE -ne 0) { throw "download failed: $url (curl exit code $LASTEXITCODE)" }
    } else {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $url -OutFile $setup -UseBasicParsing
    }
    if (-not (Test-Path $setup) -or (Get-Item $setup).Length -lt 1MB) { throw "download failed: $url" }

    if ($env:JARVIS_URL) {
      Write-Host "warning: JARVIS_URL is set, so the file isn't checked against a published checksum." -ForegroundColor Yellow
    } else {
      # SHA256SUMS first: a plain download, while GitHub's API allows 60 requests an hour per address.
      $want = $null
      $sums = Join-Path $tmp 'SHA256SUMS'
      if (& $tryGet "$files/SHA256SUMS" $sums) {
        foreach ($line in (Get-Content $sums)) {
          if (-not $want -and $line -match '^([0-9a-fA-F]{64})\s+\*?(\S+)\s*$' -and $Matches[2] -eq $name) { $want = $Matches[1] }
        }
      }
      if (-not $want) {
        $json = Join-Path $tmp 'release.json'
        if (& $tryGet $api $json) {
          try {
            $release = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
            $asset = $release.assets | Where-Object { $_.name -eq $name } | Select-Object -First 1
            if ("$($asset.digest)" -match '^sha256:([0-9a-fA-F]{64})$') { $want = $Matches[1] }
          } catch { $want = $null }
        }
      }
      if ($want) {
        # Not Get-FileHash: 5.1 can fail to load it when it's started from PowerShell 7.
        $sha = New-Object Security.Cryptography.SHA256CryptoServiceProvider
        $stream = [IO.File]::OpenRead($setup)
        try { $got = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') } finally { $stream.Dispose() }
        if ($got -ne $want) {
          throw "the download doesn't match its published checksum, so nothing was installed. Try again; if it keeps happening, report it. Expected $($want.ToLower()), got $($got.ToLower())"
        }
        Write-Host '-> checksum matches'
      } elseif ($env:JARVIS_ALLOW_UNVERIFIED -eq '1') {
        Write-Host "warning: no checksum found for $name; installing it unchecked (JARVIS_ALLOW_UNVERIFIED=1)." -ForegroundColor Yellow
      } else {
        throw "couldn't get the checksum for $name from GitHub, so nothing was installed. Try again in a while (GitHub limits how often it answers), or set JARVIS_ALLOW_UNVERIFIED=1 to install without the check."
      }
    }

    # Close a running copy and its helpers (jarvis-node, jarvis-voice, jarvis-hands) so the installer can replace
    # them (roamies: the program names before the rename).
    $dirs = @((Join-Path $env:LOCALAPPDATA 'Jarvis'), (Join-Path $env:ProgramFiles 'Jarvis'))
    Get-Process -Name jarvis, jarvis-*, roamies, roamies-* -ErrorAction SilentlyContinue | Where-Object {
      $p = $_.Path; $p -and ($dirs | Where-Object { $p.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) })
    } | Stop-Process -Force -ErrorAction SilentlyContinue

    Write-Host '-> installing'
    $proc = Start-Process -FilePath $setup -ArgumentList '/S' -Wait -PassThru
    if ($proc.ExitCode -ne 0) { throw "the installer failed (exit code $($proc.ExitCode))" }

    $app = $dirs | ForEach-Object { Join-Path $_ 'jarvis.exe' } | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $app) { throw 'the installer finished, but Jarvis is not where it should be' }
    # The programs an install from before the rename left beside it (roamies.exe and its helpers): unused now.
    Get-ChildItem (Split-Path $app) -Filter 'roamies*.exe' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue

    if ($env:JARVIS_NO_OPEN -ne '1') { Start-Process -FilePath $app }
    Write-Host "Jarvis is installed in $(Split-Path $app)" -ForegroundColor Green
  } catch {
    Write-Host "error: $($_.Exception.Message)" -ForegroundColor Red
    exit 1
  } finally {
    Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  }
}

