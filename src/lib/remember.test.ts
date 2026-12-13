import { describe, expect, it, vi } from "vitest";

import { memory, type SharedStore, type Stored } from "./remember";

const FRESH = 5 * 60_000;
const STALE = 60 * 60_000;
const SHARED_STALE = 24 * 60 * 60_000;

/** A shared store in a map, like the one every server instance reaches. */
function store(): SharedStore & { map: Map<string, Stored> } {
  const map = new Map<string, Stored>();
  return {
    map,
    get: async (key) => map.get(key) ?? null,
    set: async (key, stored) => void map.set(key, stored),
  };
}

describe("memory", () => {
  it("keeps a value fresh for the given time", async () => {
    let time = 0;
    const remember = memory({ freshMs: FRESH, staleMs: STALE, now: () => time });
    const read = vi.fn(async () => time);

    expect(await remember("se", read)).toBe(0);
    time = 4 * 60_000;
    expect(await remember("se", read)).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("gives an older value at once and reads it again in the background", async () => {
    let time = 0;
    const deferred: Promise<unknown>[] = [];
    const remember = memory({
      freshMs: FRESH,
      staleMs: STALE,
      defer: (w) => deferred.push(w),
      now: () => time,
    });
    await remember("se", async () => "old");

    time = 10 * 60_000;
    let finish: (value: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    expect(await remember("se", read)).toBe("old");
    // A second request before the background read is done starts no new one.
    expect(await remember("se", read)).toBe("old");
    expect(read).toHaveBeenCalledTimes(1);

    finish("new");
    await Promise.all(deferred);
    expect(await remember("se", read)).toBe("new");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("waits for a new read when the value is older than the stale time and nothing is shared", async () => {
    let time = 0;
    const remember = memory({ freshMs: FRESH, staleMs: STALE, now: () => time });
    const read = vi.fn(async () => time);

    await remember("se", read);
    time = STALE;
    expect(await remember("se", read)).toBe(STALE);
  });

  it("keeps the old value when the background read fails, and tries again later", async () => {
    let time = 0;
    const deferred: Promise<unknown>[] = [];
    const remember = memory({
      freshMs: FRESH,
      staleMs: STALE,
      defer: (w) => deferred.push(w),
      now: () => time,
    });

    await remember("se", async () => "old");
    time = 10 * 60_000;
    expect(await remember("se", () => Promise.reject(new Error("down")))).toBe("old");
    await Promise.all(deferred);
    expect(await remember("se", async () => "new")).toBe("old");
    await Promise.all(deferred);
    expect(await remember("se", async () => "newer")).toBe("new");
  });

  it("keeps each key apart", async () => {
    const remember = memory({ freshMs: FRESH, staleMs: STALE, now: () => 0 });
    expect(await remember("bookings:se", async () => "bookings")).toBe("bookings");
    expect(await remember("nps:se", async () => "nps")).toBe("nps");
    expect(await remember("bookings:se", async () => "again")).toBe("bookings");
  });

  it("shares one read between requests that come at the same time", async () => {
    const remember = memory({ freshMs: FRESH, staleMs: STALE, now: () => 0 });
    let finish: (value: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));

    const first = remember("se", read);
    const second = remember("se", read);
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    finish("figures");

    expect(await Promise.all([first, second])).toEqual(["figures", "figures"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("forgets a read that fails, so the next request tries again", async () => {
    const remember = memory({ freshMs: FRESH, staleMs: STALE, now: () => 0 });
    await expect(remember("se", () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await remember("se", async () => "figures")).toBe("figures");
  });
});

describe("memory with a shared store", () => {
  const options = (shared: SharedStore, deferred: Promise<unknown>[], now: () => number) => ({
    freshMs: FRESH,
    staleMs: STALE,
    shared,
    sharedStaleMs: SHARED_STALE,
    defer: (w: Promise<unknown>) => deferred.push(w),
    now,
  });

  it("puts a new value in the shared store, where another instance finds it without reading", async () => {
    let time = 0;
    const shared = store();
    const deferred: Promise<unknown>[] = [];
    const first = memory(options(shared, deferred, () => time));
    expect(await first("nps:se", async () => "figures")).toBe("figures");
    await Promise.all(deferred);
    expect(shared.map.get("nps:se")).toEqual({ at: 0, value: "figures" });

    // A new instance, as after a deployment, a minute later.
    time = 60_000;
    const second = memory(options(shared, deferred, () => time));
    const read = vi.fn(async () => "read again");
    expect(await second("nps:se", read)).toBe("figures");
    expect(read).not.toHaveBeenCalled();
  });

  it("gives an older shared value at once and reads it again for both layers", async () => {
    let time = 0;
    const shared = store();
    shared.map.set("nps:se", { at: 0, value: "yesterday" });
    const deferred: Promise<unknown>[] = [];
    time = 20 * 60 * 60_000;
    const remember = memory(options(shared, deferred, () => time));

    expect(await remember("nps:se", async () => "today")).toBe("yesterday");
    await Promise.all(deferred);
    expect(await remember("nps:se", async () => "again")).toBe("today");
    expect(shared.map.get("nps:se")).toEqual({ at: time, value: "today" });
  });

  it("waits for a read when the shared value is older than its stale time", async () => {
    const shared = store();
    shared.map.set("nps:se", { at: 0, value: "too old" });
    const remember = memory(options(shared, [], () => SHARED_STALE));
    expect(await remember("nps:se", async () => "new")).toBe("new");
  });

  it("reads from the source when the shared store fails", async () => {
    const shared: SharedStore = {
      get: () => Promise.reject(new Error("store down")),
      set: () => Promise.reject(new Error("store down")),
    };
    const deferred: Promise<unknown>[] = [];
    const remember = memory(options(shared, deferred, () => 0));
    expect(await remember("nps:se", async () => "figures")).toBe("figures");
    await expect(Promise.all(deferred)).resolves.toBeDefined();
  });
});
