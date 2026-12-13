// A memory for reads that are slow and change slowly (plan 6.7), in two
// layers: this server instance's own memory, and an optional shared store
// that every instance reaches and that outlives a deployment.
//
// A value younger than `freshMs` is returned as it is. An older one is
// returned at once while it is read again in the background, so a page never
// waits for a value it has: up to `staleMs` from the own memory, and up to
// `sharedStaleMs` from the shared store, which is asked when the own memory
// has nothing usable. Only without a usable value anywhere does the page wait
// for the read. A new value goes to both layers; `defer` keeps the server
// running until background work is done. Requests that come at the same time
// share one read. A read that fails is forgotten at once so the next request
// tries again, and a background read that fails keeps the old value. The
// shared store failing never stops a page: it is then skipped.

export type Stored = { at: number; value: unknown };

export type SharedStore = {
  get: (key: string) => Promise<Stored | null>;
  set: (key: string, stored: Stored) => Promise<void>;
};

export type MemoryOptions = {
  freshMs: number;
  staleMs: number;
  shared?: SharedStore;
  sharedStaleMs?: number;
  defer?: (work: Promise<unknown>) => void;
  now?: () => number;
};

type Entry = { at: number; value: Promise<unknown>; refreshing: boolean };

export type Remember = <T>(key: string, read: () => Promise<T>) => Promise<T>;

export function memory({
  freshMs,
  staleMs,
  shared,
  sharedStaleMs = staleMs,
  defer = () => undefined,
  now = Date.now,
}: MemoryOptions): Remember {
  const entries = new Map<string, Entry>();

  const share = (key: string, stored: Stored) =>
    shared ? shared.set(key, stored).catch(() => undefined) : Promise.resolve();
  const fromShared = async (key: string): Promise<Stored | null> =>
    shared ? shared.get(key).catch(() => null) : null;

  function refresh(key: string, entry: Entry, read: () => Promise<unknown>) {
    if (entry.refreshing) return;
    entry.refreshing = true;
    defer(
      read().then(
        (value) => {
          const at = now();
          if (entries.get(key) === entry)
            entries.set(key, { at, value: Promise.resolve(value), refreshing: false });
          return share(key, { at, value });
        },
        () => {
          entry.refreshing = false;
        },
      ),
    );
  }

  return <T>(key: string, read: () => Promise<T>): Promise<T> => {
    const time = now();
    const hit = entries.get(key);
    if (hit && time - hit.at < freshMs) return hit.value as Promise<T>;
    if (hit && time - hit.at < staleMs) {
      refresh(key, hit, read);
      return hit.value as Promise<T>;
    }
    const entry: Entry = { at: time, value: Promise.resolve(), refreshing: false };
    entry.value = (async () => {
      const found = await fromShared(key);
      if (found && time - found.at < sharedStaleMs) {
        entry.at = found.at;
        if (time - found.at >= freshMs) refresh(key, entry, read);
        return found.value;
      }
      const value = await read();
      entry.at = now();
      defer(share(key, { at: entry.at, value }));
      return value;
    })();
    entries.set(key, entry);
    entry.value.catch(() => {
      if (entries.get(key) === entry) entries.delete(key);
    });
    return entry.value as Promise<T>;
  };
}
