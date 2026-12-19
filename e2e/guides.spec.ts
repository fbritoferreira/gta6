import { expect, test, type Page } from "@playwright/test";
import { guideCode, mapReady, openPanel, watchErrors } from "./helpers";

// Following a guide: the Guides tab, the numbered steps on the map and the Next step button.

const base = { v: 1, author: "Ada", lang: "en" };
const FLAMINGO = "hidden-package-019";
const FLAMINGO_2 = "hidden-package-020";
const popup = (page: Page) => page.locator(".maplibregl-popup:not(.tip) .maplibregl-popup-content");
const steps = (page: Page) => page.locator("#categories .guide-step");

async function open(page: Page, guide: unknown) {
  await page.goto("./");
  const code = await guideCode(page, guide);
  await page.goto(`./#guide=${code}`);
  await mapReady(page);
  await openPanel(page);
}

test("opens a guide link: tab shows steps, Next step focuses step 1, ticking marks it found", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, {
    ...base,
    title: "Flamingo run",
    intro: "Two birds.",
    steps: [{ id: FLAMINGO }, { id: FLAMINGO_2 }],
  });

  await expect(page.getByRole("tab", { name: "Guides" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".guide-title")).toHaveText("Flamingo run");
  await expect(page.locator("#categories")).toContainText("by Ada");
  await expect(page.locator("#categories")).toContainText("Two birds.");
  await expect(page.locator("#categories")).toContainText("2 steps · 0 done");
  await expect(steps(page)).toHaveCount(2);

  await page.locator(".guide-next").click();
  await expect(popup(page).locator("h3")).toContainText("Cocaine Flamingo");
  await expect(popup(page).getByRole("button", { name: "Next step" })).toBeVisible();

  await openPanel(page); // a phone closes the panel when a location is shown
  await steps(page).first().getByRole("button", { name: "Tick" }).click();
  await expect(page.locator("#categories")).toContainText("2 steps · 1 done");
  await expect(steps(page).first()).toHaveAttribute("data-status", "done");
  await expect(steps(page).nth(1)).toHaveAttribute("data-status", "current");
  expect(await page.evaluate(() => localStorage.getItem("found"))).toContain(FLAMINGO);
  expect(errors).toEqual([]);
});

test("a removed id shows as removed and Next step skips it", async ({ page }) => {
  await open(page, { ...base, title: "Gone", steps: [{ id: "no-such-location-1" }, { id: FLAMINGO }] });
  await expect(steps(page).first()).toHaveAttribute("data-status", "removed");
  await expect(steps(page).first()).toContainText("This location was removed from the map");
  await page.locator(".guide-next").click();
  await expect(popup(page).locator("h3")).toContainText("Cocaine Flamingo");
});

test("a broken #guide= shows the notice and no console errors", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("./#guide=not-a-guide");
  await mapReady(page);
  await openPanel(page);
  await page.getByRole("tab", { name: "Guides" }).click();
  await expect(page.locator("#categories .guide-error")).toBeVisible();
  expect(errors).toEqual([]);
});

test("reload keeps the guide", async ({ page }) => {
  await open(page, { ...base, title: "Sticky", steps: [{ id: FLAMINGO }] });
  await expect(page.locator(".guide-title")).toHaveText("Sticky");
  await page.mouse.wheel(0, -200); // moving the map makes the address bar sync
  await expect.poll(() => page.evaluate(() => location.search)).toContain("view=");
  expect(await page.evaluate(() => location.hash)).toMatch(/^#guide=/);
  await page.reload();
  await mapReady(page);
  await openPanel(page);
  await expect(page.locator(".guide-title")).toHaveText("Sticky");
});

test("HTML in the title and a note renders as text", async ({ page }) => {
  const html = "<img src=x onerror=window.__x=1>";
  await open(page, { ...base, title: html, steps: [{ note: html, x: 500, y: 450 }] });
  await expect(page.locator(".guide-title")).toHaveText(html);
  await expect(steps(page).first()).toContainText(html);
  expect(await page.evaluate(() => (window as unknown as { __x?: number }).__x)).toBeUndefined();
});
