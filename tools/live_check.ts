// Asks the real Wallhaven the app's own questions: how many 4K 16:9 wallpapers each category has,
// and whether one wallpaper's details, "more like this" and its full-size file work.
import { CATEGORIES, combine } from "../src/core/categories.ts";
import { is4K, params, type Query } from "../src/core/wallhaven.ts";

const note = (level: string, text: string) => console.log(`::${level}::${text.replaceAll("%", "%25").replaceAll("\n", "%0A")}`);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function get(path: string, query: [string, string][] = []) {
  for (let i = 0; ; i++) {
    await wait(1500); // 45 calls a minute
    const r = await fetch(`https://wallhaven.cc/api/v1${path}?${new URLSearchParams(query)}`, { headers: { "User-Agent": "WallReco/ci" } });
    if (r.ok) return r.json();
    if (i === 2) throw new Error(`${path} answered ${r.status}`);
    await wait(r.status === 429 ? 30_000 : 3000);
  }
}
const base = { sort: "favorites", ratio: "16x9", min: "4K" } as const;
const counts: string[] = [], thin: string[] = [];
let bad = 0, sample: any;
for (const c of CATEGORIES) {
  const r = await get("/search", params({ ...base, ...combine([c.id]) } as Query));
  counts.push(`${c.name} ${r.meta.total}`);
  if (r.meta.total < 24) thin.push(`${c.name} (${r.meta.total})`);
  bad += r.data.filter((w: any) => !is4K(w) || w.purity !== "sfw").length;
  sample ??= r.data[0];
}
note("notice", counts.join(", "));
if (thin.length) note("warning", `Fewer than one page: ${thin.join(", ")}`);
const mixes = [["anime", "oled"], ["cars", "oled"], ["anime", "nature"], ["space", "minimal"], ["cyberpunk", "cities"], ["anime", "sunset", "clouds"]];
const mixed: string[] = [];
for (const m of mixes) mixed.push(`${m.join(" + ")} ${(await get("/search", params({ ...base, ...combine(m) }))).meta.total}`);
note("notice", `Combined: ${mixed.join(", ")}`);
const w = (await get(`/w/${sample.id}`)).data;
const like = await get("/search", params({ ...base, sort: "relevance", q: `like:${sample.id}` } as Query));
const file = await fetch(w.path, { method: "HEAD" });
const thumb = await fetch(w.thumbs.large, { method: "HEAD" });
const image = new URL(w.path);
note("notice", `Sample ${w.id}: ${w.resolution}, ${w.tags.length} tags, ${like.meta.total} like it, file ${file.status} from ${image.host}${image.pathname}, preview ${thumb.status} from ${new URL(w.thumbs.large).host}`);
if (bad || !w.tags || file.status !== 200 || thumb.status !== 200) { note("error", `${bad} results under 4K or not safe for work`); process.exit(1); }
