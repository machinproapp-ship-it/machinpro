-- Solicitudes de vehículos y equipos (reservas por días).
-- Quien tiene permiso pide algo LIBRE de la empresa para unas fechas; la aprobación (0, 1 o 2 pasos)
-- la decide cada empresa en companies.settings.equipmentRequests. Todo cambio pasa por funciones
-- del servidor que comprueban permisos. Quien pide nunca ve quién tiene cada cosa: solo lo libre.

create table if not exists public.equipment_requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  requested_by uuid not null,
  requested_by_name text,
  project_id text,
  asset_kind text not null check (asset_kind in ('vehicle', 'inventory')),
  asset_id text not null,
  asset_name text not null,
  quantity int not null default 1 check (quantity >= 1),
  start_date date not null,
  end_date date not null,
  notes text,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled', 'returned')),
  steps_required int not null default 1 check (steps_required between 0 and 2),
  steps_done int not null default 0,
  approvals jsonb not null default '[]'::jsonb,
  decided_by uuid,
  decided_by_name text,
  decided_at timestamptz,
  reject_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create index if not exists equipment_requests_company_idx on public.equipment_requests (company_id, status, start_date);
create index if not exists equipment_requests_asset_idx on public.equipment_requests (asset_kind, asset_id, start_date, end_date);

alter table public.equipment_requests enable row level security;

create or replace function public.er_can_view_all()
returns boolean language sql stable security definer set search_path = public as $$
  select public.user_has_permission(auth.uid(), 'canApproveEquipmentRequests')
      or public.user_has_permission(auth.uid(), 'canApproveEquipmentRequestsFinal')
      or public.user_has_permission(auth.uid(), 'canViewLogistics')
      or public.user_has_permission(auth.uid(), 'canViewFleet')
      or public.user_has_permission(auth.uid(), 'canViewInventory');
$$;
grant execute on function public.er_can_view_all() to authenticated;

drop policy if exists equipment_requests_select on public.equipment_requests;
create policy equipment_requests_select on public.equipment_requests
  for select using (
    company_id = public.get_my_company_id()
    and (requested_by = auth.uid() or public.er_can_view_all())
  );
-- Sin políticas de insert/update/delete: solo las funciones de abajo escriben.

create or replace function public.er_settings(p_company uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'approvalSteps', least(2, greatest(0, coalesce((c.settings -> 'equipmentRequests' ->> 'approvalSteps')::int, 1))),
    'allowVehicles', coalesce((c.settings -> 'equipmentRequests' ->> 'allowVehicles')::boolean, true),
    'allowTools', coalesce((c.settings -> 'equipmentRequests' ->> 'allowTools')::boolean, true)
  ) from public.companies c where c.id = p_company;
$$;

/** Reservas que ocupan algo en unas fechas (pendientes o aprobadas). */
create or replace function public.er_booked_units(p_company uuid, p_kind text, p_asset text, p_start date, p_end date, p_exclude uuid default null)
returns int language sql stable security definer set search_path = public as $$
  select coalesce(sum(quantity), 0)::int from public.equipment_requests
   where company_id = p_company and asset_kind = p_kind and asset_id = p_asset
     and status in ('pending', 'approved')
     and start_date <= p_end and end_date >= p_start
     and (p_exclude is null or id <> p_exclude);
$$;

/** Lo que está libre esas fechas. Solo nombre y detalle: nunca quién lo tiene. */
create or replace function public.er_available(p_start date, p_end date)
returns table (asset_kind text, asset_id text, name text, detail text, units_free int)
language plpgsql stable security definer set search_path = public as $$
declare
  v_company uuid := public.get_my_company_id();
  v_set jsonb;
begin
  if v_company is null or p_start is null or p_end is null or p_end < p_start then
    return;
  end if;
  if not (public.user_has_permission(auth.uid(), 'canRequestEquipment')
          or public.user_has_permission(auth.uid(), 'canApproveEquipmentRequests')
          or public.user_has_permission(auth.uid(), 'canApproveEquipmentRequestsFinal')) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  v_set := public.er_settings(v_company);

  if (v_set ->> 'allowVehicles')::boolean then
    return query
      select 'vehicle'::text, v.id::text,
             coalesce(nullif(trim(v.label), ''), v.plate),
             case when nullif(trim(v.label), '') is not null then v.plate else null end,
             1
        from public.fleet_vehicles v
       where v.company_id = v_company and v.deleted_at is null
         and coalesce(v.vehicle_status, 'available') = 'available'
         and coalesce(trim(v.usual_driver_employee_id), '') = ''
         and public.er_booked_units(v_company, 'vehicle', v.id::text, p_start, p_end) = 0
       order by 3;
  end if;

  if (v_set ->> 'allowTools')::boolean then
    return query
      select 'inventory'::text, i.id,
             i.name,
             nullif(trim(coalesce(i.serial_number, '')), ''),
             (greatest(coalesce(i.quantity, 1), 1)::int - public.er_booked_units(v_company, 'inventory', i.id, p_start, p_end))
        from public.inventory_items i
       where i.company_id = v_company and i.deleted_at is null
         and coalesce(i.item_type, i.type) in ('tool', 'equipment')
         and coalesce(i.tool_status, 'available') = 'available'
         and i.assigned_to_employee_id is null
         and greatest(coalesce(i.quantity, 1), 1)::int - public.er_booked_units(v_company, 'inventory', i.id, p_start, p_end) > 0
       order by 3;
  end if;
end;
$$;

create or replace function public.er_notify(p_company uuid, p_users uuid[], p_type text, p_title text, p_body text, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.notifications (company_id, user_id, type, title, body, data)
  select p_company, u, p_type, p_title, p_body, p_data
    from unnest(p_users) u
   where u is not null and exists (select 1 from auth.users au where au.id = u);
exception when others then
  null; -- un aviso nunca impide registrar la solicitud
end;
$$;

create or replace function public.er_approvers(p_company uuid, p_step int, p_exclude uuid)
returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(up.id), '{}') from public.user_profiles up
   where up.company_id = p_company and up.deleted_at is null
     and coalesce(up.profile_status, 'active') = 'active'
     and up.id <> coalesce(p_exclude, '00000000-0000-0000-0000-000000000000'::uuid)
     and public.user_has_permission(up.id,
           case when p_step >= 2 then 'canApproveEquipmentRequestsFinal' else 'canApproveEquipmentRequests' end);
$$;

create or replace function public.er_create(
  p_asset_kind text, p_asset_id text, p_start date, p_end date,
  p_project_id text default null, p_notes text default null, p_quantity int default 1)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.get_my_company_id();
  v_set jsonb;
  v_steps int;
  v_name text;
  v_units int;
  v_qty int := greatest(coalesce(p_quantity, 1), 1);
  v_id uuid;
  v_me text := public.rr_my_name();
  v_dates text;
begin
  if v_company is null or not public.user_has_permission(auth.uid(), 'canRequestEquipment') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start then
    raise exception 'bad_dates' using errcode = '22023';
  end if;
  if p_project_id is not null and not exists (select 1 from public.projects where id = p_project_id and company_id = v_company) then
    raise exception 'bad_project' using errcode = '22023';
  end if;
  -- Solo se puede pedir lo que está libre esas fechas.
  select a.name, a.units_free into v_name, v_units
    from public.er_available(p_start, p_end) a
   where a.asset_kind = p_asset_kind and a.asset_id = p_asset_id;
  if v_name is null or coalesce(v_units, 0) < v_qty then
    raise exception 'not_available' using errcode = '22023';
  end if;

  v_set := public.er_settings(v_company);
  v_steps := (v_set ->> 'approvalSteps')::int;

  insert into public.equipment_requests (company_id, requested_by, requested_by_name, project_id, asset_kind, asset_id,
         asset_name, quantity, start_date, end_date, notes, status, steps_required)
  values (v_company, auth.uid(), v_me, p_project_id, p_asset_kind, p_asset_id, v_name, v_qty, p_start, p_end,
          nullif(left(trim(coalesce(p_notes, '')), 1000), ''),
          case when v_steps = 0 then 'approved' else 'pending' end, v_steps)
  returning id into v_id;

  v_dates := to_char(p_start, 'DD/MM') || case when p_end <> p_start then ' – ' || to_char(p_end, 'DD/MM') else '' end;
  if v_steps = 0 then
    perform public.er_notify(v_company,
      (select coalesce(array_agg(up.id), '{}') from public.user_profiles up
        where up.company_id = v_company and up.deleted_at is null and up.id <> auth.uid()
          and (public.user_has_permission(up.id, 'canManageFleet') or public.user_has_permission(up.id, 'canManageInventory'))),
      'equipment_request_booked', v_name, coalesce(v_me, '') || ' · ' || v_dates,
      jsonb_build_object('requestId', v_id, 'assetName', v_name, 'by', v_me, 'start', p_start, 'end', p_end));
  else
    perform public.er_notify(v_company, public.er_approvers(v_company, 1, auth.uid()),
      'equipment_request_new', v_name, coalesce(v_me, '') || ' · ' || v_dates,
      jsonb_build_object('requestId', v_id, 'assetName', v_name, 'by', v_me, 'start', p_start, 'end', p_end));
  end if;
  return v_id;
end;
$$;

create or replace function public.er_decide(p_id uuid, p_approve boolean, p_reason text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.get_my_company_id();
  r public.equipment_requests;
  v_step int;
  v_me text := public.rr_my_name();
  v_units int;
  v_total int;
  v_dates text;
begin
  select * into r from public.equipment_requests where id = p_id and company_id = v_company for update;
  if r.id is null then
    raise exception 'not_found' using errcode = '22023';
  end if;
  if r.status <> 'pending' then
    raise exception 'already_closed' using errcode = '22023';
  end if;
  v_step := r.steps_done + 1;
  if not public.user_has_permission(auth.uid(),
       case when v_step >= 2 then 'canApproveEquipmentRequestsFinal' else 'canApproveEquipmentRequests' end) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  v_dates := to_char(r.start_date, 'DD/MM') || case when r.end_date <> r.start_date then ' – ' || to_char(r.end_date, 'DD/MM') else '' end;

  if not p_approve then
    update public.equipment_requests
       set status = 'rejected', decided_by = auth.uid(), decided_by_name = v_me, decided_at = now(),
           reject_reason = nullif(left(trim(coalesce(p_reason, '')), 500), ''), updated_at = now(),
           approvals = approvals || jsonb_build_array(jsonb_build_object('step', v_step, 'by', auth.uid(), 'name', v_me, 'at', now(), 'ok', false))
     where id = r.id;
    perform public.er_notify(v_company, array[r.requested_by], 'equipment_request_rejected', r.asset_name, v_dates,
      jsonb_build_object('requestId', r.id, 'assetName', r.asset_name, 'by', v_me, 'reason', nullif(trim(coalesce(p_reason, '')), '')));
    return 'rejected';
  end if;

  if v_step >= r.steps_required then
    -- Comprobación final: que no se haya cruzado con otra reserva ya aprobada.
    if r.asset_kind = 'vehicle' then
      v_total := 1;
    else
      select greatest(coalesce(quantity, 1), 1)::int into v_total from public.inventory_items where id = r.asset_id and company_id = v_company;
    end if;
    select coalesce(sum(quantity), 0)::int into v_units from public.equipment_requests
     where company_id = v_company and asset_kind = r.asset_kind and asset_id = r.asset_id and status = 'approved'
       and start_date <= r.end_date and end_date >= r.start_date and id <> r.id;
    if v_units + r.quantity > coalesce(v_total, 1) then
      raise exception 'not_available' using errcode = '22023';
    end if;
    update public.equipment_requests
       set status = 'approved', steps_done = v_step, decided_by = auth.uid(), decided_by_name = v_me, decided_at = now(), updated_at = now(),
           approvals = approvals || jsonb_build_array(jsonb_build_object('step', v_step, 'by', auth.uid(), 'name', v_me, 'at', now(), 'ok', true))
     where id = r.id;
    perform public.er_notify(v_company, array[r.requested_by], 'equipment_request_approved', r.asset_name, v_dates,
      jsonb_build_object('requestId', r.id, 'assetName', r.asset_name, 'by', v_me));
    return 'approved';
  end if;

  update public.equipment_requests
     set steps_done = v_step, updated_at = now(),
         approvals = approvals || jsonb_build_array(jsonb_build_object('step', v_step, 'by', auth.uid(), 'name', v_me, 'at', now(), 'ok', true))
   where id = r.id;
  perform public.er_notify(v_company, public.er_approvers(v_company, v_step + 1, r.requested_by),
    'equipment_request_new', r.asset_name, coalesce(r.requested_by_name, '') || ' · ' || v_dates,
    jsonb_build_object('requestId', r.id, 'assetName', r.asset_name, 'by', r.requested_by_name, 'step', v_step + 1));
  return 'pending';
end;
$$;

/** Cancelar (quien pidió o quien aprueba) o marcar como devuelto antes de tiempo. */
create or replace function public.er_close(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_company uuid := public.get_my_company_id();
  r public.equipment_requests;
  v_manager boolean;
begin
  if p_status not in ('cancelled', 'returned') then
    raise exception 'bad_status' using errcode = '22023';
  end if;
  select * into r from public.equipment_requests where id = p_id and company_id = v_company for update;
  if r.id is null then
    raise exception 'not_found' using errcode = '22023';
  end if;
  v_manager := public.user_has_permission(auth.uid(), 'canApproveEquipmentRequests')
            or public.user_has_permission(auth.uid(), 'canApproveEquipmentRequestsFinal')
            or public.user_has_permission(auth.uid(), 'canManageFleet')
            or public.user_has_permission(auth.uid(), 'canManageInventory');
  if r.requested_by <> auth.uid() and not v_manager then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_status = 'cancelled' and r.status not in ('pending', 'approved') then
    raise exception 'already_closed' using errcode = '22023';
  end if;
  if p_status = 'returned' and r.status <> 'approved' then
    raise exception 'already_closed' using errcode = '22023';
  end if;
  update public.equipment_requests
     set status = p_status, updated_at = now(),
         end_date = case when p_status = 'returned' then least(end_date, greatest(start_date, (now() at time zone 'UTC')::date)) else end_date end
   where id = r.id;
end;
$$;

/** Qué lleva hoy cada persona (para el mapa): solo para quien puede ver el equipo. */
create or replace function public.er_active_today(p_day date default null)
returns table (user_id uuid, asset_kind text, asset_name text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_company uuid := public.get_my_company_id();
  v_day date := coalesce(p_day, (now() at time zone 'UTC')::date);
begin
  if v_company is null then
    return;
  end if;
  if not (public.user_has_permission(auth.uid(), 'canViewTimeclock')
          or public.user_has_permission(auth.uid(), 'canManageTimeclock')
          or public.user_has_permission(auth.uid(), 'canViewLogistics')
          or public.user_has_permission(auth.uid(), 'canViewFleet')
          or public.user_has_permission(auth.uid(), 'canApproveEquipmentRequests')
          or public.user_has_permission(auth.uid(), 'canViewProjects')) then
    return;
  end if;
  return query
    select e.requested_by, e.asset_kind, e.asset_name
      from public.equipment_requests e
     where e.company_id = v_company and e.status = 'approved'
       and e.start_date <= v_day and e.end_date >= v_day
     order by e.asset_kind desc, e.created_at;
end;
$$;

revoke all on function public.er_settings(uuid) from public, anon;
revoke all on function public.er_booked_units(uuid, text, text, date, date, uuid) from public, anon;
revoke all on function public.er_notify(uuid, uuid[], text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public.er_approvers(uuid, int, uuid) from public, anon, authenticated;
revoke all on function public.er_available(date, date) from public, anon;
revoke all on function public.er_create(text, text, date, date, text, text, int) from public, anon;
revoke all on function public.er_decide(uuid, boolean, text) from public, anon;
revoke all on function public.er_close(uuid, text) from public, anon;
revoke all on function public.er_active_today(date) from public, anon;
grant execute on function public.er_available(date, date) to authenticated;
grant execute on function public.er_create(text, text, date, date, text, text, int) to authenticated;
grant execute on function public.er_decide(uuid, boolean, text) to authenticated;
grant execute on function public.er_close(uuid, text) to authenticated;
grant execute on function public.er_active_today(date) to authenticated;
grant select on public.equipment_requests to authenticated;
