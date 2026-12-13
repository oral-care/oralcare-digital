import { describe, expect, it, vi } from "vitest";

import { memory } from "./remember";

const FRESH = 5 * 60_000;
const STALE = 60 * 60_000;

describe("memory", () => {
  it("keeps a value fresh for the given time", async () => {
    let time = 0;
    const remember = memory(FRESH, STALE, undefined, () => time);
    const read = vi.fn(async () => time);

    expect(await remember("se", read)).toBe(0);
    time = 4 * 60_000;
    expect(await remember("se", read)).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("gives an older value at once and reads it again in the background", async () => {
    let time = 0;
    const deferred: Promise<unknown>[] = [];
    const remember = memory(
      FRESH,
      STALE,
      (work) => deferred.push(work),
      () => time,
    );
    await remember("se", async () => "old");

    time = 10 * 60_000;
    let finish: (value: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));
    expect(await remember("se", read)).toBe("old");
    // A second request before the background read is done starts no new one.
    expect(await remember("se", read)).toBe("old");
    expect(read).toHaveBeenCalledTimes(1);
    expect(deferred).toHaveLength(1);

    finish("new");
    await Promise.all(deferred);
    expect(await remember("se", read)).toBe("new");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("waits for a new read when the value is older than the stale time", async () => {
    let time = 0;
    const remember = memory(FRESH, STALE, undefined, () => time);
    const read = vi.fn(async () => time);

    await remember("se", read);
    time = STALE;
    expect(await remember("se", read)).toBe(STALE);
  });

  it("keeps the old value when the background read fails, and tries again later", async () => {
    let time = 0;
    const deferred: Promise<unknown>[] = [];
    const remember = memory(
      FRESH,
      STALE,
      (work) => deferred.push(work),
      () => time,
    );

    await remember("se", async () => "old");
    time = 10 * 60_000;
    expect(await remember("se", () => Promise.reject(new Error("down")))).toBe("old");
    await Promise.all(deferred);
    expect(await remember("se", async () => "new")).toBe("old");
    await Promise.all(deferred);
    expect(await remember("se", async () => "newer")).toBe("new");
  });

  it("keeps each key apart", async () => {
    const remember = memory(FRESH, STALE, undefined, () => 0);
    expect(await remember("bookings:se", async () => "bookings")).toBe("bookings");
    expect(await remember("nps:se", async () => "nps")).toBe("nps");
    expect(await remember("bookings:se", async () => "again")).toBe("bookings");
  });

  it("shares one read between requests that come at the same time", async () => {
    const remember = memory(FRESH, STALE, undefined, () => 0);
    let finish: (value: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));

    const first = remember("se", read);
    const second = remember("se", read);
    finish("figures");

    expect(await Promise.all([first, second])).toEqual(["figures", "figures"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("forgets a read that fails, so the next request tries again", async () => {
    const remember = memory(FRESH, STALE, undefined, () => 0);
    await expect(remember("se", () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await remember("se", async () => "figures")).toBe("figures");
  });
});
