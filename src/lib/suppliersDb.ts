import type { Supplier, SupplierContact } from "@/components/LogisticsModule";
import { supabase } from "@/lib/supabase";

/** Proveedores de la empresa (tabla `suppliers`): compartidos por todos los usuarios y dispositivos. */

const s = (v: unknown): string => (typeof v === "string" ? v : "");
const orNull = (v: string | undefined): string | null => (v && v.trim() ? v.trim() : null);

export function supplierFromRow(r: Record<string, unknown>): Supplier {
  return {
    id: String(r.id),
    name: s(r.name),
    phone: s(r.phone),
    email: s(r.email),
    webLink: s(r.web_link),
    address: s(r.address),
    orderLink: s(r.order_link) || undefined,
    surplusScrapLink: s(r.surplus_scrap_link) || undefined,
    contacts: Array.isArray(r.contacts) ? (r.contacts as SupplierContact[]) : [],
  };
}

export function supplierToRow(d: Partial<Supplier>): Record<string, unknown> {
  return {
    name: (d.name ?? "").trim(),
    phone: orNull(d.phone),
    email: orNull(d.email),
    web_link: orNull(d.webLink),
    address: orNull(d.address),
    order_link: orNull(d.orderLink),
    surplus_scrap_link: orNull(d.surplusScrapLink),
    contacts: d.contacts ?? [],
  };
}

export async function fetchSuppliers(companyId: string): Promise<Supplier[]> {
  const { data, error } = await supabase
    .from("suppliers")
    .select("*")
    .eq("company_id", companyId)
    .is("deleted_at", null)
    .order("name");
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(supplierFromRow);
}

/** Crea o actualiza. Lanza si el servidor no lo guarda. */
export async function saveSupplierDb(companyId: string, id: string | null, d: Partial<Supplier>): Promise<Supplier> {
  const row = supplierToRow(d);
  const q = id
    ? supabase.from("suppliers").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id).eq("company_id", companyId)
    : supabase.from("suppliers").insert({ ...row, company_id: companyId });
  const { data, error } = await q.select("*").single();
  if (error) throw error;
  return supplierFromRow(data as Record<string, unknown>);
}

export async function deleteSupplierDb(companyId: string, id: string): Promise<void> {
  const { error } = await supabase
    .from("suppliers")
    .update({ deleted_at: new Date().toISOString() })
    .eq("id", id)
    .eq("company_id", companyId)
    .select("id")
    .single();
  if (error) throw error;
}
