# blannn - verificador de entorno para compilar (Windows 10/11, incluido LTSC).
# Uso:  npm run doctor      (o: powershell -ExecutionPolicy Bypass -File scripts\check-env.ps1)
# Solo ASCII a proposito: PowerShell 5.1 lee mal los acentos en archivos sin BOM.

$ErrorActionPreference = 'SilentlyContinue'
$script:fails = 0
$script:warns = 0

function Ok($m)   { Write-Host ("[ OK ]  " + $m) -ForegroundColor Green }
function Bad($m, $fix) {
    Write-Host ("[FALTA] " + $m) -ForegroundColor Red
    Write-Host ("        Solucion: " + $fix) -ForegroundColor Yellow
    $script:fails++
}
function Warn($m, $fix) {
    Write-Host ("[AVISO] " + $m) -ForegroundColor Yellow
    if ($fix) { Write-Host ("        " + $fix) -ForegroundColor Yellow }
    $script:warns++
}

Write-Host ""
Write-Host "== blannn: comprobacion del entorno ==" -ForegroundColor Cyan
Write-Host ""

# --- Windows ---------------------------------------------------------------
$build = [Environment]::OSVersion.Version.Build
if ($build -ge 17763) { Ok ("Windows build " + $build + " (minimo 17763 = Windows 10 1809)") }
else { Bad ("Windows build " + $build + " es anterior a 17763") "blannn necesita Windows 10 1809 o superior (LTSC 2019+)." }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin) { Warn "Esta ventana de PowerShell es de ADMINISTRADOR." "Recomendado: cierrala y abre una normal (Win+R, powershell), para probar igual que tus amigos." }
else { Ok "PowerShell normal (sin administrador)" }

# --- Git / Node / npm ------------------------------------------------------
if (Get-Command git -ErrorAction SilentlyContinue) { Ok (git --version) }
else { Bad "Git no encontrado" "Instala Git desde git-scm.com/download/win y abre una terminal NUEVA." }

if (Get-Command node -ErrorAction SilentlyContinue) {
    $nv = (node -v)
    $major = 0
    [void][int]::TryParse(($nv.TrimStart('v').Split('.')[0]), [ref]$major)
    if ($major -ge 20) { Ok ("Node " + $nv) }
    else { Bad ("Node " + $nv + " es muy antiguo (se necesita 20 o mayor)") "Instala la version LTS desde nodejs.org." }
} else { Bad "Node.js no encontrado" "Instala la version LTS desde nodejs.org y abre una terminal NUEVA." }

$npmv = (npm -v 2>$null)
if ($npmv) { Ok ("npm " + $npmv) }
else { Bad "npm no se pudo ejecutar" "Si dice que la ejecucion de scripts esta deshabilitada: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned (responde S)." }

# --- Rust ------------------------------------------------------------------
if ((Get-Command rustc -ErrorAction SilentlyContinue) -and (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Ok (rustc --version)
    $tc = (rustup show active-toolchain 2>$null) -join ' '
    if ($tc -match 'msvc') { Ok ("Toolchain: " + $tc) }
    else { Bad ("Toolchain de Rust no es MSVC: " + $tc) "Ejecuta: rustup default stable-msvc" }
} else { Bad "Rust (rustc/cargo) no encontrado" "Descarga rustup-init.exe desde rustup.rs, elige la opcion 1 y abre una terminal NUEVA." }

# --- Compilador C++ (el que fallo: link.exe) -------------------------------
# Sin -latest a proposito: si hay varias instalaciones de Visual Studio (p.ej. Community 2026
# sin C++ y Build Tools 2022 con C++), -latest solo mira la mas nueva y daria un falso negativo.
$vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
$vsPath = $null
if (Test-Path $vswhere) {
    $vsPath = (& $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null | Select-Object -First 1)
}
if ($vsPath) {
    $link = Get-ChildItem (Join-Path $vsPath "VC\Tools\MSVC\*\bin\Hostx64\x64\link.exe") | Select-Object -First 1
    if ($link) { Ok ("Compilador C++ (link.exe): " + $link.FullName) }
    else { Bad "Visual Studio esta, pero no se encuentra link.exe" "Abre 'Visual Studio Installer' > Modificar > marca 'Desarrollo de escritorio con C++' > Modificar." }
} else {
    Bad "Falta el componente 'Herramientas de compilacion de C++ (MSVC)'" "Descarga https://aka.ms/vs/17/release/vs_BuildTools.exe, ejecutalo, marca 'Desarrollo de escritorio con C++' (con Windows SDK) y pulsa Instalar. Luego REINICIA el PC."
}

$sdk = Get-ChildItem (Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\Lib\*\um\x64\kernel32.lib") | Select-Object -First 1
if ($sdk) { Ok "Windows SDK presente" }
else { Bad "Falta el Windows SDK" "En Visual Studio Installer > Modificar > 'Desarrollo de escritorio con C++' > marca 'Windows 11 SDK' (o Windows 10 SDK) > Modificar." }

# --- WebView2 --------------------------------------------------------------
$wvGuid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
$wv = (Get-ItemProperty ("HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\" + $wvGuid)).pv
if (-not $wv) { $wv = (Get-ItemProperty ("HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\" + $wvGuid)).pv }
if (-not $wv) { $wv = (Get-ItemProperty ("HKCU:\Software\Microsoft\EdgeUpdate\Clients\" + $wvGuid)).pv }
if ($wv) { Ok ("WebView2 Runtime " + $wv) }
else { Bad "WebView2 Runtime no instalado" "Descarga 'Evergreen Standalone Installer' (x64) desde developer.microsoft.com/microsoft-edge/webview2 y ejecutalo." }

# --- Disco -----------------------------------------------------------------
$free = (Get-PSDrive C).Free
if ($free -ge 12GB) { Ok ("Espacio libre en C: " + [math]::Round($free / 1GB, 1) + " GB") }
else { Warn ("Poco espacio libre en C: (" + [math]::Round($free / 1GB, 1) + " GB)") "Compilar Rust necesita unos 10 GB entre herramientas y archivos temporales." }

$root = Split-Path $PSScriptRoot -Parent
if ($root.StartsWith("\\")) {
    Warn "El proyecto esta en una ruta de red (UNC)." "Antes de compilar ejecuta:  `$env:CARGO_TARGET_DIR = 'C:\blannn-target'"
} else {
    $dl = $root.Substring(0, 2)
    $disk = Get-CimInstance Win32_LogicalDisk -Filter ("DeviceID='" + $dl + "'")
    if ($disk -and $disk.DriveType -eq 3) { Ok ("El proyecto esta en un disco local (" + $dl + ")") }
    else { Warn ("El proyecto esta en " + $dl + ", que no es un disco fijo local (red o USB).") "Antes de compilar ejecuta:  `$env:CARGO_TARGET_DIR = 'C:\blannn-target'  (en la misma ventana)." }
}

# --- Resumen ---------------------------------------------------------------
Write-Host ""
if ($script:fails -eq 0) {
    Write-Host "Todo listo. Ahora puedes ejecutar:  npm install   y luego   npm run dev" -ForegroundColor Green
    if ($script:warns -gt 0) { Write-Host ("(" + $script:warns + " aviso(s) arriba: leelos antes de compilar)") -ForegroundColor Yellow }
    exit 0
} else {
    Write-Host ("Faltan " + $script:fails + " cosa(s). Corrigelas, abre una terminal NUEVA y vuelve a ejecutar:  npm run doctor") -ForegroundColor Red
    exit 1
}
