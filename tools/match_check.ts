// The app's own match maths on what tools/match_check.py saw: middle match % per group of wallpapers.
import { readFileSync } from "node:fs";
import { CATEGORIES, categoryById } from "../src/core/categories.ts";
import packed from "../src/core/category-vectors.json" with { type: "json" };
import { center, dot, forOled, match, shaded, type Taste, unpack } from "../src/core/rank.ts";

const seen: Record<string, any[]> = JSON.parse(readFileSync(process.argv[2], "utf8"));
const words = packed as Record<string, string>, all = CATEGORIES.filter((c) => words[c.id]).map((c) => unpack(words[c.id]));
const average = unpack(words._average).map((x) => x * 0.7155);
const mid = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return `${s[s.length >> 2]}/${s[s.length >> 1]}/${s[(s.length * 3) >> 2]}`; };
const taste = (ids: string[], favorites: any[] = []): Taste => ({ average, favorites: favorites.map((f) => center(f.v, average)), passed: [], all, interests: ids.map((id) => { const c = categoryById(id)!; return { id, v: unpack(words[id] ?? words.dark), kind: c.q ? undefined : c.kind, shade: c.shade }; }) });
const say = (title: string, t: Taste, skip = 0) => `${title}: ${Object.entries(seen).map(([g, l]) => `${g} ${mid(l.slice(skip).map((x) => match(x, t, x.category, new Set([g]))!))}`).join(", ")}`;
const near = (g: string) => seen[g].slice(0, 5);
const lines = ["Match, lower quarter/middle/upper quarter", say("likes anime + cars", taste(["anime", "cars"])), say("likes nature", taste(["nature"])), say("likes OLED", taste(["oled"])),
  say("5 car favorites only", taste([], near("cars")), 5), say("5 cat favorites only", taste([], near("cats")), 5), say("anime + cars, 5 anime favorites", taste(["anime", "cars"], near("anime")), 5),
  `OLED keeps ${seen.oled.filter(forOled).length} of ${seen.oled.length}; brightest kept ${Math.round(Math.max(...seen.oled.filter(forOled).map((x) => x.light)))} of 255`,
  say("likes Dark", taste(["dark"])), say("likes Light", taste(["light"])),
  ...(["dark", "light"] as const).map((s) => `${s} keeps ${Object.entries(seen).map(([g, l]) => `${g} ${l.filter((x) => shaded(x, [s])).length}/${l.length}`).join(", ")}`),
  `model vs words: cars ${dot(seen.cars[0].v, unpack(words.cars)).toFixed(3)}`];
console.log(`::notice::${lines.join("%0A").replaceAll("% ", "%25 ")}`);
