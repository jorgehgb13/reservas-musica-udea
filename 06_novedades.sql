-- =====================================================================
-- NOVEDADES DE USO (daños, faltantes, limpieza, etc.)
-- Departamento de Música — Universidad de Antioquia
-- =====================================================================
-- Crea una tabla NUEVA. No modifica ninguna tabla existente ni borra datos.
-- Solo el administrador puede ver o escribir novedades.
-- Es seguro ejecutarlo más de una vez.
-- =====================================================================

begin;

create table if not exists usage_incidents (
  id                        uuid primary key default gen_random_uuid(),
  kind                      text not null check (kind in ('espacio', 'instrumento')),
  room_id                   uuid references rooms(id),
  instrument_id             uuid references instruments(id),
  reservation_id            uuid references reservations(id) on delete set null,
  instrument_reservation_id uuid references instrument_reservations(id) on delete set null,
  use_date                  date not null,
  category                  text not null default 'otro'
                            check (category in ('dano', 'faltante', 'limpieza', 'ruido', 'orden', 'otro')),
  description               text not null check (length(trim(description)) > 0),
  status                    text not null default 'abierta' check (status in ('abierta', 'resuelta')),
  resolution_note           text,
  resolved_at               timestamptz,
  created_by                uuid references app_users(id),
  created_at                timestamptz not null default now(),
  constraint one_target check (
    (kind = 'espacio'     and room_id is not null and instrument_id is null) or
    (kind = 'instrumento' and instrument_id is not null and room_id is null)
  )
);

create index if not exists idx_incidents_kind_date on usage_incidents(kind, use_date);
create index if not exists idx_incidents_room on usage_incidents(room_id);
create index if not exists idx_incidents_instrument on usage_incidents(instrument_id);

alter table usage_incidents enable row level security;

drop policy if exists "admin: control total sobre usage_incidents" on usage_incidents;
create policy "admin: control total sobre usage_incidents" on usage_incidents
  for all using (is_current_user_admin()) with check (is_current_user_admin());

commit;

-- Verificación rápida (debe devolver 0)
select count(*) as novedades_registradas from usage_incidents;
