import { expect, test } from "@playwright/test";

import { signedInPage } from "./helpers";

// Clinic overview (plan 4.18 and 15.3) against the made-up data: Oral Care
// Alfa gets 3 new bookings a day and Beta 1, Gamma 2 failed ones, and the
// answers at Alfa and Beta. The admin has every view; the viewer has
// Availability and NPS but not Booking statistics.

test("Clinic overview shows a box per source, what stands out and every clinic", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  await page.goto("/se/overview");
  await expect(page.getByRole("heading", { name: "Clinic overview", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Clinic overview · Oral Care Digital");
  await expect(page.getByRole("link", { name: "Clinic overview", exact: true }).first()).toBeVisible();
  // The last 30 days: 30 x 4 new bookings at Alfa and Beta.
  await expect(page.getByText(/^120\s*new bookings$/)).toBeVisible();
  for (const name of ["Open in Availability", "Open in Booking statistics", "Open in NPS"]) {
    await expect(page.getByRole("link", { name })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  // Gamma's 60 failed bookings stand out.
  const table = page.locator("table").first();
  await expect(table.getByRole("row", { name: /Oral Care Gamma/ })).toContainText("60");
  await expect(table.getByRole("row", { name: /Oral Care Alfa/ })).toContainText("90");

  await page.getByRole("link", { name: "Regions", exact: true }).click();
  await expect(page).toHaveURL(/rows=regions/);
  await expect(page.getByRole("row", { name: /Norr/ })).toContainText("120");
  await page.getByRole("link", { name: "Norr", exact: true }).click();
  await expect(page).toHaveURL(/c=/);
  await expect(
    page
      .locator("table")
      .first()
      .getByRole("row", { name: /Oral Care Gamma/ }),
  ).toHaveCount(0);
});

test("a clinic's page has its signals, each source, its treatments, weeks and comparison", async ({
  browser,
}) => {
  const page = await signedInPage(browser, "admin");
  await page.goto("/se/overview");
  await page.locator("table").first().getByRole("link", { name: "Oral Care Alfa" }).click();
  await expect(page.getByRole("heading", { name: "Oral Care Alfa", level: 1 })).toBeVisible();
  for (const name of ["By treatment", "Week by week", "Compared with the region and the market"]) {
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }
  await expect(page.getByRole("row", { name: /^Basundersökning/ })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in NPS" })).toHaveAttribute(
    "href",
    /\/se\/nps\/clinics\/1/,
  );
  // The admin has Comments, so the clinic's comments are there with the number hidden.
  await expect(page.getByText("number hidden").first()).toBeVisible();
  await page.getByRole("link", { name: "Clinic overview" }).first().click();
  await expect(page).toHaveURL(/\/se\/overview/);
});

test("without Booking statistics, its parts are not there", async ({ browser }) => {
  const page = await signedInPage(browser, "viewer");
  await page.goto("/se/overview");
  await expect(page.getByRole("heading", { name: "Clinic overview", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in NPS" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in Booking statistics" })).toHaveCount(0);
  await expect(page.getByText("Google Analytics", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: /^Failed/ })).toHaveCount(0);
});

test("every column heading in Clinic overview has its explanation", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  for (const path of ["/se/overview", "/se/overview?rows=regions", "/se/overview/1"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    const headings = page.locator("thead tr:last-child th").filter({ hasText: /\S/ });
    expect(await headings.count(), path).toBeGreaterThan(0);
    for (const heading of await headings.all()) {
      await expect(heading.getByRole("tooltip", { includeHidden: true }), path).toHaveCount(1);
    }
  }
});

test("Clinic overview's Excel file is made just now", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  const response = await page.request.get("/se/overview/export?p=7");
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toContain("spreadsheetml");
  expect(response.headers()["content-disposition"]).toMatch(/Oral Care clinic overview SE \d{4}-\d{2}-\d{2}/);
});
