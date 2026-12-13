import { describe, expect, it, vi } from "vitest";

import { memory } from "./remember";

describe("memory", () => {
  it("keeps a value for the given time and then reads again", async () => {
    let time = 0;
    const remember = memory(5 * 60_000, () => time);
    const read = vi.fn(async () => time);

    expect(await remember("se", read)).toBe(0);
    time = 4 * 60_000;
    expect(await remember("se", read)).toBe(0);
    expect(read).toHaveBeenCalledTimes(1);

    time = 5 * 60_000;
    expect(await remember("se", read)).toBe(5 * 60_000);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it("keeps each key apart", async () => {
    const remember = memory(60_000, () => 0);
    expect(await remember("bookings:se", async () => "bookings")).toBe("bookings");
    expect(await remember("nps:se", async () => "nps")).toBe("nps");
    expect(await remember("bookings:se", async () => "again")).toBe("bookings");
  });

  it("shares one read between requests that come at the same time", async () => {
    const remember = memory(60_000, () => 0);
    let finish: (value: string) => void = () => undefined;
    const read = vi.fn(() => new Promise<string>((resolve) => (finish = resolve)));

    const first = remember("se", read);
    const second = remember("se", read);
    finish("figures");

    expect(await Promise.all([first, second])).toEqual(["figures", "figures"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("forgets a read that fails, so the next request tries again", async () => {
    const remember = memory(60_000, () => 0);
    await expect(remember("se", () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await remember("se", async () => "figures")).toBe("figures");
  });
});
