import { VIEW_KEYS, type ViewKey } from "@/lib/db/schema/auth";

// The modules: name, key, icon, address and place in the menu (plan 3.3, 4.3
// and 4.13). The menu, the views and the permissions all read this list. Icons
// are Lucide names; src/components/layout maps them to the components. Pure.

export type IconName =
  | "CalendarCheck"
  | "Hospital"
  | "GitCompare"
  | "ChartColumn"
  | "Smile"
  | "Funnel"
  | "Target"
  | "Activity"
  | "Users"
  | "TriangleAlert"
  | "MessageSquareText"
  | "LayoutDashboard";

/** A link in the menu. `view` is a view the page needs besides its module's. */
export type MenuItem = { name: string; icon: IconName; path: string; view?: ViewKey };

export type Module = {
  key: ViewKey;
  name: string;
  icon: IconName;
  /** The view's start page, after /{market}. */
  path: string;
  group: "availability" | "booking-statistics" | "nps" | "coming-soon";
  /** The menu's links. A Coming soon module has one, its own page. */
  pages: MenuItem[];
};

export const MODULES: readonly Module[] = [
  {
    key: "availability",
    name: "Availability",
    icon: "CalendarCheck",
    path: "availability",
    group: "availability",
    pages: [
      { name: "What patients see", icon: "CalendarCheck", path: "availability" },
      { name: "Clinics", icon: "Hospital", path: "availability/clinics" },
      { name: "Patient vs Muntra", icon: "GitCompare", path: "availability/patient-vs-muntra" },
    ],
  },
  {
    key: "booking-statistics",
    name: "Booking statistics",
    icon: "ChartColumn",
    path: "booking-statistics",
    group: "booking-statistics",
    pages: [
      { name: "Online bookings", icon: "ChartColumn", path: "booking-statistics" },
      { name: "Clinics", icon: "Hospital", path: "booking-statistics/clinics" },
      { name: "Failed bookings", icon: "TriangleAlert", path: "booking-statistics/failed" },
    ],
  },
  {
    key: "nps",
    name: "NPS",
    icon: "Smile",
    path: "nps",
    group: "nps",
    pages: [
      { name: "NPS", icon: "Smile", path: "nps" },
      { name: "Clinics", icon: "Hospital", path: "nps/clinics" },
      { name: "Comments", icon: "MessageSquareText", path: "nps/comments", view: "nps-comments" },
    ],
  },
  ...(
    [
      ["funnel", "Funnel", "Funnel"],
      ["tracking-framework", "Tracking Framework", "Target"],
      ["monitoring", "Monitoring", "Activity"],
    ] as const
  ).map(([key, name, icon]) => ({
    key,
    name,
    icon,
    path: key,
    group: "coming-soon" as const,
    pages: [{ name, icon, path: key }],
  })),
];

/**
 * Views inside a module, with their own tick in Users right after the module's
 * (plan 3.3): Comments under NPS. They need the module's view too.
 */
export const SUB_VIEWS: readonly { key: ViewKey; parent: ViewKey; name: string }[] = [
  { key: "nps-comments", parent: "nps", name: "Comments" },
];

/**
 * Clinic overview (plan 4.18): its own tick, and every clinic from the views
 * it draws on that the viewer has.
 */
export const OVERVIEW_PAGE: MenuItem = { name: "Clinic overview", icon: "LayoutDashboard", path: "overview" };
export const OVERVIEW_VIEWS: readonly ViewKey[] = ["availability", "booking-statistics", "nps"];

/**
 * Views that only work with another (plan 3.3): at least one of these must be
 * ticked as well. Comments needs NPS, Clinic overview one of its views.
 */
export const VIEW_NEEDS: Partial<Record<ViewKey, readonly ViewKey[]>> = {
  overview: OVERVIEW_VIEWS,
  ...Object.fromEntries(SUB_VIEWS.map((v) => [v.key, [v.parent]])),
};

export type ViewChoice = { key: ViewKey; name: string; parent?: ViewKey; needs?: readonly ViewKey[] };

/** Every view in the order of the ticks in Users: Clinic overview first, as in the menu. */
export const VIEW_CHOICES: readonly ViewChoice[] = (
  [
    { key: "overview", name: OVERVIEW_PAGE.name },
    ...MODULES.flatMap((m) => [{ key: m.key, name: m.name }, ...SUB_VIEWS.filter((v) => v.parent === m.key)]),
  ] satisfies ViewChoice[]
).map((v): ViewChoice => ({ ...v, needs: VIEW_NEEDS[v.key] }));

export const USERS_PAGE: MenuItem = { name: "Users", icon: "Users", path: "admin/users" };

export function moduleByKey(key: ViewKey): Module {
  const found = MODULES.find((m) => m.key === key);
  if (!found) throw new Error(`Unknown module ${key}`);
  return found;
}

export function isViewKey(value: string): value is ViewKey {
  return (VIEW_KEYS as readonly string[]).includes(value);
}

/** The view a path after /{market} belongs to, or null for Users and unknown paths. */
export function viewOfPath(path: string): ViewKey | null {
  const first = path.split("/").filter(Boolean)[0] ?? "";
  return isViewKey(first) ? first : null;
}
