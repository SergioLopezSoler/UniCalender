# Entra en Cloudflare (una sola vez) para poder publicar la copia del movil en
# Pages. Abre el navegador: pulsa "Allow" y vuelve aqui. La sesion queda
# guardada en tu usuario; despues ya funcionan publicar.ps1 e instalar-auto.ps1.
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File "entrar-cloudflare.ps1"
#
# Nota: este PC tiene un firewall (FortiGate) que bloquea registry.npmjs.org,
# asi que wrangler se descarga del registry de Yarn, que si pasa el firewall.
#
# ASCII a proposito: PowerShell 5.1 interpreta los .ps1 como ANSI si no llevan BOM.

$ErrorActionPreference = 'Stop'
$base = $PSScriptRoot
if (-not $base) { $base = Split-Path -Parent $MyInvocation.MyCommand.Path }

$env:npm_config_registry = 'https://registry.yarnpkg.com'

Write-Host 'Abriendo el navegador para entrar en Cloudflare...' -ForegroundColor Cyan
Write-Host 'Pulsa "Allow" en la pagina que se abra.' -ForegroundColor Cyan
& npx --yes wrangler login
if ($LASTEXITCODE -ne 0) {
  Write-Host 'No se completo el login. Vuelve a intentarlo.' -ForegroundColor Red
  exit 1
}
Write-Host ''
Write-Host 'Sesion iniciada. Ya puedes ejecutar publicar.ps1 o instalar-auto.ps1.' -ForegroundColor Green
