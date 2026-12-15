# Genera la instantanea de solo lectura (HTML + .ics) y la publica en Cloudflare
# (Workers con assets, que es lo que Cloudflare usa ahora para sitios estaticos).
# El token largo protege la URL: la app queda en <url-base>/<token>/
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File "publicar.ps1"
#   powershell -ExecutionPolicy Bypass -File "publicar.ps1" -Force   (sube aunque no haya cambios)
#
# Solo sube si los datos o el codigo del cliente han cambiado (lo recuerda en
# data\.publicar-huella.txt), asi que se puede programar cada pocos minutos sin
# gastar el limite gratuito de despliegues. Deja un registro en data\publicar.log.
#
# El nombre del sitio y la carpeta que se publica salen de wrangler.jsonc
# (assets.directory = data\publicar). La primera vez hay que entrar con
# "entrar-cloudflare.ps1" (el firewall de este PC bloquea registry.npmjs.org, asi
# que wrangler se baja del registry de Yarn, que si pasa).
#
# Si no quieres publicar nada, con "node server/index.js --instantanea" ya te
# queda el HTML suelto en data\instantanea\index.html para pasarlo al movil.
#
# ASCII a proposito: PowerShell 5.1 interpreta los .ps1 como ANSI si no llevan BOM.

param(
  [switch]$Force
)

$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
if (-not $base) { $base = Split-Path -Parent $MyInvocation.MyCommand.Path }

$dirDatos = Join-Path $base 'data'

function EscribirLog($mensaje) {
  try {
    if (-not (Test-Path -LiteralPath $dirDatos)) { New-Item -ItemType Directory -Force -Path $dirDatos | Out-Null }
    Add-Content -LiteralPath (Join-Path $dirDatos 'publicar.log') -Value "$(Get-Date -Format 'o') $mensaje" -Encoding UTF8
  } catch { }
}

# Huella SHA256 de un conjunto de ficheros: cambia si cambia su contenido.
function Huella($rutas) {
  $texto = New-Object System.Text.StringBuilder
  foreach ($r in $rutas) {
    if (Test-Path -LiteralPath $r) {
      $h = (Get-FileHash -LiteralPath $r -Algorithm SHA256).Hash
      [void]$texto.Append($r).Append('=').Append($h).Append("`n")
    } else {
      [void]$texto.Append($r).Append("`n")
    }
  }
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($texto.ToString())
  return ([System.BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '')
}

$nodo = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
if (-not $nodo) {
  foreach ($c in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) {
    if (-not $nodo -and (Test-Path -LiteralPath $c)) { $nodo = $c }
  }
}
if (-not $nodo) { Write-Host 'ERROR: no encuentro node.exe en el PATH.' -ForegroundColor Red; EscribirLog 'ERROR: falta node.exe'; exit 1 }

$indice = Join-Path $base 'server\index.js'
$rutaConfig = Join-Path $dirDatos 'config.json'

# 1) Token: si no hay, se genera uno y queda guardado en config.json.
$token = ''
if (Test-Path -LiteralPath $rutaConfig) {
  $token = (Get-Content -LiteralPath $rutaConfig -Raw | ConvertFrom-Json).tokenAcceso
}
if (-not $token) {
  Write-Host 'No hay token de acceso: generando uno...' -ForegroundColor Yellow
  $token = (& $nodo $indice --token | Select-Object -Last 1).Trim()
}
if (-not $token) { Write-Host 'ERROR: no pude obtener el token.' -ForegroundColor Red; EscribirLog 'ERROR: sin token'; exit 1 }

# 2) Deteccion de cambios: si nada ha cambiado desde la ultima publicacion, se
#    sale sin regenerar ni subir nada (salvo con -Force).
$rutasHuella = @(
  (Join-Path $dirDatos 'state.json'),
  (Join-Path $dirDatos 'notas.json'),
  (Join-Path $dirDatos 'gimnasio.json'),
  $rutaConfig,
  (Join-Path $base 'public\index.html'),
  (Join-Path $base 'public\app.js'),
  (Join-Path $base 'public\styles.css')
)
$huella = Huella $rutasHuella
$rutaHuella = Join-Path $dirDatos '.publicar-huella.txt'
$huellaPrevia = ''
if (Test-Path -LiteralPath $rutaHuella) { $huellaPrevia = (Get-Content -LiteralPath $rutaHuella -Raw).Trim() }
if (-not $Force -and $huella -eq $huellaPrevia) {
  Write-Host 'Sin cambios desde la ultima publicacion: no se sube nada.' -ForegroundColor DarkGray
  EscribirLog 'sin cambios: no se publica'
  exit 0
}

# 3) Instantanea (HTML + .ics) en data\instantanea.
Write-Host 'Generando la instantanea...' -ForegroundColor Cyan
& $nodo $indice --instantanea | Out-Null
$origen = Join-Path $dirDatos 'instantanea'
if (-not (Test-Path -LiteralPath (Join-Path $origen 'index.html'))) {
  Write-Host 'ERROR: no se genero data\instantanea\index.html.' -ForegroundColor Red; EscribirLog 'ERROR: falta la instantanea'; exit 1
}

# 4) Carpeta de publicacion: el HTML vive bajo <token>\ para que la URL sea el
#    secreto. Es la carpeta que publica wrangler.jsonc (assets.directory).
$publicar = Join-Path $dirDatos 'publicar'
if (Test-Path -LiteralPath $publicar) { Remove-Item -LiteralPath $publicar -Recurse -Force }
$destino = Join-Path $publicar $token
New-Item -ItemType Directory -Force -Path $destino | Out-Null
Copy-Item -LiteralPath (Join-Path $origen 'index.html') -Destination (Join-Path $destino 'index.html')
Copy-Item -LiteralPath (Join-Path $origen 'unicalendario.ics') -Destination (Join-Path $destino 'unicalendario.ics')

# 5) Subir a Cloudflare con "wrangler deploy" (lee wrangler.jsonc). Se ejecuta en
#    la carpeta del proyecto para que encuentre la configuracion.
Write-Host 'Publicando en Cloudflare...' -ForegroundColor Cyan
$env:npm_config_registry = 'https://registry.yarnpkg.com'
Push-Location $base
try { $salida = (& npx --yes wrangler deploy 2>&1 | Out-String) } finally { Pop-Location }
Write-Host $salida
if ($LASTEXITCODE -ne 0) {
  Write-Host 'ERROR: fallo la subida. Revisa que has entrado con entrar-cloudflare.ps1 y la conexion.' -ForegroundColor Red
  EscribirLog "ERROR: la subida devolvio $LASTEXITCODE"
  exit 1
}

# 6) Guardar la huella solo tras una subida correcta, para que el siguiente
#    intento reintente si esto fallo.
Set-Content -LiteralPath $rutaHuella -Value $huella -Encoding ASCII

$m = [regex]::Match($salida, 'https://[^\s]+\.workers\.dev')
$urlBase = if ($m.Success) { $m.Value } else { '' }
EscribirLog "publicado en $urlBase (la URL lleva el token al final)"
if ($urlBase) { Set-Content -LiteralPath (Join-Path $dirDatos 'movil-url.txt') -Value "$urlBase/$token/" -Encoding ASCII }

Write-Host ''
Write-Host 'Listo. Abre en el movil (guarda esta URL):' -ForegroundColor Green
if ($urlBase) { Write-Host "  $urlBase/$token/" } else { Write-Host "  <url-base>/$token/  (mirala en la salida de arriba)" }
