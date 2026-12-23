-- Hojas de horas: envío, aprobación y notas del día. Antes solo vivían en el navegador de cada persona.
create table if not exists public.timesheet_reviews (
  company_id uuid not null references public.companies(id),
  user_id uuid not null,
  week_start date not null check (extract(isodow from week_start) = 1),
  status text not null check (status in ('submitted', 'approved', 'rejected')),
  notes text,
  submitted_at timestamptz,
  reviewed_by uuid,
  reviewed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (company_id, user_id, week_start)
);
create table if not exists public.timesheet_day_notes (
  company_id uuid not null references public.companies(id),
  user_id uuid not null,
  work_date date not null,
  note text not null default '' check (length(note) <= 2000),
  updated_at timestamptz not null default now(),
  primary key (company_id, user_id, work_date)
);
alter table public.timesheet_reviews enable row level security;
alter table public.timesheet_day_notes enable row level security;
revoke all on public.timesheet_reviews, public.timesheet_day_notes from anon, authenticated;
grant select on public.timesheet_reviews, public.timesheet_day_notes to authenticated;

-- Cada persona ve lo suyo; quien lleva horas, nóminas o turnos ve lo de su empresa.
create policy timesheet_reviews_select on public.timesheet_reviews for select to authenticated
  using (company_id = public.get_my_company_id() and (user_id = auth.uid()
    or public.has_any_permission(array['canManageTimesheets','canManagePayroll','canViewPayroll','canExportPayroll','canCreateShifts'])));
create policy timesheet_day_notes_select on public.timesheet_day_notes for select to authenticated
  using (company_id = public.get_my_company_id() and (user_id = auth.uid()
    or public.has_any_permission(array['canManageTimesheets','canManagePayroll','canViewPayroll','canExportPayroll','canCreateShifts'])));
-- Sin políticas de escritura: solo escriben las funciones de abajo.

create or replace function public.timesheet_submit(p_week_start date)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_my_company_id();
begin
  if auth.uid() is null or v_company is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  insert into public.timesheet_reviews (company_id, user_id, week_start, status, submitted_at)
  values (v_company, auth.uid(), p_week_start, 'submitted', now())
  on conflict (company_id, user_id, week_start) do update
    set status = 'submitted', submitted_at = now(), updated_at = now()
    where timesheet_reviews.status <> 'approved';
  if not found then raise exception 'already_approved'; end if;
end $$;

create or replace function public.timesheet_review(p_user uuid, p_week_start date, p_status text, p_notes text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_my_company_id(); v_old text; v_name text; v_by text;
begin
  if auth.uid() is null or v_company is null
     or not public.has_any_permission(array['canManageTimesheets','canManagePayroll']) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('approved', 'rejected') then raise exception 'bad_status'; end if;
  select coalesce(full_name, email) into v_name from public.user_profiles where id = p_user and company_id = v_company;
  if not found then raise exception 'not_found'; end if;
  select coalesce(full_name, email) into v_by from public.user_profiles where id = auth.uid();
  select status into v_old from public.timesheet_reviews
   where company_id = v_company and user_id = p_user and week_start = p_week_start;
  insert into public.timesheet_reviews (company_id, user_id, week_start, status, notes, reviewed_by, reviewed_at)
  values (v_company, p_user, p_week_start, p_status, nullif(trim(p_notes), ''), auth.uid(), now())
  on conflict (company_id, user_id, week_start) do update
    set status = excluded.status, notes = excluded.notes, reviewed_by = excluded.reviewed_by,
        reviewed_at = now(), updated_at = now();
  insert into public.audit_logs (company_id, user_id, user_name, action, entity_type, entity_id, entity_name, old_value, new_value)
  values (v_company, auth.uid(), v_by, 'timesheet_' || p_status, 'timesheet', p_user || '|' || p_week_start,
          v_name || ' · ' || p_week_start, jsonb_build_object('status', v_old),
          jsonb_build_object('status', p_status, 'notes', nullif(trim(p_notes), '')));
end $$;

create or replace function public.timesheet_save_note(p_date date, p_note text)
returns void language plpgsql security definer set search_path = public as $$
declare v_company uuid := public.get_my_company_id();
begin
  if auth.uid() is null or v_company is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if exists (select 1 from public.timesheet_reviews where company_id = v_company and user_id = auth.uid()
              and week_start = date_trunc('week', p_date)::date and status = 'approved') then
    raise exception 'already_approved';
  end if;
  insert into public.timesheet_day_notes (company_id, user_id, work_date, note)
  values (v_company, auth.uid(), p_date, trim(coalesce(p_note, '')))
  on conflict (company_id, user_id, work_date) do update set note = excluded.note, updated_at = now();
end $$;

revoke all on function public.timesheet_submit(date), public.timesheet_review(uuid, date, text, text), public.timesheet_save_note(date, text) from public, anon;
grant execute on function public.timesheet_submit(date), public.timesheet_review(uuid, date, text, text), public.timesheet_save_note(date, text) to authenticated;
