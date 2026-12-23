/**
 * Fichajes que ve la app: todos los del servidor (puede haber varios por persona y día) y, del navegador,
 * solo los de días que el servidor aún no tiene. Orden: el más reciente primero.
 */
export function mergeClockEntries<T extends { employeeId: string; date: string }>(db: T[], local: T[]): T[] {
  const inDb = new Set(db.map((e) => `${e.employeeId}|${e.date}`));
  const localOnly = new Map<string, T>();
  for (const e of local) {
    const k = `${e.employeeId}|${e.date}`;
    if (!inDb.has(k)) localOnly.set(k, e);
  }
  return [...localOnly.values(), ...db];
}
