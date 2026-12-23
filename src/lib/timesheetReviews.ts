import { supabase } from "@/lib/supabase";

/** Envío, aprobación y notas de las hojas de horas: en la base de datos, compartidas por la empresa. */

export type TimesheetFlow = "draft" | "submitted" | "approved" | "rejected";
export type TimesheetReview = { status: TimesheetFlow; notes?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** El fichaje puede venir con el id del perfil o con el del empleado; en la base se guarda siempre el del perfil. */
export function timesheetUserId(clockEmployeeId: string, userToEmployee: Record<string, string>): string | null {
  if (!clockEmployeeId) return null;
  if (userToEmployee[clockEmployeeId]) return clockEmployeeId;
  const hit = Object.entries(userToEmployee).find(([, emp]) => emp === clockEmployeeId);
  if (hit) return hit[0];
  return UUID.test(clockEmployeeId) ? clockEmployeeId : null;
}

/** Clave `usuario|fecha`: lunes de la semana para el estado, día para las notas. */
export const timesheetKey = (userId: string | null, ymd: string): string => `${userId ?? ""}|${ymd}`;

export async function fetchTimesheetReviews(companyId: string, fromYmd: string) {
  const [r, n] = await Promise.all([
    supabase
      .from("timesheet_reviews")
      .select("user_id, week_start, status, notes")
      .eq("company_id", companyId)
      .gte("week_start", fromYmd)
      .order("week_start", { ascending: false }),
    supabase
      .from("timesheet_day_notes")
      .select("user_id, work_date, note")
      .eq("company_id", companyId)
      .gte("work_date", fromYmd)
      .order("work_date", { ascending: false }),
  ]);
  if (r.error) throw r.error;
  if (n.error) throw n.error;
  const reviews: Record<string, TimesheetReview> = {};
  for (const x of (r.data ?? []) as { user_id: string; week_start: string; status: TimesheetFlow; notes: string | null }[]) {
    reviews[timesheetKey(x.user_id, x.week_start)] = { status: x.status, notes: x.notes ?? undefined };
  }
  const notes: Record<string, string> = {};
  for (const x of (n.data ?? []) as { user_id: string; work_date: string; note: string }[]) {
    notes[timesheetKey(x.user_id, x.work_date)] = x.note;
  }
  return { reviews, notes };
}

export async function submitTimesheet(weekStart: string): Promise<void> {
  const { error } = await supabase.rpc("timesheet_submit", { p_week_start: weekStart });
  if (error) throw error;
}

export async function reviewTimesheet(
  userId: string,
  weekStart: string,
  status: "approved" | "rejected",
  notes: string
): Promise<void> {
  const { error } = await supabase.rpc("timesheet_review", {
    p_user: userId,
    p_week_start: weekStart,
    p_status: status,
    p_notes: notes,
  });
  if (error) throw error;
}

export async function saveTimesheetNote(ymd: string, note: string): Promise<void> {
  const { error } = await supabase.rpc("timesheet_save_note", { p_date: ymd, p_note: note.slice(0, 2000) });
  if (error) throw error;
}
