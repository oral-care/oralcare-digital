// A small memory for reads that are slow and change slowly (plan 6.7), in this
// server instance only, never on disk. A value younger than `freshMs` is
// returned as it is. An older one, up to `staleMs`, is returned at once while
// it is read again in the background, so a page never waits for a value it
// already has; `defer` keeps the server running until that read is done.
// Without a value, or with one older than `staleMs`, the page waits for the
// read. Requests that come at the same time share one read, and a read that
// fails is forgotten at once so the next request tries again. A background
// read that fails keeps the old value.

type Entry = { at: number; value: Promise<unknown>; refreshing: boolean };

export type Remember = <T>(key: string, read: () => Promise<T>) => Promise<T>;

export function memory(
  freshMs: number,
  staleMs: number,
  defer: (work: Promise<unknown>) => void = () => undefined,
  now: () => number = Date.now,
): Remember {
  const entries = new Map<string, Entry>();
  return <T>(key: string, read: () => Promise<T>): Promise<T> => {
    const time = now();
    const hit = entries.get(key);
    if (hit && time - hit.at < freshMs) return hit.value as Promise<T>;
    if (hit && time - hit.at < staleMs) {
      if (!hit.refreshing) {
        hit.refreshing = true;
        defer(
          read().then(
            (value) => {
              if (entries.get(key) === hit)
                entries.set(key, { at: now(), value: Promise.resolve(value), refreshing: false });
            },
            () => {
              hit.refreshing = false;
            },
          ),
        );
      }
      return hit.value as Promise<T>;
    }
    const value = read();
    const entry: Entry = { at: time, value, refreshing: false };
    entries.set(key, entry);
    value.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return value;
  };
}
