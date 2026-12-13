import { getTranslations } from "next-intl/server";

import { marketByCode } from "@/lib/markets";
import { overviewWorkbook } from "@/lib/overview/export";
import { zonedParts } from "@/lib/time";
import { xlsx } from "@/lib/xlsx";

import { requireOverview } from "../../access";
import { loadOverview } from "../shared";

// Download Excel for Clinic overview (plan 4.17 and 4.18): made when it is
// asked for, from the figures read just now, with the period and clinics in
// the address, and only the sources the viewer has.
export async function GET(request: Request, { params }: { params: Promise<{ market: string }> }) {
  const { viewer, market } = await requireOverview((await params).market);
  const search = Object.fromEntries(new URL(request.url).searchParams);
  const loaded = await loadOverview(viewer, market, (await getTranslations("overview"))("title"), search);
  if ("content" in loaded) return new Response(null, { status: 404 });
  const { page } = loaded;
  const p = zonedParts(new Date(), marketByCode(market).timeZone);
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${p.year}-${two(p.month + 1)}-${two(p.day)} ${two(p.hour)}.${two(p.minute)}`;
  const file = xlsx(
    overviewWorkbook({
      created: stamp.replace(".", ":"),
      market,
      range: page.range,
      prev: page.prev,
      has: page.has,
      rows: page.rows,
    }),
  );
  return new Response(new Uint8Array(file), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Oral Care clinic overview ${market.toUpperCase()} ${stamp}.xlsx"`,
      "Cache-Control": "private, no-store",
    },
  });
}
