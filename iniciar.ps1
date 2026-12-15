# Arranca UniCalendario ahora mismo, con ventana visible de consola.
# Util cuando quieres verla trabajar o depurar. Para el uso diario esta el
# instalador que crea la tarea programada.
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File "<ruta-del-proyecto>\iniciar.ps1"
#   powershell -ExecutionPolicy Bypass -File "iniciar.ps1" -SinVentana   (icono en la bandeja)
#
# ASCII a proposito: PowerShell 5.1 interpreta los .ps1 como ANSI si no llevan BOM.

param([switch]$SinVentana)

$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
if (-not $base) { $base = Split-Path -Parent $MyInvocation.MyCommand.Path }

$nodo = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $nodo) {
  foreach ($c in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) {
    if (-not $nodo -and (Test-Path -LiteralPath $c)) { $nodo = $c }
  }
}
if (-not $nodo) {
  Write-Host 'ERROR: no encuentro node.exe en el PATH.' -ForegroundColor Red
  exit 1
}

$rutaNodo = Join-Path $base 'data\node-real.txt'
New-Item -ItemType Directory -Force -Path (Join-Path $base 'data') | Out-Null
Set-Content -LiteralPath $rutaNodo -Value $nodo -Encoding ASCII

$indice = Join-Path $base 'server\index.js'
$argumentos = if ($SinVentana) { @($indice, '--launch') } else { @($indice) }

Write-Host "UniCalendario: http://localhost:4271  (Ctrl+C para parar)" -ForegroundColor Cyan
& $nodo @argumentos
