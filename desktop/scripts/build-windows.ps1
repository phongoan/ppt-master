[CmdletBinding()]
param(
    [switch]$SkipFrontendBuild
)

$ErrorActionPreference = "Stop"
$desktopRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent $desktopRoot
$skillRoot = Join-Path $repoRoot "skills\ppt-master"
$entrypoint = Join-Path $skillRoot "scripts\desktop_backend.py"
$venvRoot = Join-Path $desktopRoot ".build-venv"
$venvPython = Join-Path $venvRoot "Scripts\python.exe"
$distRoot = Join-Path $desktopRoot "dist\pyinstaller"
$workRoot = Join-Path $desktopRoot "build\pyinstaller"
$bundleRoot = Join-Path $desktopRoot "src-tauri\binaries\backend"

if ($env:OS -ne "Windows_NT") {
    throw "This script must run on Windows; PyInstaller output and NSIS installers are Windows-specific."
}
foreach ($tool in @("node", "npm", "cargo")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Required tool '$tool' was not found on PATH. Install Node.js and the Rust MSVC toolchain first."
    }
}
if (-not (Test-Path $entrypoint)) {
    throw "Missing backend entrypoint: skills/ppt-master/scripts/desktop_backend.py"
}

$pythonCommand = $null
$pythonPrefix = @()
if (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3.12 -c "import sys; assert sys.version_info[:2] == (3, 12)"
    if ($LASTEXITCODE -eq 0) {
        $pythonCommand = "py"
        $pythonPrefix = @("-3.12")
    }
}
if (-not $pythonCommand) {
    if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
        throw "Python 3.12 is required. Install Python 3.12 and the Python launcher, or provide Python 3.12 as 'python'."
    }
    $version = & python -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')"
    if ($LASTEXITCODE -ne 0 -or $version -ne "3.12") {
        throw "Python 3.12 is required for the pinned Windows wheels; found '$version'."
    }
    $pythonCommand = "python"
}
$pythonBits = & $pythonCommand @pythonPrefix -c "import struct; print(struct.calcsize('P') * 8)"
if ($LASTEXITCODE -ne 0 -or $pythonBits -ne "64") {
    throw "A 64-bit Python interpreter is required for the x64 Windows desktop build."
}

if (-not (Test-Path $venvPython)) {
    New-Item -ItemType Directory -Force -Path $venvRoot | Out-Null
    & $pythonCommand @pythonPrefix -m venv $venvRoot
    if ($LASTEXITCODE -ne 0) { throw "Could not create the desktop build environment." }
}

& $venvPython -m pip install --disable-pip-version-check -r (Join-Path $desktopRoot "requirements-build.txt")
if ($LASTEXITCODE -ne 0) { throw "Could not install the pinned desktop build dependencies." }

New-Item -ItemType Directory -Force -Path $distRoot, $workRoot | Out-Null
& $venvPython -m PyInstaller --noconfirm --clean --distpath $distRoot --workpath $workRoot `
    (Join-Path $PSScriptRoot "ppt-master-backend.spec")
if ($LASTEXITCODE -ne 0) { throw "PyInstaller failed to build the desktop backend." }

$builtBackend = Join-Path $distRoot "ppt-master-backend"
if (-not (Test-Path (Join-Path $builtBackend "ppt-master-backend.exe"))) {
    throw "PyInstaller finished without the expected backend executable."
}
$backendExecutable = Join-Path $builtBackend "ppt-master-backend.exe"
$bundledSkill = Join-Path $builtBackend "_internal\skill"
if (-not (Test-Path (Join-Path $bundledSkill "scripts\svg_quality_checker.py"))) {
    throw "PyInstaller output is missing the bundled PPT Master skill resources."
}
& $venvPython (Join-Path $PSScriptRoot "verify-backend.py") --backend $backendExecutable
if ($LASTEXITCODE -ne 0) { throw "The frozen backend failed its isolated JSON/checker/PPTX smoke test." }
if (Test-Path $bundleRoot) { Remove-Item -Recurse -Force $bundleRoot }
New-Item -ItemType Directory -Force -Path $bundleRoot | Out-Null
Get-ChildItem -Force $builtBackend | Copy-Item -Destination $bundleRoot -Recurse -Force

if (-not $SkipFrontendBuild) {
    Push-Location $desktopRoot
    try {
        npm ci
        if ($LASTEXITCODE -ne 0) { throw "Could not install the locked desktop frontend dependencies." }
        & $venvPython (Join-Path $PSScriptRoot "generate-icon.py")
        if ($LASTEXITCODE -ne 0) { throw "Could not generate the Windows application icon." }
        npm run tauri -- build --target x86_64-pc-windows-msvc
        if ($LASTEXITCODE -ne 0) { throw "Tauri could not create the Windows NSIS installer." }
    }
    finally {
        Pop-Location
    }
}

if ($SkipFrontendBuild) {
    Write-Host "Packaged backend built and verified. Frontend/installer build was skipped."
} else {
    $installerRoot = Join-Path $desktopRoot "src-tauri\target\x86_64-pc-windows-msvc\release\bundle\nsis"
    $installers = @(Get-ChildItem -Path $installerRoot -Filter "*-setup.exe" -File)
    if ($installers.Count -eq 0) { throw "Tauri finished without the expected NSIS installer." }
    Write-Host "Windows installer built: $($installers.FullName -join ', ')"
}
