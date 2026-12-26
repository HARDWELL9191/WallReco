// What's kept in sync, and how two PCs' versions become one: for each wallpaper (and for your picked
// categories) the newest change wins, wherever it was made. Taking one off is a change too.

import type { Wallpaper } from "./wallhaven.ts";

/** f: favorite, n: not for me, "": neither any more. */
export interface Mark { s: "f" | "n" | ""; at: number; w?: Wallpaper }
export interface Shared { marks: Record<string, Mark>; interests: { list: string[]; at: number } | null }

const YEAR = 365 * 86_400_000;

export function merge(a: Shared, b: Shared, now = Date.now()): Shared {
  const marks: Record<string, Mark> = {};
  for (const id of new Set([...Object.keys(a.marks), ...Object.keys(b.marks)])) {
    const x = a.marks[id], y = b.marks[id];
    const m = !x ? y : !y ? x : y.at > x.at ? y : x;
    // Something taken off is remembered for a year, so an old PC doesn't bring it back.
    if (m.s || now - m.at < YEAR) marks[id] = m;
  }
  // Skipping the question isn't an answer: it never replaces categories picked somewhere.
  const i = [a.interests, b.interests].filter((x) => !!x?.list.length).sort((x, y) => y!.at - x!.at)[0] ?? null;
  return { marks, interests: i };
}

/** Whatever came from outside, made safe to use. */
export function read(text: string): Shared {
  const d = JSON.parse(text || "{}");
  const marks: Record<string, Mark> = {};
  for (const [id, m] of Object.entries<any>(d?.marks ?? {})) {
    if (!/^[a-z0-9]{1,10}$/i.test(id) || !["f", "n", ""].includes(m?.s) || typeof m.at !== "number") continue;
    if (m.s && (m.w?.id !== id || typeof m.w?.thumbs?.large !== "string" || typeof m.w?.path !== "string")) continue;
    marks[id] = { s: m.s, at: m.at, ...(m.s ? { w: m.w } : {}) };
  }
  const i = d?.interests;
  return { marks, interests: Array.isArray(i?.list) && typeof i.at === "number" ? { list: i.list.filter((x: unknown) => typeof x === "string"), at: i.at } : null };
}
export const same = (a: Shared, b: Shared) => {
  const flat = (s: Shared) => JSON.stringify([Object.keys(s.marks).sort().map((k) => [k, s.marks[k].s, s.marks[k].at]), s.interests]);
  return flat(a) === flat(b);
};
