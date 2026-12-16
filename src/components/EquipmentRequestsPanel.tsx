"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarRange, Check, ChevronDown, Loader2, Phone, Plus, Settings2, Truck, Wrench, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import {
  closeEquipmentRequest,
  createEquipmentRequest,
  decideEquipmentRequest,
  fetchAvailableAssets,
  fetchEquipmentRequests,
  isActiveOrUpcoming,
  pendingStep,
  type AvailableAsset,
  type EquipmentActionError,
  type EquipmentRequest,
} from "@/lib/equipmentRequests";
import {
  DEFAULT_EQUIPMENT_REQUEST_SETTINGS,
  normalizeEquipmentRequestSettings,
  type EquipmentRequestSettings,
} from "@/lib/companySettingsTypes";

export interface EquipmentRequestsPanelProps {
  labels: Record<string, string>;
  companyId: string;
  currentUserId: string;
  /** Puede pedir (reservar) cosas libres. */
  canRequest: boolean;
  canApproveStep1: boolean;
  canApproveStep2: boolean;
  /** Logística: ve todas las reservas y quién tiene cada cosa, y puede cancelar o marcar devuelto. */
  canSeeAll: boolean;
  canManage: boolean;
  /** Puede cambiar cómo funcionan las reservas en su empresa. */
  canConfigure: boolean;
  projects: { id: string; name: string }[];
  suppliers: { id: string; name: string; phone?: string; email?: string }[];
  defaultProjectId?: string;
  startWithForm?: boolean;
  dateLocale: string;
  onToast?: (type: "success" | "error", message: string) => void;
}

function localYmd(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const inputCls =
  "w-full rounded-xl border border-zinc-300 dark:border-slate-600 bg-white dark:bg-slate-800 px-3 py-2.5 text-sm text-zinc-900 dark:text-zinc-100 min-h-[44px]";

export function EquipmentRequestsPanel({
  labels,
  companyId,
  currentUserId,
  canRequest,
  canApproveStep1,
  canApproveStep2,
  canSeeAll,
  canManage,
  canConfigure,
  projects,
  suppliers,
  defaultProjectId,
  startWithForm = false,
  dateLocale,
  onToast,
}: EquipmentRequestsPanelProps) {
  const L = useCallback((k: string, fb: string) => labels[k] ?? fb, [labels]);
  const today = localYmd();

  const [rows, setRows] = useState<EquipmentRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);

  const [formOpen, setFormOpen] = useState(startWithForm && canRequest);
  const [start, setStart] = useState(today);
  const [end, setEnd] = useState(today);
  const [projectId, setProjectId] = useState(defaultProjectId ?? "");
  const [notes, setNotes] = useState("");
  const [available, setAvailable] = useState<AvailableAsset[] | null>(null);
  const [availLoading, setAvailLoading] = useState(false);
  const [picked, setPicked] = useState<string>("");
  const [qty, setQty] = useState(1);
  const [sending, setSending] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settings, setSettings] = useState<EquipmentRequestSettings>(DEFAULT_EQUIPMENT_REQUEST_SETTINGS);
  const [settingsSaving, setSettingsSaving] = useState(false);

  const errorText = useCallback(
    (e: EquipmentActionError) => {
      switch (e) {
        case "not_allowed":
          return L("er_err_not_allowed", "No tienes permiso para esto.");
        case "not_available":
          return L("er_err_not_available", "Ya no está libre en esas fechas. Elige otra cosa u otras fechas.");
        case "bad_dates":
          return L("er_err_bad_dates", "Revisa las fechas: el final no puede ser antes del inicio.");
        case "already_closed":
          return L("er_err_closed", "Esta reserva ya estaba cerrada.");
        default:
          return L("er_err_network", "No se pudo guardar. Revisa la conexión e inténtalo otra vez.");
      }
    },
    [L]
  );

  const reload = useCallback(async () => {
    if (!companyId) return;
    try {
      setRows(await fetchEquipmentRequests(companyId));
      setLoadError(false);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [companyId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!canConfigure || !companyId) return;
    let alive = true;
    void (async () => {
      try {
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (!token) return;
        const res = await fetch(`/api/company/settings?companyId=${encodeURIComponent(companyId)}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const j = (await res.json()) as { settings?: { equipmentRequests?: unknown } };
        const s = normalizeEquipmentRequestSettings(j.settings?.equipmentRequests);
        if (alive && s) setSettings(s);
      } catch {
        /* valores por defecto */
      }
    })();
    return () => {
      alive = false;
    };
  }, [canConfigure, companyId]);

  // Lo libre en las fechas elegidas (nunca quién tiene cada cosa).
  useEffect(() => {
    if (!formOpen || !start || !end) return;
    if (end < start) {
      setAvailable([]);
      return;
    }
    let alive = true;
    setAvailLoading(true);
    void fetchAvailableAssets(start, end).then((r) => {
      if (!alive) return;
      setAvailLoading(false);
      if (r.ok) {
        setAvailable(r.data);
        setPicked((prev) => (r.data.some((a) => `${a.assetKind}:${a.assetId}` === prev) ? prev : ""));
      } else {
        setAvailable([]);
        onToast?.("error", errorText(r.error));
      }
    });
    return () => {
      alive = false;
    };
  }, [formOpen, start, end, errorText, onToast]);

  const projectName = useMemo(() => {
    const m = new Map(projects.map((p) => [p.id, p.name]));
    return (id?: string) => (id ? m.get(id) ?? "" : "");
  }, [projects]);

  const fmtDate = useCallback(
    (ymd: string) => {
      const [y, m, d] = ymd.split("-").map(Number);
      if (!y || !m || !d) return ymd;
      return new Date(y, m - 1, d).toLocaleDateString(dateLocale, { day: "numeric", month: "short" });
    },
    [dateLocale]
  );
  const fmtRange = (r: { startDate: string; endDate: string }) =>
    r.startDate === r.endDate ? fmtDate(r.startDate) : `${fmtDate(r.startDate)} – ${fmtDate(r.endDate)}`;

  const statusLabel = (r: EquipmentRequest) => {
    switch (r.status) {
      case "pending":
        return r.stepsRequired > 1
          ? L("er_status_pending_step", "Pendiente (paso {n} de {total})")
              .replace("{n}", String(pendingStep(r)))
              .replace("{total}", String(r.stepsRequired))
          : L("er_status_pending", "Pendiente de aprobar");
      case "approved":
        return r.endDate < today ? L("er_status_finished", "Terminada") : L("er_status_approved", "Aprobada");
      case "rejected":
        return L("er_status_rejected", "Rechazada");
      case "cancelled":
        return L("er_status_cancelled", "Cancelada");
      case "returned":
        return L("er_status_returned", "Devuelta");
    }
  };
  const statusCls = (r: EquipmentRequest) =>
    r.status === "pending"
      ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
      : r.status === "approved" && r.endDate >= today
        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
        : r.status === "rejected"
          ? "bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200"
          : "bg-zinc-100 text-zinc-700 dark:bg-slate-800 dark:text-zinc-300";

  const canDecide = (r: EquipmentRequest) =>
    r.status === "pending" && (pendingStep(r) >= 2 ? canApproveStep2 : canApproveStep1);

  const toApprove = rows.filter(canDecide);
  const activeAll = canSeeAll ? rows.filter((r) => isActiveOrUpcoming(r, today)).sort((a, b) => a.startDate.localeCompare(b.startDate)) : [];
  const mine = rows.filter((r) => r.requestedBy === currentUserId).slice(0, 20);
  const history = canSeeAll
    ? rows.filter((r) => !(r.status === "pending") && !isActiveOrUpcoming(r, today)).slice(0, 40)
    : [];

  const run = async (id: string, fn: () => Promise<{ ok: true } | { ok: false; error: EquipmentActionError }>, ok: string) => {
    setBusyId(id);
    const r = await fn();
    setBusyId(null);
    if (r.ok) {
      onToast?.("success", ok);
      await reload();
    } else {
      onToast?.("error", errorText(r.error));
      await reload();
    }
  };

  const pickedAsset = available?.find((a) => `${a.assetKind}:${a.assetId}` === picked) ?? null;

  const submit = async () => {
    if (!pickedAsset || sending) return;
    setSending(true);
    const r = await createEquipmentRequest({
      assetKind: pickedAsset.assetKind,
      assetId: pickedAsset.assetId,
      start,
      end,
      projectId: projectId || null,
      notes: notes.trim() || null,
      quantity: Math.min(Math.max(1, qty), pickedAsset.unitsFree),
    });
    setSending(false);
    if (r.ok) {
      onToast?.("success", L("er_sent", "Reserva enviada."));
      setFormOpen(false);
      setPicked("");
      setNotes("");
      setQty(1);
      await reload();
    } else {
      onToast?.("error", errorText(r.error));
      if (r.error === "not_available") setAvailable((a) => (a ? a.filter((x) => x !== pickedAsset) : a));
    }
  };

  const saveSettings = async () => {
    setSettingsSaving(true);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      const res = await fetch("/api/company/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ companyId, merge: { equipmentRequests: settings } }),
      });
      if (!res.ok) throw new Error(String(res.status));
      onToast?.("success", L("toast_saved", "Guardado"));
      setSettingsOpen(false);
    } catch {
      onToast?.("error", L("er_err_network", "No se pudo guardar. Revisa la conexión e inténtalo otra vez."));
    } finally {
      setSettingsSaving(false);
    }
  };

  const assetIcon = (kind: "vehicle" | "inventory") =>
    kind === "vehicle" ? (
      <Truck className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
    ) : (
      <Wrench className="h-4 w-4 shrink-0 text-amber-600" aria-hidden />
    );

  const renderRow = (r: EquipmentRequest, showHolder: boolean, actions?: React.ReactNode) => (
    <li key={r.id} className="rounded-xl border border-zinc-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <p className="flex items-center gap-2 text-sm font-semibold text-zinc-900 dark:text-white">
            {assetIcon(r.assetKind)}
            <span className="truncate">
              {r.assetName}
              {r.quantity > 1 ? ` ×${r.quantity}` : ""}
            </span>
          </p>
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            {fmtRange(r)}
            {r.projectId ? ` · ${projectName(r.projectId)}` : ""}
          </p>
          {showHolder ? (
            <p className="text-xs text-zinc-600 dark:text-zinc-400">
              {L("er_requested_by", "Pide")}: <span className="font-medium text-zinc-800 dark:text-zinc-200">{r.requestedByName || "—"}</span>
            </p>
          ) : null}
          {r.notes ? <p className="text-xs text-zinc-500 dark:text-zinc-400 italic">{r.notes}</p> : null}
          {r.status === "rejected" && r.rejectReason ? (
            <p className="text-xs text-red-700 dark:text-red-300">{r.rejectReason}</p>
          ) : null}
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${statusCls(r)}`}>{statusLabel(r)}</span>
      </div>
      {actions}
    </li>
  );

  const btn =
    "inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium min-h-[44px] disabled:opacity-50";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-2 text-base font-semibold text-zinc-900 dark:text-white">
            <CalendarRange className="h-5 w-5 text-amber-600" aria-hidden />
            {L("er_title", "Reservas de vehículos y equipos")}
          </h3>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {L("er_subtitle", "Solo se puede reservar lo que está libre en esas fechas.")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canConfigure ? (
            <button
              type="button"
              onClick={() => setSettingsOpen((o) => !o)}
              className={`${btn} border border-zinc-300 dark:border-slate-600 text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-slate-800`}
            >
              <Settings2 className="h-4 w-4" aria-hidden />
              {L("er_settings", "Cómo funcionan")}
            </button>
          ) : null}
          {canRequest && !formOpen ? (
            <button
              type="button"
              onClick={() => setFormOpen(true)}
              className={`${btn} bg-amber-600 hover:bg-amber-500 text-white`}
            >
              <Plus className="h-4 w-4" aria-hidden />
              {L("er_new", "Nueva reserva")}
            </button>
          ) : null}
        </div>
      </div>

      {settingsOpen && canConfigure ? (
        <div className="rounded-xl border border-zinc-200 dark:border-slate-700 bg-zinc-50 dark:bg-slate-900/60 p-4 space-y-3">
          <label className="block text-sm text-zinc-800 dark:text-zinc-200">
            {L("er_settings_steps", "Aprobación de las reservas")}
            <select
              className={`${inputCls} mt-1.5`}
              value={settings.approvalSteps}
              onChange={(e) =>
                setSettings((s) => ({ ...s, approvalSteps: Number(e.target.value) as 0 | 1 | 2 }))
              }
            >
              <option value={0}>{L("er_steps_0", "Sin aprobación: se aceptan solas")}</option>
              <option value={1}>{L("er_steps_1", "Una aprobación")}</option>
              <option value={2}>{L("er_steps_2", "Dos aprobaciones seguidas")}</option>
            </select>
          </label>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            {L(
              "er_settings_perm_hint",
              "Quién pide y quién aprueba cada paso se elige en Roles y permisos (Logística)."
            )}
          </p>
          <label className="flex min-h-[44px] items-center gap-3 text-sm text-zinc-800 dark:text-zinc-200">
            <input
              type="checkbox"
              className="h-5 w-5 accent-amber-600"
              checked={settings.allowVehicles}
              onChange={(e) => setSettings((s) => ({ ...s, allowVehicles: e.target.checked }))}
            />
            {L("er_allow_vehicles", "Se pueden reservar vehículos")}
          </label>
          <label className="flex min-h-[44px] items-center gap-3 text-sm text-zinc-800 dark:text-zinc-200">
            <input
              type="checkbox"
              className="h-5 w-5 accent-amber-600"
              checked={settings.allowTools}
              onChange={(e) => setSettings((s) => ({ ...s, allowTools: e.target.checked }))}
            />
            {L("er_allow_tools", "Se pueden reservar herramientas y maquinaria")}
          </label>
          <button
            type="button"
            disabled={settingsSaving}
            onClick={() => void saveSettings()}
            className={`${btn} w-full sm:w-auto bg-amber-600 hover:bg-amber-500 text-white`}
          >
            {settingsSaving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {L("hazards_save", "Guardar")}
          </button>
        </div>
      ) : null}

      {formOpen && canRequest ? (
        <div className="rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50/60 dark:bg-amber-900/10 p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block text-sm text-zinc-800 dark:text-zinc-200">
              {L("er_from", "Desde")}
              <input
                type="date"
                className={`${inputCls} mt-1.5`}
                value={start}
                min={today}
                onChange={(e) => {
                  const v = e.target.value;
                  setStart(v);
                  if (end < v) setEnd(v);
                }}
              />
            </label>
            <label className="block text-sm text-zinc-800 dark:text-zinc-200">
              {L("er_to", "Hasta")}
              <input
                type="date"
                className={`${inputCls} mt-1.5`}
                value={end}
                min={start}
                onChange={(e) => setEnd(e.target.value)}
              />
            </label>
            <label className="block text-sm text-zinc-800 dark:text-zinc-200">
              {L("er_project", "Obra")}
              <select className={`${inputCls} mt-1.5`} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">{L("er_no_project", "Sin obra")}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-zinc-800 dark:text-zinc-200">
              {L("er_available_title", "Libre en esas fechas")}
            </p>
            {availLoading ? (
              <p className="flex items-center gap-2 text-sm text-zinc-500">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                {L("hazards_loading", "Cargando…")}
              </p>
            ) : available && available.length > 0 ? (
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto">
                {available.map((a) => {
                  const key = `${a.assetKind}:${a.assetId}`;
                  const on = picked === key;
                  return (
                    <li key={key}>
                      <button
                        type="button"
                        onClick={() => {
                          setPicked(key);
                          setQty(1);
                        }}
                        className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2.5 text-left min-h-[44px] ${
                          on
                            ? "border-amber-600 bg-amber-100 dark:bg-amber-900/30"
                            : "border-zinc-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-amber-400"
                        }`}
                        aria-pressed={on}
                      >
                        {assetIcon(a.assetKind)}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-zinc-900 dark:text-white">{a.name}</span>
                          <span className="block truncate text-xs text-zinc-500 dark:text-zinc-400">
                            {[a.detail, a.unitsFree > 1 ? `${a.unitsFree} ${L("er_units_free", "libres")}` : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        {on ? <Check className="h-4 w-4 text-amber-700" aria-hidden /> : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="rounded-xl border border-zinc-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3 space-y-2">
                <p className="text-sm text-zinc-700 dark:text-zinc-300">
                  {L("er_none_free", "No hay nada libre en esas fechas, así que no se puede reservar. Prueba otras fechas o habla con tu oficina.")}
                </p>
                {suppliers.some((s) => s.phone || s.email) ? (
                  <>
                    <p className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                      {L("er_rent_suppliers", "Proveedores de alquiler de tu empresa:")}
                    </p>
                    <ul className="space-y-1">
                      {suppliers
                        .filter((s) => s.phone || s.email)
                        .slice(0, 8)
                        .map((s) => (
                          <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                            <span className="font-medium text-zinc-800 dark:text-zinc-200">{s.name}</span>
                            {s.phone ? (
                              <a href={`tel:${s.phone.replace(/\s+/g, "")}`} className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 underline min-h-[44px]">
                                <Phone className="h-3.5 w-3.5" aria-hidden />
                                {s.phone}
                              </a>
                            ) : null}
                            {!s.phone && s.email ? (
                              <a href={`mailto:${s.email}`} className="text-amber-700 dark:text-amber-400 underline">
                                {s.email}
                              </a>
                            ) : null}
                          </li>
                        ))}
                    </ul>
                  </>
                ) : null}
              </div>
            )}
          </div>

          {pickedAsset && pickedAsset.unitsFree > 1 ? (
            <label className="block text-sm text-zinc-800 dark:text-zinc-200 max-w-[200px]">
              {L("er_quantity", "Cantidad")}
              <input
                type="number"
                min={1}
                max={pickedAsset.unitsFree}
                className={`${inputCls} mt-1.5`}
                value={qty}
                onChange={(e) => setQty(Math.max(1, Math.min(pickedAsset.unitsFree, Number(e.target.value) || 1)))}
              />
            </label>
          ) : null}

          <label className="block text-sm text-zinc-800 dark:text-zinc-200">
            {L("er_notes", "Para qué lo necesitas (opcional)")}
            <textarea
              className={`${inputCls} mt-1.5 min-h-[72px]`}
              value={notes}
              maxLength={1000}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={!pickedAsset || sending}
              onClick={() => void submit()}
              className={`${btn} bg-amber-600 hover:bg-amber-500 text-white`}
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
              {L("er_send", "Enviar reserva")}
            </button>
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className={`${btn} border border-zinc-300 dark:border-slate-600 text-zinc-700 dark:text-zinc-200`}
            >
              {L("cancel", "Cancelar")}
            </button>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          {L("hazards_loading", "Cargando…")}
        </p>
      ) : loadError ? (
        <p className="text-sm text-red-700 dark:text-red-300">{L("er_err_load", "No se pudieron cargar las reservas. Revisa la conexión.")}</p>
      ) : (
        <>
          {toApprove.length > 0 ? (
            <section className="space-y-2">
              <h4 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                {L("er_to_approve", "Por aprobar")} ({toApprove.length})
              </h4>
              <ul className="space-y-2">
                {toApprove.map((r) =>
                  renderRow(
                      r,
                      true,
                      rejectingId === r.id ? (
                        <div className="space-y-2">
                          <input
                            className={inputCls}
                            placeholder={L("er_reject_reason", "Motivo (opcional)")}
                            value={rejectReason}
                            maxLength={500}
                            onChange={(e) => setRejectReason(e.target.value)}
                          />
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() =>
                                void run(r.id, () => decideEquipmentRequest(r.id, false, rejectReason), L("er_rejected_ok", "Reserva rechazada.")).then(() => {
                                  setRejectingId(null);
                                  setRejectReason("");
                                })
                              }
                              className={`${btn} bg-red-600 hover:bg-red-500 text-white`}
                            >
                              {L("er_reject", "Rechazar")}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRejectingId(null)}
                              className={`${btn} border border-zinc-300 dark:border-slate-600 text-zinc-700 dark:text-zinc-200`}
                            >
                              {L("cancel", "Cancelar")}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => void run(r.id, () => decideEquipmentRequest(r.id, true), L("er_approved_ok", "Reserva aprobada."))}
                            className={`${btn} bg-emerald-600 hover:bg-emerald-500 text-white`}
                          >
                            {busyId === r.id ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                            {L("er_approve", "Aprobar")}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => {
                              setRejectingId(r.id);
                              setRejectReason("");
                            }}
                            className={`${btn} border border-red-300 dark:border-red-700 text-red-700 dark:text-red-300`}
                          >
                            <X className="h-4 w-4" aria-hidden />
                            {L("er_reject", "Rechazar")}
                          </button>
                        </div>
                      )
                    )
                )}
              </ul>
            </section>
          ) : null}

          {canSeeAll ? (
            <section className="space-y-2">
              <h4 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">
                {L("er_in_use", "En uso y próximas")}
              </h4>
              {activeAll.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">{L("er_none_active", "No hay reservas en curso.")}</p>
              ) : (
                <ul className="space-y-2">
                  {activeAll.map((r) =>
                    renderRow(
                      r,
                      true,
                      canManage ? (
                          <div className="flex flex-wrap gap-2">
                            {r.startDate <= today ? (
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => void run(r.id, () => closeEquipmentRequest(r.id, "returned"), L("er_returned_ok", "Marcado como devuelto."))}
                                className={`${btn} border border-zinc-300 dark:border-slate-600 text-zinc-700 dark:text-zinc-200`}
                              >
                                {L("er_mark_returned", "Devuelto")}
                              </button>
                            ) : null}
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => void run(r.id, () => closeEquipmentRequest(r.id, "cancelled"), L("er_cancelled_ok", "Reserva cancelada."))}
                              className={`${btn} border border-zinc-300 dark:border-slate-600 text-zinc-700 dark:text-zinc-200`}
                            >
                              {L("er_cancel_booking", "Cancelar reserva")}
                            </button>
                          </div>
                        ) : undefined
                    )
                  )}
                </ul>
              )}
            </section>
          ) : null}

          {canRequest ? (
            <section className="space-y-2">
              <h4 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">{L("er_mine", "Mis reservas")}</h4>
              {mine.length === 0 ? (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">{L("er_none_mine", "Todavía no has reservado nada.")}</p>
              ) : (
                <ul className="space-y-2">
                  {mine.map((r) =>
                    renderRow(
                      r,
                      false,
                      (r.status === "pending" || (r.status === "approved" && r.endDate >= today)) ? (
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => void run(r.id, () => closeEquipmentRequest(r.id, "cancelled"), L("er_cancelled_ok", "Reserva cancelada."))}
                              className={`${btn} border border-zinc-300 dark:border-slate-600 text-zinc-700 dark:text-zinc-200`}
                            >
                              {L("er_cancel_booking", "Cancelar reserva")}
                            </button>
                          </div>
                        ) : undefined
                    )
                  )}
                </ul>
              )}
            </section>
          ) : null}

          {history.length > 0 ? (
            <section className="space-y-2">
              <button
                type="button"
                onClick={() => setHistoryOpen((o) => !o)}
                className="flex w-full items-center justify-between min-h-[44px] text-sm font-semibold text-zinc-800 dark:text-zinc-200"
                aria-expanded={historyOpen}
              >
                {L("er_history", "Historial")} ({history.length})
                <ChevronDown className={`h-4 w-4 transition-transform ${historyOpen ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {historyOpen ? (
                <ul className="space-y-2">
                  {history.map((r) => renderRow(r, true))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
