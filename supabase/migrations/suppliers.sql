-- Proveedores de la empresa. Antes solo vivían en la memoria del navegador y se perdían al recargar.
create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  name text not null,
  phone text,
  email text,
  web_link text,
  address text,
  order_link text,
  surplus_scrap_link text,
  contacts jsonb not null default '[]'::jsonb,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists suppliers_company_idx on public.suppliers (company_id) where deleted_at is null;
alter table public.suppliers enable row level security;
create policy suppliers_select_company on public.suppliers
  for select to authenticated using (company_id = public.get_my_company_id());
create policy suppliers_insert_company on public.suppliers
  for insert to authenticated with check (company_id = public.get_my_company_id() and public.has_any_permission(array['canManageSuppliers','canEditLogistics']));
create policy suppliers_update_company on public.suppliers
  for update to authenticated
  using (company_id = public.get_my_company_id() and public.has_any_permission(array['canManageSuppliers','canEditLogistics']))
  with check (company_id = public.get_my_company_id() and public.has_any_permission(array['canManageSuppliers','canEditLogistics']));
grant select, insert, update on public.suppliers to authenticated;
create trigger trg_company_id_immutable before update of company_id on public.suppliers
  for each row execute function public.prevent_company_id_change();
