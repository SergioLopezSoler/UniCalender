param(
  [Parameter(Mandatory=$true)][string]$Titulo,
  [Parameter(Mandatory=$true)][string]$Cuerpo
)

# Muestra una notificacion de Windows (toast) sin dependencias externas.
# Reglas del repo: este fichero se queda en ASCII a proposito; PowerShell 5.1
# lee los .ps1 como ANSI si no llevan BOM y las tildes se romperian.

$ErrorActionPreference = 'Stop'

[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom, ContentType=WindowsRuntime] | Out-Null

function Esc([string]$v) {
  if ($null -eq $v) { return '' }
  return [System.Security.SecurityElement]::Escape($v)
}

$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml("<toast><visual><binding template=`"ToastGeneric`"><text>" + (Esc $Titulo) + "</text><text>" + (Esc $Cuerpo) + "</text></binding></visual></toast>")

$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)

# Windows solo PINTA el cartel si el identificador (AppUserModelID) esta
# registrado. 'WindowsPowerShell' no lo esta: el aviso acaba en el historial
# pero no se ve nunca. El GUID suelto tampoco vale; el bueno es el del acceso
# directo de PowerShell (con su ruta). Comprobado a mano en este equipo.
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)