param(
    [string]$Python = "python"
)

$ErrorActionPreference = "Stop"
$root = Join-Path $env:USERPROFILE ".rdc\voice"
$venv = Join-Path $root ".venv"
$venvPython = Join-Path $venv "Scripts\python.exe"

New-Item -ItemType Directory -Force -Path $root | Out-Null

if (-not (Test-Path $venvPython)) {
    & $Python -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw "Failed to create RDC voice virtual environment." }
}

& $venvPython -m pip install --disable-pip-version-check "faster-whisper==1.2.1" "sounddevice==0.5.6"
if ($LASTEXITCODE -ne 0) { throw "Failed to install RDC voice dependencies." }

& $venvPython -c "import faster_whisper, sounddevice; print('RDC voice runtime ready: faster-whisper ' + faster_whisper.__version__)"
if ($LASTEXITCODE -ne 0) { throw "RDC voice runtime check failed." }

Write-Output "RDC voice runtime ready: $venvPython"
