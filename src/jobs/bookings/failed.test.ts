import { describe, expect, it } from "vitest";

import { failedBookingAlerts, type FailedAttempt } from "./failed";

// New failed bookings as alerts (plan 8.1): one per clinic the app knows, the
// attempts oldest first, and the latest attempt's time in the key and the
// payload, so the next read starts after it.

const clinics = new Map([
  ["9000", "Oral Care Alfa"],
  ["9002", "Oral Care Gamma"],
]);
const attempt = (at: string, clinic: string, kind: FailedAttempt["kind"] = "create"): FailedAttempt => ({
  at,
  clinic,
  kind,
  code: "muntra_422",
});

describe("failedBookingAlerts", () => {
  it("makes one alert per known clinic, oldest attempt first", () => {
    const alerts = failedBookingAlerts(
      [
        attempt("2026-12-15T09:05:00.000002Z", "9000", "reschedule"),
        attempt("2026-12-15T08:12:00.000001Z", "9000"),
        attempt("2026-12-15T08:30:00.000000Z", "9002"),
        attempt("2026-12-15T08:40:00.000000Z", "9999"),
      ],
      clinics,
    );
    expect(alerts).toEqual([
      {
        type: "bookings_failed",
        subject: "9000:2026-12-15T09:05:00.000002Z",
        payload: {
          clinic: "Oral Care Alfa",
          count: 2,
          attempts: [
            { at: "2026-12-15T08:12:00.000001Z", kind: "create", code: "muntra_422" },
            { at: "2026-12-15T09:05:00.000002Z", kind: "reschedule", code: "muntra_422" },
          ],
          last: "2026-12-15T09:05:00.000002Z",
        },
      },
      {
        type: "bookings_failed",
        subject: "9002:2026-12-15T08:30:00.000000Z",
        payload: {
          clinic: "Oral Care Gamma",
          count: 1,
          attempts: [{ at: "2026-12-15T08:30:00.000000Z", kind: "create", code: "muntra_422" }],
          last: "2026-12-15T08:30:00.000000Z",
        },
      },
    ]);
  });

  it("keeps 20 attempts and counts every one", () => {
    const attempts = Array.from({ length: 25 }, (_, i) =>
      attempt(`2026-12-15T08:${String(i).padStart(2, "0")}:00.000000Z`, "9000"),
    );
    const [alert] = failedBookingAlerts(attempts, clinics);
    expect(alert!.payload.count).toBe(25);
    expect(alert!.payload.attempts).toHaveLength(20);
    expect(alert!.payload.last).toBe("2026-12-15T08:24:00.000000Z");
  });

  it("makes nothing from clinics the app doesn't know", () => {
    expect(failedBookingAlerts([attempt("2026-12-15T08:00:00.000000Z", "9999")], clinics)).toEqual([]);
  });
});
