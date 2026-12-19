# Sync cloud (Supabase) — UniCalender

Permite usar UniCalender en varios dispositivos (PC/móvil) sin que el PC esté encendido. Gratis con el plan free de Supabase.

## Proyecto ya configurado

El proyecto gratuito de UniCalender está creado y listo:

- Project URL: `https://tnvweqfgdxpbtrivkpys.supabase.co`
- Región: `eu-west-1` (Europa)
- Auth por email activada, registro abierto y sin confirmación de correo.
- Tabla `user_data` con RLS (cada usuario solo ve sus datos).
- La URL y la anon key (pública) ya van incluidas en `public/cloud.js`: **no hay que pegarlas** en la app.

Para usarla: abre la PWA o la app de escritorio, pulsa **☁ Nube**, crea cuenta (email + contraseña) e inicia sesión en cada dispositivo.

## Qué hace

- Cada usuario inicia sesión con su cuenta (email + contraseña).
- Sus datos (estado + config) se guardan en su fila de Supabase (RLS: solo él los ve).
- La app guarda copia local en IndexedDB (funciona offline) y sincroniza al abrir/volver a tener red.
- Conflictos: **last-write-wins** por `updated_at` (el último cambio guardado gana).

## Verificado

Prueba real con dos cuentas: la cuenta A guardó y leyó sus datos desde dos sesiones, la cuenta B no pudo leer los datos de A (RLS), y los usuarios de prueba se eliminaron.

## Setup para tu propio proyecto (opcional)

1. Crea un proyecto en https://supabase.com (free).
2. En **SQL Editor**, ejecuta `supabase/schema.sql`.
3. En **Authentication > Providers**, activa Email. (Opcional: desactiva confirmación de email para uso personal).
4. En **Project Settings > API** copia Project URL y anon/public key (es pública; la seguridad la da RLS).
5. En la app, abre **☁ Nube** y pega URL + anon key, luego crea cuenta / inicia sesión.

## Notas

- No pongas la `service_role` key en el frontend ni en git.
- Modo local (sin cuenta) sigue funcionando igual si no se configura la nube.
- En modo nube, refrescar iCal/semilla/planificación automática se hace desde la app de escritorio local.
- Los datos locales se pueden exportar/importar desde Ajustes.
