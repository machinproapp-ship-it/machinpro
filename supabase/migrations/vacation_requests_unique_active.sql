-- Evita solicitudes de vacaciones duplicadas (mismo usuario y mismas fechas) mientras estén pendientes o aprobadas.
-- Aplicada en producción el 7 dic 2026.
create unique index if not exists vacation_requests_unique_active
  on public.vacation_requests (user_id, start_date, end_date)
  where status in ('pending','approved');
