param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'

& (Join-Path $PSScriptRoot 'Start-UniverseExplorer.ps1') -NoBrowser

# Start the selected runtime without changing the user's OpenXR configuration.
$runtime = (Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Khronos\OpenXR\1' -Name ActiveRuntime -ErrorAction SilentlyContinue).ActiveRuntime
if ($runtime -and [IO.Path]::GetFileName($runtime) -eq 'steamxr_win64.json') {
    $monitor = Join-Path (Split-Path -Parent $runtime) 'bin\win64\vrmonitor.exe'
    if ((Test-Path -LiteralPath $monitor) -and -not (Get-Process -Name vrmonitor -ErrorAction SilentlyContinue)) {
        Start-Process -FilePath $monitor -WindowStyle Hidden
    }
}

Write-Output 'Connect Quest Link in the headset, then choose Enter VR in the browser.'
if (-not $NoBrowser) {
    $edge = @(
        (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
        (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
    ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if ($edge) {
        Start-Process -FilePath $edge -ArgumentList '--new-window', 'http://127.0.0.1:8765/vr'
    } else {
        Start-Process 'http://127.0.0.1:8765/vr'
    }
}
