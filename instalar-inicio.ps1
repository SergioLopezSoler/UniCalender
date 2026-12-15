# Instala el arranque automatico de UniCalendario.
# Crea una tarea programada que se dispara al iniciar sesion y abre la ventana
# de la app sin consola de por medio.
#
# Uso (PowerShell normal o normalizado):
#   powershell -ExecutionPolicy Bypass -File "<ruta-del-proyecto>\instalar-inicio.ps1"
#
# Para quitarlo: desinstalar-inicio.ps1
#
# ASCII a proposito: PowerShell 5.1 interpreta los .ps1 como ANSI si no llevan BOM.

$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
if (-not $base) { $base = Split-Path -Parent $MyInvocation.MyCommand.Path }

$nombreTarea = 'UniCalendario'

# --- localizar node.exe -------------------------------------------------------
$nodo = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $nodo) {
  $candidatos = @(
    "$env:ProgramFiles\nodejs\node.exe",
    "${env:ProgramFiles(x86)}\nodejs\node.exe",
    "$env:APPDATA\npm\node.exe"
  )
  foreach ($c in $candidatos) { if (-not $nodo -and (Test-Path -LiteralPath $c)) { $nodo = $c } }
}
if (-not $nodo) {
  Write-Host 'ERROR: no encuentro node.exe. Instala Node.js y vuelve a ejecutar este script.' -ForegroundColor Red
  exit 1
}
Write-Host "node.exe -> $nodo"

# --- guardar la ruta para el lanzador .vbs ------------------------------------
$rutaNodo = Join-Path $base 'data\node-real.txt'
New-Item -ItemType Directory -Force -Path (Join-Path $base 'data') | Out-Null
Set-Content -LiteralPath $rutaNodo -Value $nodo -Encoding ASCII
Write-Host "ruta guardada en $rutaNodo"

# --- la tarea solo puede arrancar si el servidor existe ------------------------
$indice = Join-Path $base 'server\index.js'
if (-not (Test-Path -LiteralPath $indice)) {
  Write-Host "ERROR: no existe $indice" -ForegroundColor Red
  exit 1
}

# --- (re)crear la tarea programada ---------------------------------------------
$accion = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"' + (Join-Path $base 'iniciar-oculto.vbs') + '"')
$disparador = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew

if (Get-ScheduledTask -TaskName $nombreTarea -ErrorAction SilentlyContinue) {
  Unregister-ScheduledTask -TaskName $nombreTarea -Confirm:$false
}

Register-ScheduledTask -TaskName $nombreTarea -Action $accion -Trigger $disparador -Principal $principal -Settings $ajustes -Description 'Arranca el calendario universitario al iniciar sesion de Windows.' | Out-Null

Write-Host ''
Write-Host "Tarea programada '$nombreTarea' creada." -ForegroundColor Green
Write-Host 'Se abrira sola la proxima vez que inicies sesion.'
Write-Host ''
Write-Host 'Para probarla ahora mismo sin reiniciar:'
Write-Host '    powershell -ExecutionPolicy Bypass -File "iniciar.ps1"'
Write-Host ''
Write-Host 'Para quitarla:'
Write-Host '    powershell -ExecutionPolicy Bypass -File "desinstalar-inicio.ps1"'
