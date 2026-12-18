# Sync cloud (Supabase) — UniCalender

Permite usar UniCalender en varios dispositivos (PC/móvil) sin que el PC esté encendido. Gratis con el plan free de Supabase.

## Qué hace
- Cada usuario inicia sesión con su cuenta (email + contraseña).
- Sus datos (estado + config) se guardan en su fila de Supabase (RLS: solo él los ve).
- La app guarda copia local en IndexedDB (funciona offline) y sincroniza al abrir/volver a tener red.
- Conflictos: **last-write-wins** por `updated_at` (el último cambio guardado gana).

## Setup (una vez)
1. Crea un proyecto en https://supabase.com (free).
2. En **SQL Editor**, ejecuta `supabase/schema.sql`.
3. En **Authentication > Providers**, activa Email. (Opcional: desactiva confirmación de email para uso personal).
4. En **Project Settings > API** copia:
   - Project URL → `supabaseUrl`
   - anon/public key → `supabaseAnonKey` (es pública; la seguridad la da RLS).
5. En la app, abre Ajustes > Nube y pega URL + anon key, luego crea cuenta / inicia sesión.

## Notas
- No pongas la `service_role` key en el frontend ni en git.
- Modo local (actual, sin cuenta) sigue funcionando igual si no se configura la nube.
- Los datos locales se pueden exportar/importar desde Ajustes.
