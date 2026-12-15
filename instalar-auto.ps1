# Instala una tarea programada de Windows que publica sola la copia del movil
# (en Cloudflare) cada pocos minutos y al iniciar sesion. Gracias a la deteccion
# de cambios de publicar.ps1, solo sube de verdad cuando has editado.
#
# Uso (una vez):
#   powershell -ExecutionPolicy Bypass -File "instalar-auto.ps1"
#   powershell -ExecutionPolicy Bypass -File "instalar-auto.ps1" -Minutos 10
#
# Para quitarla:
#   powershell -ExecutionPolicy Bypass -File "instalar-auto.ps1" -Quitar
#
# Si dice que no tienes permiso, abre PowerShell "como administrador" y repite.
#
# ASCII a proposito: PowerShell 5.1 interpreta los .ps1 como ANSI si no llevan BOM.

param(
  [int]$Minutos = 15,
  [switch]$Quitar
)

$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
if (-not $base) { $base = Split-Path -Parent $MyInvocation.MyCommand.Path }

$nombre = 'UniCalendario publicar'
$nombreEntrada = 'UniCalendario publicar (al entrar)'

if ($Quitar) {
  & schtasks.exe /Delete /TN $nombre /F 2>$null
  & schtasks.exe /Delete /TN $nombreEntrada /F 2>$null
  Write-Host 'Tarea programada eliminada.' -ForegroundColor Green
  exit 0
}

$script = Join-Path $base 'publicar.ps1'
if (-not (Test-Path -LiteralPath $script)) {
  Write-Host "ERROR: no encuentro $script" -ForegroundColor Red
  exit 1
}

$accion = "powershell -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""

# Cada $Minutos minutos (desde ahora, de forma indefinida).
& schtasks.exe /Create /TN $nombre /SC MINUTE /MO $Minutos /TR $accion /F
if ($LASTEXITCODE -ne 0) { Write-Host 'ERROR: no se pudo crear la tarea. Prueba como administrador.' -ForegroundColor Red; exit 1 }

# Y tambien al iniciar sesion, por si el PC estuvo apagado un rato. Esta suele
# necesitar permisos de administrador, asi que si falla solo se avisa: la tarea
# de cada $Minutos minutos ya cubre el arranque igualmente.
& schtasks.exe /Create /TN $nombreEntrada /SC ONLOGON /TR $accion /F
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Aviso: no se pudo crear la tarea "al iniciar sesion" (necesita admin). No pasa nada: la de cada pocos minutos la cubre.' -ForegroundColor Yellow
}

Write-Host ''
Write-Host "Hecho. La copia del movil se publicara sola cada $Minutos minutos y al iniciar sesion." -ForegroundColor Green
Write-Host 'El registro queda en data\publicar.log. Para probar ahora mismo:'
Write-Host '  powershell -ExecutionPolicy Bypass -File "publicar.ps1" -Force'
