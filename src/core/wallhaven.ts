// Wallhaven's API v1: searches (always 4K and up), one wallpaper's details, and a short-lived cache
// so going back and forth doesn't spend the 45 calls a minute.

import type { Shade } from "./rank.ts";

export interface Wallpaper {
  id: string; url: string; views: number; favorites: number; source?: string;
  purity: string; category: string; dimension_x: number; dimension_y: number; resolution: string; ratio: string;
  file_size: number; file_type: string; created_at: string; colors: string[]; path: string;
  thumbs: { large: string; original: string; small: string };
  tags?: { id: number; name: string; category: string; purity: string }[];
  uploader?: { username: string };
}
export interface Page { items: Wallpaper[]; page: number; last: number; total: number; seed: string | null }

export type Sort = "hot" | "toplist" | "favorites" | "views" | "date_added" | "random" | "relevance";
export type Range = "1w" | "1M" | "3M" | "6M" | "1y";
export type Ratio = "16x9" | "16x10" | "21x9" | "32x9" | "any";
export type MinRes = "4K" | "5K" | "8K";
export type Kind = "general" | "anime" | "people";

export interface Query { q?: string; kinds?: Kind[]; sort: Sort; range?: Range; ratio: Ratio; min: MinRes; color?: string; /** Checked in the app, by its pixels. */ shade?: Shade[] }

export const RATIOS: { value: Ratio; label: string; detail: string }[] = [
  { value: "16x9", label: "16:9", detail: "Most monitors and TVs" },
  { value: "16x10", label: "16:10", detail: "Laptops" },
  { value: "21x9", label: "21:9", detail: "Ultrawide" },
  { value: "32x9", label: "32:9", detail: "Super ultrawide" },
  { value: "any", label: "Any shape", detail: "Everything 4K and up" },
];
export const SORTS: { value: Sort; label: string; icon: string }[] = [
  { value: "favorites", label: "Most loved", icon: "heart" },
  { value: "toplist", label: "Top rated", icon: "star" },
  { value: "hot", label: "Trending", icon: "flame" },
  { value: "date_added", label: "Newest", icon: "clock" },
  { value: "views", label: "Most viewed", icon: "eye" },
  { value: "random", label: "Shuffle", icon: "shuffle" },
];
export const RANGES: { value: Range; label: string }[] = [
  { value: "1w", label: "This week" }, { value: "1M", label: "This month" }, { value: "3M", label: "3 months" },
  { value: "6M", label: "6 months" }, { value: "1y", label: "This year" },
];
export const MIN: Record<MinRes, [number, number]> = { "4K": [3840, 2160], "5K": [5120, 2880], "8K": [7680, 4320] };
/** The colors Wallhaven can search by. */
export const COLORS = ["660000", "990000", "cc0000", "cc3333", "ea4c88", "993399", "663399", "333399", "0066cc", "0099cc", "66cccc", "77cc33", "669900", "336600", "666600", "999900", "cccc33", "ffff00", "ffcc33", "ff9900", "ff6600", "cc6633", "996633", "663300", "000000", "999999", "cccccc", "ffffff", "424153"];

const KINDS: Kind[] = ["general", "anime", "people"];

export function params(query: Query, page = 1, seed?: string | null): [string, string][] {
  const [w, h] = MIN[query.min];
  const p: [string, string][] = [
    ["categories", KINDS.map((k) => (!query.kinds || query.kinds.includes(k) ? 1 : 0)).join("")], ["purity", "100"], ["sorting", query.sort], ["order", "desc"], ["atleast", `${w}x${h}`],
  ];
  if (query.q?.trim()) p.push(["q", query.q.trim()]);
  if (query.sort === "toplist") p.push(["topRange", query.range ?? "1M"]);
  if (query.ratio !== "any") p.push(["ratios", query.ratio]);
  if (query.color) p.push(["colors", query.color]);
  if (query.sort === "random" && seed) p.push(["seed", seed]);
  if (page > 1) p.push(["page", String(page)]);
  return p;
}

export const queryKey = (q: Query) => params(q).map((x) => x.join("=")).join("&") + (q.shade ? `&${q.shade.join()}` : "");

let shadeOnly = async (list: Wallpaper[], _s: Shade[]) => list;
export const setShadeOnly = (f: typeof shadeOnly) => { shadeOnly = f; };

/** "4K", "5K", "8K": what a file really is. */
export function sizeLabel(w: { dimension_x: number; dimension_y: number }): string {
  const fits = (r: MinRes) => w.dimension_x >= MIN[r][0] && w.dimension_y >= MIN[r][1];
  return fits("8K") ? "8K" : fits("5K") ? "5K" : "4K";
}

/** Below 4K never shows, whatever the server answers. */
export const is4K = (w: Wallpaper) => w.dimension_x >= 3840 && w.dimension_y >= 2160;

type Get = (path: string, query: [string, string][], background: boolean) => Promise<any>;
let get: Get = async () => { throw new Error("Not connected"); };
export const setGet = (g: Get) => { get = g; };

const KEEP = 10 * 60_000;
const cache = new Map<string, { at: number; value: Promise<any> }>();
function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP) return hit.value;
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return value;
}
export const clearCache = () => cache.clear();

function ask(query: Query, page: number, seed?: string | null, background = false): Promise<Page> {
  const p = params(query, page, seed);
  return cached(JSON.stringify([p, query.shade]), async () => {
    const r = await get("/search", p, background);
    const items = (r.data as Wallpaper[]).filter(is4K);
    return { items: query.shade ? await shadeOnly(items, query.shade) : items, page, last: Number(r.meta?.last_page ?? 1), total: Number(r.meta?.total ?? 0), seed: r.meta?.seed ?? null };
  });
}

/** One page of wallpapers. By shade, most of a page can drop out: then the next ones are added, up to
 *  four, and `page` in the answer is the last one read. */
export async function search(query: Query, page = 1, seed?: string | null, background = false): Promise<Page> {
  let got = await ask(query, page, seed, background);
  if (!query.shade) return got;
  for (let n = 1; n < 4 && got.items.length < 12 && got.page < got.last; n++) {
    const more = await ask(query, got.page + 1, got.seed, background).catch(() => null);
    if (!more) break; // what's there already is still good
    const have = new Set(got.items.map((w) => w.id));
    got = { ...more, items: [...got.items, ...more.items.filter((w) => !have.has(w.id))] };
  }
  return got;
}
export const details = (id: string, background = false): Promise<Wallpaper> => cached(`w/${id}`, async () => (await get(`/w/${id}`, [], background)).data);
