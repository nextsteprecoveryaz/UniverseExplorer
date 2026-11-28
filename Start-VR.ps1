param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'

& (Join-Path $PSScriptRoot 'Start-UniverseExplorer.ps1') -NoBrowser

function Find-SteamVRRoot {
    $candidates = [Collections.Generic.List[string]]::new()
    foreach ($process in @(Get-Process -Name vrmonitor -ErrorAction SilentlyContinue)) {
        try {
            if ($process.Path) { $candidates.Add([IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $process.Path) '..\..'))) }
        } catch { }
    }
    # OpenVR also records installations in non-default Steam libraries.
    if ($env:LOCALAPPDATA) {
        try {
            $paths = Get-Content -LiteralPath (Join-Path $env:LOCALAPPDATA 'openvr\openvrpaths.vrpath') -Raw -ErrorAction Stop | ConvertFrom-Json
            foreach ($path in $paths.runtime) { if ($path) { $candidates.Add($path) } }
        } catch { }
    }
    $steamLocations = @(
        (Get-ItemProperty -LiteralPath 'HKCU:\Software\Valve\Steam' -Name SteamPath -ErrorAction SilentlyContinue).SteamPath,
        (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\WOW6432Node\Valve\Steam' -Name InstallPath -ErrorAction SilentlyContinue).InstallPath,
        (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Valve\Steam' -Name InstallPath -ErrorAction SilentlyContinue).InstallPath
    )
    if (${env:ProgramFiles(x86)}) { $steamLocations += Join-Path ${env:ProgramFiles(x86)} 'Steam' }
    if ($env:ProgramFiles) { $steamLocations += Join-Path $env:ProgramFiles 'Steam' }
    foreach ($path in $steamLocations) { if ($path) { $candidates.Add((Join-Path $path 'steamapps\common\SteamVR')) } }
    foreach ($path in $candidates) {
        if (Test-Path -LiteralPath (Join-Path $path 'bin\win64\vrmonitor.exe')) { return $path }
    }
    return $null
}

function Invoke-SteamVRCommand {
    param([string]$Executable, [string]$Arguments, [int]$TimeoutMs)
    $process = [Diagnostics.Process]::new()
    $process.StartInfo = [Diagnostics.ProcessStartInfo]::new()
    $process.StartInfo.FileName = $Executable
    $process.StartInfo.Arguments = $Arguments
    $process.StartInfo.WorkingDirectory = Split-Path -Parent $Executable
    $process.StartInfo.UseShellExecute = $false
    $process.StartInfo.CreateNoWindow = $true
    $process.StartInfo.RedirectStandardOutput = $true
    $process.StartInfo.RedirectStandardError = $true
    try {
        if (-not $process.Start()) { return $null }
        $output = $process.StandardOutput.ReadToEndAsync()
        $errors = $process.StandardError.ReadToEndAsync()
        if (-not $process.WaitForExit($TimeoutMs)) { return $null }
        return @{ ExitCode = $process.ExitCode; Output = $output.GetAwaiter().GetResult() }
    } finally {
        # Only terminate the short-lived helper started here, never SteamVR itself.
        try { if (-not $process.HasExited) { $process.Kill() } } catch { }
        $process.Dispose()
    }
}

Write-Output 'The normal Universe Explorer app opens for your VR desktop screen.'
Write-Output 'In the headset: open SteamVR Desktop, select this browser, then choose Theater Screen and enlarge it.'
if (-not $NoBrowser) {
    # Use the same browser/profile as Launch.cmd so existing app preferences stay available.
    Start-Process 'http://127.0.0.1:8765/?vr=desktop'
}
try {
    # Desktop/Theater does not depend on which OpenXR runtime is selected.
    $steamRoot = Find-SteamVRRoot
    if (-not $steamRoot) { throw 'SteamVR was not found.' }
    if (-not (Get-Process -Name vrmonitor -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath (Join-Path $steamRoot 'bin\win64\vrmonitor.exe') -WindowStyle Hidden
    }
    if (-not $NoBrowser) {
        $vrCommand = Join-Path $steamRoot 'bin\win64\vrcmd.exe'
        if (-not (Test-Path -LiteralPath $vrCommand)) { throw 'SteamVR desktop command is unavailable.' }
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $shown = $false
        while ($timer.ElapsedMilliseconds -lt 10000) {
            $remaining = [int](10000 - $timer.ElapsedMilliseconds)
            $result = Invoke-SteamVRCommand $vrCommand '--background --overlays --exitafterone' ([Math]::Max(1, [Math]::Min(1500, $remaining)))
            $desktopKey = $null
            if ($result -and $result.ExitCode -eq 0) {
                foreach ($line in ($result.Output -split "`n")) {
                    if ($line -match "^'(system\.desktop\.\d+)' -- .*VROverlayType_Dashboard_Main\s*$") { $desktopKey = $Matches[1]; break }
                }
            }
            $remaining = [int](10000 - $timer.ElapsedMilliseconds)
            if ($desktopKey -and $remaining -gt 0) {
                $result = Invoke-SteamVRCommand $vrCommand "--background --showdashboard $desktopKey --exitafterone" ([Math]::Max(1, [Math]::Min(1500, $remaining)))
                if ($result -and $result.ExitCode -eq 0) { $shown = $true; break }
            }
            $remaining = [int](10000 - $timer.ElapsedMilliseconds)
            if ($remaining -gt 0) { Start-Sleep -Milliseconds ([Math]::Min(400, $remaining)) }
        }
        if (-not $shown) { throw 'SteamVR desktop is not ready yet.' }
    }
} catch {
    Write-Warning 'The app is ready. Open SteamVR Desktop from the headset Menu button, then select the browser and Theater Screen.'
}
