// The sidebar's tabs and their order. Settings always stays at the bottom.

export const TABS = ["home", "forYou", "browse", "favorites", "notForMe", "downloads"] as const;
export type SideTab = (typeof TABS)[number];

/** Your order. Tabs it doesn't know yet (new in an update) come after the one they follow by default. */
export function ordered(saved: unknown): SideTab[] {
  const list = [...new Set((Array.isArray(saved) ? saved : []).filter((t): t is SideTab => TABS.includes(t)))];
  TABS.forEach((t, i) => { if (!list.includes(t)) list.splice(i ? list.indexOf(TABS[i - 1]) + 1 : 0, 0, t); });
  return list;
}

export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  out.splice(to, 0, ...out.splice(from, 1));
  return out;
}
