import { describe, expect, it } from "vitest";
import { mergeClockEntries } from "@/lib/mergeClockEntries";

const e = (id: string, employeeId: string, date: string) => ({ id, employeeId, date });

describe("fichajes", () => {
  it("cuenta los dos turnos del mismo día y deja primero el más reciente", () => {
    const db = [e("tarde", "u1", "2026-12-21"), e("mañana", "u1", "2026-12-21")];
    expect(mergeClockEntries(db, []).map((x) => x.id)).toEqual(["tarde", "mañana"]);
  });
  it("no duplica el fichaje local que ya está en el servidor", () => {
    const out = mergeClockEntries([e("db", "u1", "2026-12-21")], [e("loc", "u1", "2026-12-21"), e("loc2", "u2", "2026-12-21")]);
    expect(out.map((x) => x.id)).toEqual(["loc2", "db"]);
  });
});
