import { randomBytes } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import { runtimeStore } from "./shared-store";

// Off Vercel, getCache() keeps the values in this process, so the packing and
// unpacking can be tested here (plan 6.7 and 15.1).

describe("runtimeStore", () => {
  it("gives back what it stored, with its time", async () => {
    const store = runtimeStore(`test-${Math.random()}`);
    const value = { days: [{ day: "2026-12-13", clinic: "9000", visits: 20 }], speed: { median: 10 } };
    await store.set("nps:se:v1", { at: 1234, value });
    expect(await store.get("nps:se:v1")).toEqual({ at: 1234, value });
    expect(await store.get("bookings:se:v1")).toBeNull();
  });

  it("skips a value too big for the Runtime Cache and logs only a code", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const store = runtimeStore(`test-${Math.random()}`);
    // Random bytes don't compress, so this stays over 2 MB.
    await store.set("nps:se:v1", { at: 1, value: randomBytes(2_000_000).toString("hex") });
    expect(await store.get("nps:se:v1")).toBeNull();
    expect(error).toHaveBeenCalledWith("booking_log.shared_too_large");
    error.mockRestore();
  });
});
