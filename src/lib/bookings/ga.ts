import { z } from "zod";

// The numbers for Booking statistics fetched by hand from GA4 (plan 6.7),
// saved in core.config_version under ga_bookings with scripts/sql/ga-bookings.sql.
// Pure module.

export type GaBookings = {
  from: string;
  to: string;
  fetched: string;
  patients: { new: number; existing: number };
  origin: { site: number; myPages: number };
  channels: { name: string; count: number }[];
  /** New and existing patients per clinic, by Muntra's clinic id, when fetched (plan 4.18). */
  clinics?: Record<string, { new: number; existing: number }>;
};

export const gaSchema = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fetched: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  patients: z.object({ new: z.number().int().nonnegative(), existing: z.number().int().nonnegative() }),
  origin: z.object({ site: z.number().int().nonnegative(), myPages: z.number().int().nonnegative() }),
  channels: z
    .array(z.object({ name: z.string().min(1).max(40), count: z.number().int().nonnegative() }))
    .max(20),
  clinics: z
    .record(
      z.string().min(1).max(40),
      z.object({ new: z.number().int().nonnegative(), existing: z.number().int().nonnegative() }),
    )
    .optional(),
});
