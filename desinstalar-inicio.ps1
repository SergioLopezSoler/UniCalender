# Quita el arranque automatico de UniCalendario.
# NO borra tus datos: data\ se queda intacto.
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File "<ruta-del-proyecto>\desinstalar-inicio.ps1"
#   anade -BorrarTodo para eliminar tambien tareas, objetivos y copias de seguridad
#
# ASCII a proposito: PowerShell 5.1 interpreta los .ps1 como ANSI si no llevan BOM.

param([switch]$BorrarTodo)

$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
if (-not $base) { $base = Split-Path -Parent $MyInvocation.MyCommand.Path }

$nombreTarea = 'UniCalendario'

if (Get-ScheduledTask -TaskName $nombreTarea -ErrorAction SilentlyContinue) {
  Stop-ScheduledTask -TaskName $nombreTarea -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $nombreTarea -Confirm:$false
  Write-Host "Tarea programada '$nombreTarea' eliminada." -ForegroundColor Green
} else {
  Write-Host "La tarea '$nombreTarea' no existia."
}

# Parar el servidor si esta corriendo ahora mismo.
$conexion = Get-NetTCPConnection -LocalPort 4271 -State Listen -ErrorAction SilentlyContinue
if ($conexion) {
  foreach ($c in $conexion) {
    Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue
    Write-Host "Servidor detenido (pid $($c.OwningProcess))." -ForegroundColor Green
  }
} else {
  Write-Host 'No habia ningun servidor escuchando en el puerto 4271.'
}

if ($BorrarTodo) {
  Write-Host ''
  Write-Host 'Borrando datos...' -ForegroundColor Yellow
  foreach ($carpeta in @('data', 'public', 'server', 'test')) {
    $ruta = Join-Path $base $carpeta
    if (Test-Path -LiteralPath $ruta) {
      Remove-Item -LiteralPath $ruta -Recurse -Force
      Write-Host "  borrado $carpeta\"
    }
  }
  foreach ($fichero in @('iniciar-oculto.vbs', 'instalar-inicio.ps1', 'desinstalar-inicio.ps1', 'iniciar.ps1')) {
    $ruta = Join-Path $base $fichero
    if ((Test-Path -LiteralPath $ruta) -and $fichero -ne 'desinstalar-inicio.ps1') {
      Remove-Item -LiteralPath $ruta -Force
      Write-Host "  borrado $fichero"
    }
  }
  Write-Host 'Hecho. Ya puedes borrar la carpeta a mano si quieres.'
} else {
  Write-Host ''
  Write-Host 'Tus tareas, objetivos y copias de seguridad siguen en data\.'
  Write-Host 'Para borrarlos tambien, ejecuta este mismo script con -BorrarTodo.'
  Write-Host 'O borra la carpeta a mano cuando termines.'
}
