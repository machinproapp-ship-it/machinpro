import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { timesheetKey, timesheetUserId } from "@/lib/timesheetReviews";

const U = "11111111-1111-4111-8111-111111111111";
const E = "22222222-2222-4222-8222-222222222222";

describe("hojas de horas: de quién es cada una", () => {
  it("guarda siempre con el id del perfil, venga el fichaje como venga", () => {
    expect(timesheetUserId(U, { [U]: E })).toBe(U);
    expect(timesheetUserId(E, { [U]: E })).toBe(U);
    expect(timesheetUserId("w2", { [U]: "w2" })).toBe(U);
  });
  it("acepta el perfil sin empleado enlazado y descarta ids sin cuenta", () => {
    expect(timesheetUserId(U, {})).toBe(U);
    expect(timesheetUserId("e-local", {})).toBeNull();
    expect(timesheetUserId("", {})).toBeNull();
  });
  it("clave por persona y fecha", () => {
    expect(timesheetKey(U, "2026-12-21")).toBe(`${U}|2026-12-21`);
  });
});
