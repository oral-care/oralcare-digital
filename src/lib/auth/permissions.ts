import type { Role, ViewKey } from "@/lib/db/schema/auth";
import { MARKET_CODES, type MarketCode } from "@/lib/markets";
import { MODULES, OVERVIEW_PAGE, VIEW_NEEDS } from "@/lib/modules";

// Who may open what (plan 3.3 and 11). A viewer reads the views and markets an
// admin has ticked; an admin also invites, changes and removes users, in every
// market. An address outside the group gets its views like anyone else. The
// data access layer, the server actions and the pages all use these rules.
// Pure module.

export type Viewer = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  views: ViewKey[];
  markets: MarketCode[];
};

export const isAdmin = (viewer: Viewer) => viewer.role === "admin";

/**
 * A view the viewer has. One that needs another, such as Comments or Clinic
 * overview, also needs at least one of those.
 */
export function canOpenView(viewer: Viewer, view: ViewKey): boolean {
  const needs = VIEW_NEEDS[view];
  return viewer.views.includes(view) && (!needs || needs.some((v) => canOpenView(viewer, v)));
}

export const canOpenMarket = (viewer: Viewer, market: MarketCode) => viewer.markets.includes(market);

/** Clinic overview shows for anyone with its tick and one of the views it draws on (plan 4.18). */
export const canOpenOverview = (viewer: Viewer) => canOpenView(viewer, "overview");

/** The viewer's views in menu order. */
export const openViews = (viewer: Viewer): ViewKey[] =>
  MODULES.map((m) => m.key).filter((key) => canOpenView(viewer, key));

/** The viewer's markets in the order of the market list. */
export const openMarkets = (viewer: Viewer): MarketCode[] =>
  MARKET_CODES.filter((code) => canOpenMarket(viewer, code));

/**
 * Where the viewer starts (plan 3.3 and 4.1): Clinic overview if they have it,
 * otherwise the first view, in the given market if they may open it, otherwise
 * in their first market. Without a view or a market: /no-access.
 */
export function homePath(viewer: Viewer, market?: string): string {
  const [view] = openViews(viewer);
  const markets = openMarkets(viewer);
  const chosen = markets.find((code) => code === market) ?? markets[0];
  if (!view || !chosen) return "/no-access";
  if (canOpenOverview(viewer)) return `/${chosen}/${OVERVIEW_PAGE.path}`;
  return `/${chosen}/${MODULES.find((m) => m.key === view)!.path}`;
}
