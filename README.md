# UniCalender

Calendario local y personalizable para organizar tu semana: asignaturas, horario, estudio, metas y rutina personal en un solo sitio.

> Proyecto personal publicado como **open source** para que cualquiera pueda descargarlo, adaptarlo y usarlo con sus propios datos.

## ¿Qué es?

UniCalender es una aplicación web local (Node.js + frontend en HTML/CSS/JS) pensada para llevar el control del curso y de la semana sin depender de servicios externos.

Nació como una herramienta personal para organizar horarios de universidad y seguimiento de horas, y esta versión está preparada para que cualquier persona la configure desde cero.

## Funciones

- **Calendario semanal** con vista clara de lo que tienes cada día.
- **Asignaturas personalizables**: nombre, color, semestre y temas/partes.
- **Seguimiento de estudio**: horas, metas semanales y progreso por asignatura.
- **Tareas y notas** para organizar el trabajo pendiente.
- **Gimnasio / rutina semanal**: bloques horarios configurables por día y por semana.
- **Importación por iCal** (opcional): conecta una URL pública de horario (por ejemplo UAL) o un calendario de Google por URL iCal.
- **Instantánea móvil de solo lectura** (opcional): publica una vista para consultar desde el móvil.
- **100% local por defecto**: tus datos se guardan en tu máquina.

## Tecnologías

- **Node.js** (sin dependencias externas)
- **JavaScript** (frontend vanilla)
- **HTML / CSS**
- Tests con el runner nativo de Node (`node --test`)

## Requisitos

- [Node.js](https://nodejs.org/) 18 o superior

No hace falta instalar paquetes npm: el proyecto no usa dependencias externas.

## Inicio rápido

1. Clona el repositorio:
   ```bash
   git clone https://github.com/SergioLopezSoler/UniCalender.git
   cd UniCalender
   ```
2. (Opcional) Crea tu configuración local:
   ```bash
   cp config.example.json config.json
   ```
   En Windows PowerShell:
   ```powershell
   Copy-Item config.example.json config.json
   ```
3. Inicia la aplicación:
   ```bash
   npm start
   ```
   O directamente:
   ```bash
   node server/index.js --launch
   ```
4. Abre en el navegador:
   ```
   http://localhost:4271
   ```

Al arrancar, la app crea la carpeta `data/` localmente para guardar tu estado. **`data/` y `config.json` están ignorados por git** para evitar subir información personal.

## Personalización

Todo se puede adaptar desde la propia app (o desde `config.json`):

- **Asignaturas**: añade las tuyas con nombre, abreviatura, color y semestre.
- **Horario / calendario**: importa un feed iCal (UAL, Google Calendar u otro) o trabaja en local.
- **Metas de estudio**: define tu objetivo de horas semanales.
- **Gimnasio**: configura franjas y días a tu rutina (vacío por defecto).
- **Tareas, notas y seguimiento**: se guardan localmente en `data/`.

### Ejemplo de configuración

`config.example.json` incluye una base limpia:

```json
{
  "puerto": 4271,
  "modoVentana": "app",
  "navegador": "",
  "zona": "Europe/Madrid",
  "refrescoMinutos": 30,
  "ualUrl": "",
  "googleIcalUrl": "",
  "horasAsignaturas": null,
  "metaHorasSemana": 40,
  "tokenAcceso": "",
  "asignaturas": []
}
```

## Scripts

- `npm start` — inicia y abre la app.
- `npm run start:server` — inicia solo el servidor.
- `npm test` — ejecuta los tests.

En Windows también hay scripts de conveniencia: `iniciar.ps1`, `iniciar-oculto.vbs` e instaladores para inicio automático.

## Estructura del proyecto

```text
UniCalender/
├── server/          # Backend Node.js (API, feeds iCal, planificación, avisos, store)
├── public/          # Frontend (HTML, CSS, JS)
├── test/            # Tests (node:test)
├── config.example.json
├── package.json
└── README.md
```

## Privacidad

- No incluye datos personales.
- No incluye URLs privadas ni tokens.
- El estado se guarda en local (`data/`).
- Revisa tu `config.json` antes de compartir nada: los feeds iCal pueden contener URLs privadas.

## Mejoras previstas

- [ ] Asistente de configuración inicial (onboarding).
- [ ] Importar/exportar configuración y datos (JSON).
- [ ] Modo demo con datos ficticios.
- [ ] Más opciones de personalización de bloques/rutinas.
- [ ] Empaquetado de instalación más sencillo.

## Autor

**Sergio López Soler**  
Estudiante de Ingeniería Informática — Universidad de Almería

- GitHub: [@SergioLopezSoler](https://github.com/SergioLopezSoler)
- LinkedIn: [sergio-lópez-soler](https://www.linkedin.com/in/sergio-l%C3%B3pez-soler-7a876226b/)

## Licencia

Este proyecto está bajo licencia [MIT](./LICENSE).
