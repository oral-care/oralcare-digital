import "server-only";

import { promisify } from "node:util";
import { brotliCompress, brotliDecompress, constants } from "node:zlib";

import { getCache } from "@vercel/functions";

import type { SharedStore } from "@/lib/remember";

// The shared layer under the server's memory (plan 6.7): Vercel's Runtime
// Cache, which every server instance in the region reaches and which outlives
// a deployment, so a new instance shows the figures at once instead of reading
// oralcare.se's database. Only counts go there, never comments, compressed
// and for at most a day. A value over Runtime Cache's 2 MB is skipped, and
// a failure only logs a code; the page then reads the database as before.

const MAX_LENGTH = 2_000_000;
const TTL_SECONDS = 24 * 60 * 60;

const pack = promisify(brotliCompress);
const unpack = promisify(brotliDecompress);

export function runtimeStore(namespace: string): SharedStore {
  const cache = getCache({ namespace });
  return {
    async get(key) {
      try {
        const found = (await cache.get(key)) as { at?: unknown; data?: unknown } | null;
        if (!found || typeof found.at !== "number" || typeof found.data !== "string") return null;
        const json = (await unpack(Buffer.from(found.data, "base64"))).toString("utf8");
        return { at: found.at, value: JSON.parse(json) as unknown };
      } catch {
        console.error("booking_log.shared_get_failed");
        return null;
      }
    },
    async set(key, { at, value }) {
      try {
        const data = (
          await pack(Buffer.from(JSON.stringify(value)), {
            params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
          })
        ).toString("base64");
        if (data.length > MAX_LENGTH) {
          console.error("booking_log.shared_too_large");
          return;
        }
        await cache.set(key, { at, data }, { ttl: TTL_SECONDS, tags: ["booking-log"] });
      } catch {
        console.error("booking_log.shared_set_failed");
      }
    },
  };
}
