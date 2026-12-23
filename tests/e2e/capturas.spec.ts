import { expect, test } from "@playwright/test";
import { STATE, creds, navItem, openMenu } from "./helpers";

/**
 * Capturas de la empresa de demostración (solo a mano: workflow «Capturas demo», CAPTURAS=1).
 * Sirven para comprobar que las pantallas que se enseñan en demos y vídeos se ven bien.
 */
test.describe("capturas demo", () => {
  test.skip(process.env.CAPTURAS !== "1", "Solo con CAPTURAS=1");
  test.skip(!creds.admin.email || !creds.admin.password, "Faltan credenciales de admin");
  test.use({ storageState: STATE.admin });

  test("pantallas de la demo", async ({ page }, info) => {
    test.setTimeout(180_000);
    const dir = `test-results/capturas/${info.project.name}`;
    const shot = async (name: string) => {
      await page.waitForTimeout(2500);
      await page.screenshot({ path: `${dir}/${name}.png`, fullPage: name.includes("galeria") });
    };
    await page.goto("/");
    await expect(page.locator('a[href="/logout"]').first()).toBeVisible({ timeout: 30_000 });
    const cookies = page.getByRole("button", { name: /Solo necesarias|Only necessary/i }).first();
    if (await cookies.isVisible().catch(() => false)) await cookies.click();
    await shot("01-central");

    await openMenu(page);
    await navItem(page, "operations-nav-item").first().click();
    await shot("02-obras");
    const mapToggle = page.getByRole("button", { name: /^Mapa$|^Map$|Ver mapa|Vista de mapa/i }).first();
    if (await mapToggle.count()) {
      await mapToggle.click();
      await shot("03-mapa-obras");
      const listToggle = page.getByRole("button", { name: /^Lista$|^List$|Ver lista|Cuadrícula|Grid/i }).first();
      if (await listToggle.count()) await listToggle.click();
    }
    await page.getByText("Edificio de oficinas — Centro Ottawa").first().click();
    await shot("04-obra");
    for (const [name, rx] of [
      ["05-obra-mapa", /^Mapa$|^Map$/i],
      ["06-obra-galeria", /Galería|Gallery/i],
      ["07-obra-planos", /Planos|Blueprints/i],
      ["08-obra-inventario", /Inventario|Inventory/i],
    ] as const) {
      const tab = page.getByRole("button", { name: rx }).first();
      if (await tab.count()) {
        await tab.click();
        await shot(name);
      }
    }

    await openMenu(page);
    await navItem(page, "security-nav-item").first().click();
    await shot("08b-seguridad");

    await openMenu(page);
    await navItem(page, "logistics-nav-item").first().click();
    await shot("09-logistica");
    const res = page.locator("button, [role=tab]").filter({ hasText: /^\s*(Reservas|Bookings)/ }).first();
    if (await res.count()) {
      await res.click();
      await shot("10-reservas");
    }

    const prov = page.locator("button, [role=tab]").filter({ hasText: /^\s*(Proveedores|Suppliers)/ }).first();
    if (await prov.count()) {
      await prov.click();
      await shot("10b-proveedores");
    }

    await openMenu(page);
    await navItem(page, "schedule-nav-item").first().click();
    await shot("11-horario");
    const horas = page.locator("button, [role=tab]").filter({ hasText: /^\s*(Hojas de horas|Timesheets)/ }).first();
    if (await horas.count()) {
      await horas.click();
      const reg = page.getByRole("button", { name: /Registro de jornada|Working time record/i }).first();
      if (await reg.count()) await reg.click();
      await shot("12-registro-jornada");

      // Aprobar una hoja y comprobar que sigue aprobada tras recargar (se guarda en la base de datos).
      const cards = page.locator('div[role="button"]').filter({ hasText: /Horas regulares|Regular hours/i });
      if (await cards.count()) {
        const title = (await cards.first().locator("p").first().innerText()).trim();
        await cards.first().click();
        await shot("13-hoja-abierta");
        const approve = page.getByRole("button", { name: /^(Aprobar horas|Approve hours)$/i });
        if (await approve.isEnabled()) await approve.click();
        await page.reload();
        await openMenu(page);
        await navItem(page, "schedule-nav-item").first().click();
        await page.locator("button, [role=tab]").filter({ hasText: /^\s*(Hojas de horas|Timesheets)/ }).first().click();
        await expect(cards.filter({ hasText: title }).first()).toContainText(/Aprobad|Approved/i, { timeout: 20_000 });
        await shot("14-hoja-aprobada");
      }
    }
  });
});
