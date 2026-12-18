-- UniCalender: esquema mínimo para sync cloud (Supabase)
-- Ejecuta esto en el SQL Editor de tu proyecto Supabase.
-- Modelo: un registro por usuario con el estado completo (JSONB) + config.
--   Esto encaja con el store actual (blob) y permite sync last-write-wins.
-- Multiusuario: RLS asegura que cada usuario solo ve sus datos.

create table if not exists public.user_data (
  user_id uuid primary key references auth.users(id) on delete cascade,
  state jsonb not null default '{}'::jsonb,
  config jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  state_updated_at timestamptz not null default now(),
  config_updated_at timestamptz not null default now(),
  device_id text
);

alter table public.user_data enable row level security;

create policy "user_data_select_own"
  on public.user_data for select
  using (auth.uid() = user_id);

create policy "user_data_insert_own"
  on public.user_data for insert
  with check (auth.uid() = user_id);

create policy "user_data_update_own"
  on public.user_data for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "user_data_delete_own"
  on public.user_data for delete
  using (auth.uid() = user_id);

-- Marca updated_at automáticamente.
create or replace function public.touch_user_data_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  if new.state is distinct from old.state then
    new.state_updated_at = now();
  end if;
  if new.config is distinct from old.config then
    new.config_updated_at = now();
  end if;
  return new;
end;
$$;

drop trigger if exists trg_user_data_updated_at on public.user_data;
create trigger trg_user_data_updated_at
before update on public.user_data
for each row execute function public.touch_user_data_updated_at();

-- Crea la fila del usuario al primer guardado (upsert desde cliente).
-- (No se necesita trigger en auth.users; el cliente hace upsert.)
