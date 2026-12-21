import { expect, test } from "@playwright/test";

import { signedInPage } from "./helpers";

// Booking statistics and NPS (plan 4.15-4.17 and 15.3) against the made-up
// booking log in tests/support/booking-log-seed.ts: every day Oral Care Alfa
// gets 3 new bookings, 1 reschedule and 1 cancellation, Beta 1 new booking and
// Gamma 2 failed ones. Each day's 8 answers are 10, 10, 9, 8, 3, 10, 10 and 9.

test("Online bookings shows the period's cards, summary, treatments and Google Analytics", async ({
  browser,
}) => {
  const page = await signedInPage(browser, "admin");
  await page.goto("/se/booking-statistics");
  await expect(page.getByRole("heading", { name: "Online bookings", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Online bookings · Oral Care Digital");
  // The last 30 days: 30 x 4 new bookings, 30 reschedules, 30 cancellations and 30 x 2 failures.
  await expect(page.getByText(/^120\s*bookings$/)).toBeVisible();
  await expect(page.getByText(/^60\s*attempts$/)).toBeVisible();
  // The summary's figures are bold, as in Month ahead.
  await expect(page.locator("strong", { hasText: /^120 new bookings$/ })).toBeVisible();
  await expect(page.getByText("In development:")).toBeVisible();
  // The treatments are oralcare.se's, with their names there, also one without bookings.
  await expect(page.getByText("Undersökning", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Tandblekning", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Muntra booking types" }).click();
  await expect(page.getByText("Counted as Undersökning").first()).toBeVisible();
  await expect(page.getByText("Fetched manually on 12 Dec, for 14 Sep to 11 Dec.")).toBeVisible();
  await expect(page.getByText(/^20%\s*of new bookings$/)).toBeVisible();
  for (const name of ["Online bookings", "Clinics", "Failed bookings", "NPS"]) {
    await expect(page.getByRole("link", { name, exact: true }).first()).toBeVisible();
  }
});

test("the period picker and the clinics table follow the address", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  await page.goto("/se/booking-statistics/clinics?p=7");
  await expect(page.getByText("Last 7 days").first()).toBeVisible();
  const alfa = page.getByRole("row", { name: /Oral Care Alfa/ });
  await expect(alfa).toContainText("21");
  await expect(page.getByRole("row", { name: /Oral Care Gamma/ })).toContainText("Not online");
  await alfa.click();
  await expect(page.getByRole("heading", { name: "Oral Care Alfa", level: 1 })).toBeVisible();
  await expect(page.getByText("Failed reschedules")).toBeVisible();
});

test("Failed bookings lists every attempt with Muntra's reason and no treatment", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  await page.goto("/se/booking-statistics/failed");
  await expect(page.getByRole("heading", { name: "Failed bookings", level: 1 })).toBeVisible();
  await expect(page.getByText("No cancellation has failed in this period.")).toBeVisible();
  await expect(page.getByRole("cell", { name: "Muntra said no (422)" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Not logged" }).first()).toBeVisible();
  await page.getByRole("button", { name: "Reschedules", exact: true }).click();
  await expect(page.getByRole("cell", { name: "Reschedule", exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("button", { name: "Show 11 more" }).click();
  await expect(page.getByRole("cell", { name: "Muntra said no (422)" })).toHaveCount(61);
});

test("every column heading in Booking statistics and NPS has its explanation", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  for (const path of [
    "/se/booking-statistics/clinics",
    "/se/booking-statistics/clinics/1",
    "/se/booking-statistics/failed",
    "/se/nps/clinics",
    "/se/nps/clinics/1",
  ]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    const headings = page.locator("th").filter({ hasText: /\S/ });
    expect(await headings.count(), path).toBeGreaterThan(0);
    for (const heading of await headings.all()) {
      await expect(heading.getByRole("tooltip", { includeHidden: true }), path).toHaveCount(1);
    }
  }
  // The made-up log has 40 days, so the last 7 days have a week before them and the last 30 don't.
  await page.goto("/se/booking-statistics/clinics/1?p=7");
  await page.getByRole("columnheader", { name: /Period before/ }).hover();
  await expect(
    page.getByRole("tooltip", { name: /as many days as the chosen period, just before it\.$/ }),
  ).toBeVisible();
  await page.goto("/se/booking-statistics/clinics/1");
  await page.getByRole("columnheader", { name: /Period before/ }).hover();
  await expect(
    page.getByRole("tooltip", { name: /so there is nothing before to compare with\.$/ }),
  ).toBeVisible();
});

test("a clinic that doesn't exist in the market is 404, before the grey shapes", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  for (const path of ["/se/booking-statistics/clinics/999999", "/se/nps/clinics/999999"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    await expect(page.getByText("Page not found")).toBeVisible();
  }
});

test("NPS shows the average score first and explains NPS", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  await page.goto("/se/nps");
  await expect(page.getByRole("heading", { name: "NPS", level: 1 })).toBeVisible();
  // (10 + 10 + 9 + 8 + 3 + 10 + 10 + 9) / 8 = 8.6. 6 of 8 gave 9 or 10 and 1 of 8 gave 0 to 6: 75 - 12.5 = NPS 63.
  await expect(page.getByText("8.6", { exact: true })).toBeVisible();
  await expect(page.getByText("out of 10")).toBeVisible();
  await expect(page.getByText(/It goes from -100 to 100/)).toBeVisible();
  await expect(page.getByText("63", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: /Oral Care Beta Norr 100 avg 9\.7/ }).first()).toBeVisible();
  await page.goto("/se/nps/clinics");
  await expect(page.getByRole("row", { name: /Oral Care Alfa/ })).toContainText("8.0");
});

test("Download Excel gives an Excel file made just now", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  for (const path of ["/se/booking-statistics/export?p=7", "/se/nps/export"]) {
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()["content-type"]).toContain("spreadsheetml");
    expect(response.headers()["content-disposition"]).toMatch(
      /attachment; filename="Oral Care .+ SE \d{4}-\d{2}-\d{2} \d{2}\.\d{2}\.xlsx"/,
    );
    const body = await response.body();
    expect(body.subarray(0, 2).toString()).toBe("PK");
  }
});

// The made-up answers in the last 30 days: 29 days of visits, each with four
// comments (two at Alfa beyond a 10 and an 8, one from a 3 who also replies to
// the follow-up, and one at Beta). The 3 writes a phone number and the reply
// an e-mail address.
test("Comments shows what patients wrote, with numbers and addresses hidden", async ({ browser }) => {
  const page = await signedInPage(browser, "admin");
  await page.goto("/se/nps/comments");
  await expect(page.getByRole("heading", { name: "Comments", level: 1 })).toBeVisible();
  await expect(page).toHaveTitle("Comments · Oral Care Digital");
  await expect(page.getByText(/^116\s*comments$/)).toBeVisible();
  await expect(page.getByText("29 of the 29 who scored 0 to 6 wrote something.")).toBeVisible();
  await expect(page.getByText("29 of the 29 who got a follow-up SMS wrote back.")).toBeVisible();
  await expect(page.getByText("116 comments, newest first.")).toBeVisible();
  await expect(page.getByText("number hidden").first()).toBeVisible();
  await expect(page.getByText("e-mail hidden").first()).toBeVisible();
  await expect(page.getByText(/^Reply to the follow-up, /).first()).toBeVisible();
  expect(await page.content()).not.toMatch(/070-123|123 45 67|patient@example\.com/);

  await page.getByRole("button", { name: "With a follow-up reply" }).click();
  await expect(page.getByText("29 comments, newest first.")).toBeVisible();
  await page.getByRole("button", { name: "Answers and replies" }).click();
  await page.getByRole("button", { name: "9 to 10" }).click();
  await expect(page.getByText("58 comments, newest first.")).toBeVisible();
  await page.getByRole("button", { name: "All", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search the comments" }).fill("PARKERING");
  await expect(page.getByText("29 comments, newest first.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search the comments" }).fill("");
  await expect(page.locator("main li")).toHaveCount(50);
  await page.getByRole("button", { name: "Show 50 more" }).click();
  await expect(page.locator("main li")).toHaveCount(100);
});

test("only those with Comments see them, in the menu, on NPS and on a clinic's page", async ({ browser }) => {
  const admin = await signedInPage(browser, "admin");
  await admin.goto("/se/nps");
  await expect(admin.getByRole("link", { name: "Comments", exact: true })).toBeVisible();
  await expect(admin.getByRole("heading", { name: "What patients write" })).toBeVisible();
  await expect(admin.getByText("Fick vänta 40 minuter. Ring mig på").first()).toBeVisible();
  await admin.getByRole("link", { name: /See all 116 comments/ }).click();
  await expect(admin).toHaveURL(/\/se\/nps\/comments/);
  await admin.goto("/se/nps/clinics/1");
  await expect(admin.getByRole("heading", { name: "Comments" })).toBeVisible();
  await expect(admin.getByText("87 comments, newest first.")).toBeVisible();

  const viewer = await signedInPage(browser, "viewer");
  await viewer.goto("/se/nps");
  await expect(viewer.getByRole("heading", { name: "NPS", level: 1 })).toBeVisible();
  await expect(viewer.getByRole("link", { name: "Comments", exact: true })).toHaveCount(0);
  await expect(viewer.getByText("What patients write")).toHaveCount(0);
  await viewer.goto("/se/nps/clinics/1");
  await expect(viewer.getByRole("heading", { name: "Oral Care Alfa", level: 1 })).toBeVisible();
  await expect(viewer.getByText("number hidden")).toHaveCount(0);
  await viewer.goto("/se/nps/comments");
  await expect(viewer).toHaveURL(/\/se\/overview$/);
});
