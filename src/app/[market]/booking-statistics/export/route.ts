import { parseFilters, periodRange, previousRange } from "@/lib/availability/filters";
import { bookingData, gaBookings } from "@/lib/bookings/data/load";
import { bookingWorkbook } from "@/lib/bookings/export";
import { zonedParts } from "@/lib/time";
import { xlsx } from "@/lib/xlsx";

import { requireView } from "../../access";

// Download Excel for Booking statistics (plan 4.17): made when it is asked
// for, from the counts read just now, with the period and clinics in the address.
export async function GET(request: Request, { params }: { params: Promise<{ market: string }> }) {
  const { market } = await requireView((await params).market, "booking-statistics");
  const loaded = await bookingData(market);
  if (loaded.kind !== "ok") return new Response(null, { status: loaded.kind === "no-access" ? 404 : 503 });
  const { registry, source } = loaded;
  const days = source.days.map((d) => d.day);
  const first = days.length ? days.reduce((a, b) => (a < b ? a : b)) : registry.today;
  const filters = parseFilters(new URL(request.url).searchParams);
  const range = periodRange(filters, registry.today, first);
  const before = previousRange(range);
  const clinics = filters.clinics.length
    ? registry.clinics.filter((c) => filters.clinics.includes(c.id))
    : registry.clinics;
  const p = zonedParts(new Date(), registry.timeZone);
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${p.year}-${two(p.month + 1)}-${two(p.day)} ${two(p.hour)}.${two(p.minute)}`;

  const file = xlsx(
    bookingWorkbook({
      created: stamp.replace(".", ":"),
      market,
      first,
      today: registry.today,
      range,
      prev: before.from >= first ? before : null,
      clinics,
      ...source,
      ga: await gaBookings(),
      site: registry.treatments,
    }),
  );
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Oral Care booking statistics ${market.toUpperCase()} ${stamp}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
