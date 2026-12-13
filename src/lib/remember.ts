// A small memory for reads that are slow and change slowly (plan 6.7). Each
// key keeps its value for `ttlMs` in this server instance only, never on disk.
// Requests that come at the same time share one read, and a read that fails is
// forgotten at once so the next request tries again.

type Entry = { at: number; value: Promise<unknown> };

export type Remember = <T>(key: string, read: () => Promise<T>) => Promise<T>;

export function memory(ttlMs: number, now: () => number = Date.now): Remember {
  const entries = new Map<string, Entry>();
  return <T>(key: string, read: () => Promise<T>): Promise<T> => {
    const time = now();
    const hit = entries.get(key);
    if (hit && time - hit.at < ttlMs) return hit.value as Promise<T>;
    const value = read();
    const entry = { at: time, value };
    entries.set(key, entry);
    value.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return value;
  };
}
