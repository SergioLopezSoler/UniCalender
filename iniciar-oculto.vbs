Option Explicit

' Lanzador sin ventana de consola. Se genera desde instalar-inicio.ps1 con la
' ruta real de node.exe. El servidor sigue corriendo en segundo plano.
' Nota: este archivo se escribe solo en ASCII a proposito; PowerShell 5.1 lee
' los .ps1 como ANSI cuando no llevan BOM y las tildes se romperian.

Dim shell, fso, base, nodo, comando
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

base = fso.GetParentFolderName(WScript.ScriptFullName)
nodo = fso.BuildPath(base, "data\node-real.txt")

If Not fso.FileExists(nodo) Then
  MsgBox "Falta data\node-real.txt. Ejecuta antes instalar-inicio.ps1, o arranca la app a mano con iniciar.ps1.", 48, "UniCalendario"
  WScript.Quit 1
End If
Dim f, ruta
Set f = fso.OpenTextFile(nodo, 1)
' Ojo: Trim de VBScript quita solo espacios, NO el CR/LF que deja Set-Content.
' Sin esta limpieza la ruta acaba con un salto de linea y node.exe no se encuentra.
ruta = Trim(Replace(Replace(f.ReadAll, vbCr, ""), vbLf, ""))
f.Close

comando = Chr(34) & ruta & Chr(34) & " " & Chr(34) & fso.BuildPath(base, "server\index.js") & Chr(34) & " --launch"

' 0 = sin ventana, False = no esperar a que termine
shell.Run comando, 0, False
