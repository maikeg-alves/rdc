param(
    [string]$Ref = "8fc22dd0255aebf05d1aa777dd2920ebdcdd472a",
    [string]$Python = "python"
)

$ErrorActionPreference = "Stop"
$root = Join-Path $env:USERPROFILE ".rdc\freefall"
$venv = Join-Path $root ".venv"
$venvPython = Join-Path $venv "Scripts\python.exe"
$freefall = Join-Path $venv "Scripts\freefall.exe"

New-Item -ItemType Directory -Force -Path $root | Out-Null

if (-not (Test-Path $venvPython)) {
    & $Python -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw "Failed to create Freefall virtual environment." }
}

$source = "freefall[voice] @ git+https://github.com/walidboulanouar/freefall.git@$Ref"
& $venvPython -m pip install --disable-pip-version-check $source
if ($LASTEXITCODE -ne 0) { throw "Failed to install Freefall." }

& $freefall --version
if ($LASTEXITCODE -ne 0) { throw "Freefall executable check failed." }

Write-Output "Freefall runtime ready: $freefall"
Write-Output "Pinned upstream commit: $Ref"
