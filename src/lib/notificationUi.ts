/** Values for filter dropdowns (must match rows in `notifications.type`). */
export const NOTIFICATION_TYPES_FOR_FILTER = [
  "photo_approved",
  "photo_rejected",
  "project_assigned",
  "shift_created",
  "shift_updated",
  "daily_report_pending",
  "daily_report_submitted",
  "cert_expiring_15",
  "cert_expiring_7",
  "cert_expired",
] as const;

/** Etiquetas de lista según type (claves en locales). */
export function notificationDisplayTitle(type: string, storedTitle: string, tl: Record<string, string>): string {
  const map: Record<string, string> = {
    photo_approved: tl.notif_photo_approved_title ?? storedTitle,
    photo_rejected: tl.notif_photo_rejected_title ?? storedTitle,
    project_assigned: tl.notif_project_assigned_title ?? storedTitle,
    shift_created: tl.notif_shift_created_title ?? storedTitle,
    shift_updated: tl.notif_shift_updated_title ?? storedTitle,
    daily_report_pending: tl.notif_daily_report_title ?? storedTitle,
    daily_report_submitted: tl.notif_daily_report_submitted_title ?? storedTitle,
    cert_expiring_15: tl.notif_cert_expiring_15_title ?? storedTitle,
    cert_expiring_7: tl.notif_cert_expiring_7_title ?? storedTitle,
    cert_expired: tl.notif_cert_expired_title ?? storedTitle,
    // Vacaciones: se muestran en el idioma de quien las lee, no en el de quien las creó.
    vacation_pending_approval:
      tl.notif_vacation_pending_title ?? tl.schedule_vacation_pending_list ?? storedTitle,
    vacation_approved: tl.notif_vacation_approved_title ?? tl.vacations_approved ?? storedTitle,
    vacation_rejected: tl.notif_vacation_rejected_title ?? storedTitle,
  };
  // Reservas de vehículos y equipos: «Reserva aprobada: Camioneta Ford» en el idioma de quien lo lee.
  const erKey: Record<string, string> = {
    equipment_request_new: "notif_er_new_title",
    equipment_request_approved: "notif_er_approved_title",
    equipment_request_rejected: "notif_er_rejected_title",
    equipment_request_booked: "notif_er_booked_title",
  };
  if (erKey[type] && tl[erKey[type]]) return tl[erKey[type]].replace(/\{asset\}/g, storedTitle ?? "");
  return map[type] ?? storedTitle ?? "";
}

export function notificationDisplayBody(
  type: string,
  storedBody: string | null | undefined,
  data: Record<string, unknown> | null | undefined,
  tl: Record<string, string>
): string | null {
  const cert = typeof data?.cert_name === "string" ? data.cert_name : "";
  const proj = typeof data?.project === "string" ? data.project : "";
  const dt = typeof data?.date === "string" ? data.date : "";
  const map: Record<string, string> = {
    daily_report_submitted: (tl.notif_daily_report_submitted_body ?? "")
      .replace(/\{project\}/g, proj)
      .replace(/\{date\}/g, dt),
    cert_expiring_15: (tl.notif_cert_expiring_15_body ?? "").replace(/\{cert\}/g, cert),
    cert_expiring_7: (tl.notif_cert_expiring_7_body ?? "").replace(/\{cert\}/g, cert),
    cert_expired: (tl.notif_cert_expired_body ?? "").replace(/\{cert\}/g, cert),
  };
  const localized = map[type];
  if (localized) return localized || null;
  // Turnos: mostrar la fecha para que varios turnos creados a la vez no parezcan repetidos.
  if ((type === "shift_created" || type === "shift_updated") && !storedBody && dt) return dt;
  return storedBody ?? null;
}

export function formatNotificationRelative(iso: string, tl: Record<string, string>): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "—";
  const diff = Date.now() - t;
  const sec = Math.floor(diff / 1000);
  if (sec < 45) return tl.notifications_just_now ?? "Just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return (tl.notifications_minutes_ago ?? "{n} min ago").replace("{n}", String(Math.max(1, min)));
  const h = Math.floor(min / 60);
  if (h < 48) return (tl.notifications_hours_ago ?? "{n} h ago").replace("{n}", String(Math.max(1, h)));
  const d = Math.floor(h / 24);
  return (tl.notifications_days_ago ?? "{n} d ago").replace("{n}", String(Math.max(1, d)));
}
