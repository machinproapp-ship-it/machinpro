import { supabase } from "@/lib/supabase";

/**
 * Reservas de vehículos y equipos por días.
 * Quien tiene permiso pide algo libre; la empresa decide si hace falta aprobación (0, 1 o 2 pasos).
 * Todo cambio pasa por funciones del servidor (er_*) que comprueban permisos y disponibilidad.
 */

export type EquipmentRequestStatus = "pending" | "approved" | "rejected" | "cancelled" | "returned";

export interface EquipmentRequest {
  id: string;
  requestedBy: string;
  requestedByName: string;
  projectId?: string;
  assetKind: "vehicle" | "inventory";
  assetId: string;
  assetName: string;
  quantity: number;
  startDate: string;
  endDate: string;
  notes?: string;
  status: EquipmentRequestStatus;
  stepsRequired: number;
  stepsDone: number;
  decidedByName?: string;
  rejectReason?: string;
  createdAt: string;
}

export interface AvailableAsset {
  assetKind: "vehicle" | "inventory";
  assetId: string;
  name: string;
  detail?: string;
  unitsFree: number;
}

const STATUSES: EquipmentRequestStatus[] = ["pending", "approved", "rejected", "cancelled", "returned"];
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

export function equipmentRequestFromRow(r: Record<string, unknown>): EquipmentRequest {
  const st = String(r.status ?? "pending") as EquipmentRequestStatus;
  return {
    id: String(r.id),
    requestedBy: String(r.requested_by ?? ""),
    requestedByName: String(r.requested_by_name ?? ""),
    projectId: str(r.project_id),
    assetKind: r.asset_kind === "vehicle" ? "vehicle" : "inventory",
    assetId: String(r.asset_id ?? ""),
    assetName: String(r.asset_name ?? ""),
    quantity: Number(r.quantity ?? 1) || 1,
    startDate: String(r.start_date ?? "").slice(0, 10),
    endDate: String(r.end_date ?? "").slice(0, 10),
    notes: str(r.notes),
    status: STATUSES.includes(st) ? st : "pending",
    stepsRequired: Number(r.steps_required ?? 1) || 0,
    stepsDone: Number(r.steps_done ?? 0) || 0,
    decidedByName: str(r.decided_by_name),
    rejectReason: str(r.reject_reason),
    createdAt: String(r.created_at ?? new Date().toISOString()),
  };
}

export type EquipmentActionError =
  | "not_allowed"
  | "not_available"
  | "bad_dates"
  | "already_closed"
  | "not_ready"
  | "network";

function mapError(e: unknown): EquipmentActionError {
  const m = e && typeof e === "object" && "message" in e ? String((e as { message: unknown }).message) : String(e);
  if (/not_allowed/.test(m)) return "not_allowed";
  if (/not_available/.test(m)) return "not_available";
  if (/bad_dates/.test(m)) return "bad_dates";
  if (/already_closed/.test(m)) return "already_closed";
  if (/does not exist|schema cache|Could not find the function/i.test(m)) return "not_ready";
  return "network";
}

type Result<T> = { ok: true; data: T } | { ok: false; error: EquipmentActionError };

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<Result<T>> {
  try {
    const { data, error } = await supabase.rpc(fn, args);
    if (error) return { ok: false, error: mapError(error) };
    return { ok: true, data: data as T };
  } catch (e) {
    return { ok: false, error: mapError(e) };
  }
}

export async function fetchEquipmentRequests(companyId: string, limit = 300): Promise<EquipmentRequest[]> {
  const { data, error } = await supabase
    .from("equipment_requests")
    .select("*")
    .eq("company_id", companyId)
    .order("start_date", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(equipmentRequestFromRow);
}

export async function fetchAvailableAssets(start: string, end: string): Promise<Result<AvailableAsset[]>> {
  const r = await rpc<Record<string, unknown>[]>("er_available", { p_start: start, p_end: end });
  if (!r.ok) return r;
  return {
    ok: true,
    data: (r.data ?? []).map((row) => ({
      assetKind: row.asset_kind === "vehicle" ? "vehicle" : "inventory",
      assetId: String(row.asset_id ?? ""),
      name: String(row.name ?? ""),
      detail: str(row.detail),
      unitsFree: Number(row.units_free ?? 1) || 1,
    })),
  };
}

export const createEquipmentRequest = (args: {
  assetKind: "vehicle" | "inventory";
  assetId: string;
  start: string;
  end: string;
  projectId?: string | null;
  notes?: string | null;
  quantity?: number;
}) =>
  rpc<string>("er_create", {
    p_asset_kind: args.assetKind,
    p_asset_id: args.assetId,
    p_start: args.start,
    p_end: args.end,
    p_project_id: args.projectId || null,
    p_notes: args.notes || null,
    p_quantity: args.quantity ?? 1,
  });

export const decideEquipmentRequest = (id: string, approve: boolean, reason?: string) =>
  rpc<string>("er_decide", { p_id: id, p_approve: approve, p_reason: reason || null });

export const closeEquipmentRequest = (id: string, status: "cancelled" | "returned") =>
  rpc<null>("er_close", { p_id: id, p_status: status });

/** Qué lleva hoy cada persona (vehículos y equipos reservados), para el mapa del equipo. */
export async function fetchCarriedToday(day: string): Promise<Record<string, { vehicle?: string; tools: string[] }>> {
  const out: Record<string, { vehicle?: string; tools: string[] }> = {};
  try {
    const { data, error } = await supabase.rpc("er_active_today", { p_day: day });
    if (error) return out;
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const uid = String(row.user_id ?? "");
      if (!uid) continue;
      const slot = (out[uid] ??= { tools: [] });
      const name = String(row.asset_name ?? "");
      if (row.asset_kind === "vehicle") {
        if (!slot.vehicle) slot.vehicle = name;
      } else if (name) {
        slot.tools.push(name);
      }
    }
  } catch {
    /* sin reservas o sin conexión: el mapa sigue igual */
  }
  return out;
}

/** Reserva que está en curso o por venir (aprobada y sin terminar). */
export const isActiveOrUpcoming = (r: EquipmentRequest, todayYmd: string) =>
  r.status === "approved" && r.endDate >= todayYmd;

/** El paso que le toca a una solicitud pendiente (1 o 2). */
export const pendingStep = (r: EquipmentRequest) => Math.min(2, r.stepsDone + 1);
