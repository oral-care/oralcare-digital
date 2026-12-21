import { describe, expect, it } from "vitest";

import { alertLine, FAILED_SHOWN } from "./lines";
import type { StoredAlert } from "./types";

// The failed bookings alert (plan 8.1): the attempts with kind and time, the
// day for an attempt made another day, the rest counted, and Muntra's code.

const createdAt = new Date("2026-12-15T09:04:00Z");
const failed = (attempts: Record<string, unknown>[], count = attempts.length): StoredAlert => ({
  id: 1,
  type: "bookings_failed",
  payload: { clinic: "Example Clinic Väst", count, attempts, last: attempts.at(-1)?.at },
  createdAt,
  point: null,
});
const attempt = (at: string, kind: string, code: string | null = "muntra_422") => ({ at, kind, code });

describe("the failed bookings alert", () => {
  it("names each attempt with its kind and time, in the market's time zone", () => {
    const line = alertLine(
      failed([
        attempt("2026-12-15T08:12:00.000000Z", "create"),
        attempt("2026-12-15T09:05:00.000000Z", "reschedule"),
      ]),
    );
    expect(line).toEqual({
      headline: "2 bookings failed at Example Clinic Väst",
      fact: "New booking at 09:12 and reschedule at 10:05. Muntra said no (422).",
    });
  });

  it("gives the day of an attempt made before the day of the alert", () => {
    const line = alertLine(
      failed([
        attempt("2026-12-14T21:40:00.000000Z", "cancel"),
        attempt("2026-12-15T05:30:00.000000Z", "create"),
      ]),
    );
    expect(line.fact).toBe(
      "Cancellation on Mon 14 Dec at 22:40 and new booking at 06:30. Muntra said no (422).",
    );
  });

  it("names the first attempts and counts the rest", () => {
    const attempts = Array.from({ length: 7 }, (_, i) =>
      attempt(`2026-12-15T0${i + 1}:00:00.000000Z`, "create"),
    );
    const line = alertLine(failed(attempts, 9));
    expect(line.headline).toBe("9 bookings failed at Example Clinic Väst");
    expect(line.fact).toBe(
      "New booking at 02:00, new booking at 03:00, new booking at 04:00, new booking at 05:00, new booking at 06:00 and 4 more. Muntra said no (422).",
    );
    expect(FAILED_SHOWN).toBe(5);
  });

  it("uses the singular for one attempt", () => {
    expect(alertLine(failed([attempt("2026-12-15T08:00:00.000000Z", "create")])).headline).toBe(
      "1 booking failed at Example Clinic Väst",
    );
  });

  it("lists other codes, and says when none was logged", () => {
    const mixed = alertLine(
      failed([
        attempt("2026-12-15T08:00:00.000000Z", "create", "muntra_500"),
        attempt("2026-12-15T08:10:00.000000Z", "create"),
        attempt("2026-12-15T08:20:00.000000Z", "create", null),
      ]),
    );
    expect(mixed.fact).toMatch(/\. Muntra's codes: muntra_422, muntra_500\.$/);
    const none = alertLine(failed([attempt("2026-12-15T08:00:00.000000Z", "create", null)]));
    expect(none.fact).toBe("New booking at 09:00. No code was logged.");
  });
});

describe("the measurement alerts with an error code", () => {
  const alert = (type: StoredAlert["type"], payload: Record<string, unknown>): StoredAlert => ({
    id: 2,
    type,
    payload,
    createdAt,
    point: new Date("2026-12-16T15:00:00Z"),
  });

  it("names the code a failed measurement stopped on", () => {
    const line = alertLine(
      alert("measurement_failed", {
        retryAt: "2026-12-16T16:10:00Z",
        error: "db:23P01:clinic_external_id_value_no_overlap",
      }),
    );
    expect(line).toEqual({
      headline: "The 16:00 measurement failed",
      fact: "The retry at 17:10 also failed. Error: db:23P01:clinic_external_id_value_no_overlap.",
    });
  });

  it("says a measurement was saved without the registry changes, and how many clinics it couldn't measure", () => {
    const code = "registry_save:db:23P01:clinic_external_id_value_no_overlap";
    expect(alertLine(alert("registry_not_saved", { clinics: 1, error: code }))).toEqual({
      headline: "The 16:00 measurement was saved without the changes on oralcare.se",
      fact: `1 clinic could not be measured, and the next measurement tries to save the changes again. Error: ${code}.`,
    });
    expect(alertLine(alert("registry_not_saved", { clinics: 0, error: code })).fact).toMatch(
      /^Every clinic already in the app was measured, and/,
    );
  });

  it("names the day of a measurement from another day than the e-mail's", () => {
    const failedAt = alert("measurement_failed", { retryAt: "2026-12-16T16:10:00Z", error: "error" });
    expect(alertLine(failedAt, "Europe/Stockholm", "2026-12-16").headline).toBe(
      "The 16:00 measurement failed",
    );
    expect(alertLine(failedAt, "Europe/Stockholm", "2026-12-17").headline).toBe(
      "The 16:00 measurement on Wed 16 Dec failed",
    );
    expect(
      alertLine(alert("stopped_early", { reason: "budget" }), "Europe/Stockholm", "2026-12-21").headline,
    ).toBe("The 16:00 measurement on Wed 16 Dec stopped early");
  });
});
