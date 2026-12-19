<div align="center">

# UniCalender

**Calendario local y personalizable para organizar tu semana de estudio.**

[![License: MIT](https://img.shields.io/badge/License-MIT-2ea44f)](./LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Platform](https://img.shields.io/badge/Windows-app-0078D6?logo=windows&logoColor=white)](#aplicación-de-escritorio-windows)
[![Tests](https://img.shields.io/badge/tests-node--test-1f6feb)](#scripts)

</div>

---

UniCalender es local por defecto (Node.js + frontend en HTML/CSS/JS, sin dependencias externas) para llevar el control del curso y de la semana sin depender de servicios cloud. Opcionalmente puedes activar la sincronización en la nube (Supabase, gratis) para usar la misma app en PC y móvil sin que el PC esté encendido.

Nació como una herramienta personal y está publicada como **open source** para que cualquiera pueda descargarla, configurarla desde cero y usarla con sus propios datos.

## Funciones

- **Calendario semanal, mensual y anual** con vista clara de lo que tienes cada día.
- **Asignaturas personalizables**: nombre, color, semestre y temas/partes.
- **Seguimiento de estudio**: horas, metas semanales y progreso por asignatura.
- **Tareas, exámenes y notas** para organizar el trabajo pendiente.
- **Gimnasio / rutina semanal**: bloques horarios configurables por día y por semana.
- **Importación por iCal** (opcional): conecta una URL pública de horario (por ejemplo el de tu universidad) o un calendario de Google por URL iCal.
- **App de escritorio para Windows**: ventana propia (WebView2), sin navegador.
- **100 % local por defecto**: tus datos se guardan en tu máquina, sin cuentas ni publicación en la nube.
- **App instalable (PWA)** para móvil y PC.
- **Sincronización opcional** entre dispositivos con Supabase (gratis): mismo calendario en PC y móvil, aunque el PC esté apagado.

## Inicio rápido

### Opción A: aplicación de Windows (sin instalar Node.js)

1. Descarga `UniCalender-win-x64.zip` desde [Releases](https://github.com/SergioLopezSoler/UniCalender/releases).
2. Descomprímelo en una carpeta.
3. Abre `UniCalender.exe`.

La app se abre en su propia ventana (sin navegador). Los datos se guardan en `%APPDATA%\UniCalender`.

> Modo portable: si creas una carpeta `data` junto al `.exe`, los datos se guardan ahí.
> Requiere Microsoft Edge WebView2 (viene instalado en la mayoría de Windows 10/11).

### Opción B: descargar el ZIP

1. Descarga el código desde **Code → Download ZIP**, o directamente:
   https://github.com/SergioLopezSoler/UniCalender/archive/refs/heads/main.zip
2. Descomprime la carpeta.
3. Instala [Node.js](https://nodejs.org/) 18 o superior.
4. Entra en la carpeta y ejecuta:

   ```bash
   npm start
   ```

   En Windows también puedes ejecutar `iniciar.ps1` con PowerShell.

5. Abre en el navegador: http://localhost:4271

### Opción C: clonar con Git

```bash
git clone https://github.com/SergioLopezSoler/UniCalender.git
cd UniCalender
npm start
```

## Configuración inicial

```bash
npm run setup
```

El asistente crea `data/config.json` con tu institución, puerto, zona horaria, meta de horas y feeds iCal opcionales. No sobrescribe nada sin preguntar.

> La app lee la configuración desde `data/config.json`. `config.example.json` es solo una plantilla de referencia.

Al arrancar, la app crea la carpeta `data/` para guardar tu estado. **`data/` y `config.json` están ignorados por git** para evitar subir información personal.

## Personalización

Todo se puede adaptar desde la propia app (o desde `config.json`):

- **Asignaturas**: añade las tuyas con nombre, abreviatura, color y semestre.
- **Horario / calendario**: importa un feed iCal (de tu universidad, Google Calendar u otro) o trabaja en local.
- **Metas de estudio**: define tu objetivo de horas semanales.
- **Gimnasio**: configura franjas y días a tu rutina (vacío por defecto).
- **Tareas, notas y seguimiento**: se guardan localmente en `data/`.

### Ejemplo de configuración

`config.example.json` incluye una base limpia:

```json
{
  "institucion": "",
  "puerto": 4271,
  "modoVentana": "app",
  "navegador": "",
  "zona": "Europe/Madrid",
  "refrescoMinutos": 30,
  "ualUrl": "",
  "googleIcalUrl": "",
  "horasAsignaturas": null,
  "metaHorasSemana": 40,
  "asignaturas": []
}
```

## Móvil y sincronización (opcional)

La interfaz es una PWA: se puede instalar en móvil/Android/iOS y en PC desde **https://sergiolopezsoler.github.io/UniCalender/** (o desde la URL donde alojes `public/`).

La sincronización ya está configurada en el proyecto gratuito de Supabase (URL y anon key pública incluidas en la app; no hay que pegarlas).

Para sincronizar sin que el PC esté encendido:

1. Abre la PWA (URL de arriba) o la app de escritorio.
2. Pulsa **☁ Nube**, crea cuenta (email + contraseña) e inicia sesión en cada dispositivo.
3. Los cambios se sincronizan (last-write-wins) y se guardan en IndexedDB para funcionar offline.

Si prefieres usar tu propio proyecto, consulta `supabase/README.md`.

El modo local sigue funcionando igual si no configuras la nube. En modo nube, refrescar iCal/semilla/planificación automática se hace desde la app de escritorio local.

## Aplicación de escritorio (Windows)

La app de escritorio usa una ventana nativa (WebView2) y un servidor local interno. No necesita Node.js instalado.

Para compilarla:

```bash
npm run build:exe
```

Salida en `dist/`:

- `UniCalender.exe` — la app de escritorio (ventana propia).
- `UniCalender.Server.exe` — servidor local interno (lo arranca la app).

Los dos archivos deben estar en la misma carpeta. Los datos se guardan en `%APPDATA%\UniCalender` (o en `data\` junto al exe para modo portable).

Los ejecutables se publican en [GitHub Releases](https://github.com/SergioLopezSoler/UniCalender/releases) cuando se crea un tag `v*`. El build se genera con GitHub Actions (`.github/workflows/release.yml`).

## Scripts

- `npm start` — inicia y abre la app.
- `npm run start:server` — inicia solo el servidor.
- `npm test` — ejecuta los tests.
- `npm run setup` — asistente de configuración inicial.
- `npm run build:exe` — genera la app de escritorio en `dist/` (Windows, requiere .NET 8 SDK para compilar).
- `npm run commit-diario -- "mensaje"` — crea un commit **local** (nunca hace push). Cuenta los commits por día y elige el más reciente que aún no tiene dos; con `--seco` solo muestra el plan.

En Windows también hay scripts de conveniencia: `iniciar.ps1`, `iniciar-oculto.vbs` e instaladores para inicio automático.

## Estructura del proyecto

```text
UniCalender/
├── .github/workflows/   # Release automático de la app Windows
├── desktop/             # Host de escritorio (WebView2 / .NET 8)
├── public/              # Frontend (HTML, CSS, JS)
├── scripts/             # Setup, build y utilidades
├── server/              # Backend Node.js (API, feeds iCal, planificación, avisos, store)
├── test/                # Tests (node:test)
├── config.example.json
├── package.json
└── README.md
```

## Privacidad

- El modo local no incluye datos personales ni cuentas: los feeds iCal son opcionales y se guardan solo en tu equipo.
- El estado local se guarda en `data/` o `%APPDATA%\UniCalender` en modo app.
- El modo nube es opcional: usa tu propia cuenta de Supabase y RLS para que solo tú veas tus datos (consulta `supabase/README.md`).
- Revisa tu `config.json` antes de compartir nada: los feeds iCal pueden contener URLs privadas.

## Tecnologías

- **Node.js** (sin dependencias externas en runtime)
- **JavaScript** (frontend vanilla)
- **HTML / CSS**
- Tests con el runner nativo de Node (`node --test`)

## Autor

**Sergio López Soler**  
Estudiante de Ingeniería Informática — Universidad de Almería

- GitHub: [@SergioLopezSoler](https://github.com/SergioLopezSoler)
- LinkedIn: [sergio-lópez-soler](https://www.linkedin.com/in/sergio-l%C3%B3pez-soler-7a876226b/)

## Licencia

Este proyecto está bajo licencia [MIT](./LICENSE).
