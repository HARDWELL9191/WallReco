// The maths behind the match %: how much a wallpaper looks like your favorites, and how much it looks
// like the categories you picked. The curves come from measuring the model on real Wallhaven pictures.

export type Vec = ArrayLike<number>;
export const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** What the app saw in a wallpaper. */
export interface Look { black: number; white: number; light: number; v: Vec | null }
/** Black enough for an OLED: a good part of its pixels off, and nothing big and bright. */
export const forOled = (l: Look) => l.black >= 0.4 && l.light <= 60;

/** Average brightness (0 to 255) where Dark ends and Light begins. Real wallpapers under it look dark, even with lightning or neon in them. */
const LIGHT_FROM = 100;
/** More dark than light overall, whatever the color: night skies, neon, dusk. */
export const isDark = (l: Look) => l.light <= LIGHT_FROM;
/** Bright, in any color, but not on a plain white background. */
export const isLight = (l: Look) => l.light > LIGHT_FROM && l.white < 0.3;
/** Dark leaves the black ones to OLED. Several at once: any of them. */
export type Shade = "oled" | "dark" | "light";
const SHADES: Record<Shade, (l: Look) => boolean> = { oled: forOled, dark: (l) => isDark(l) && !forOled(l), light: isLight };
export const shaded = (l: Look, any: Shade[]) => any.some((s) => SHADES[s](l));

/** Straight lines between measured points. */
const curve = (points: [number, number][]) => (x: number) => {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) if (x <= points[i][0]) { const [a, p] = points[i - 1], [b, q] = points[i]; return p + ((x - a) / (b - a)) * (q - p); }
  return points.at(-1)![1];
};
/** Two pictures, without what every wallpaper shares (see center): others sit around 0.1, ones of the same kind around 0.3. */
const alike = curve([[-0.12, 4], [0.03, 16], [0.12, 27], [0.2, 40], [0.3, 57], [0.42, 74], [0.55, 87], [0.7, 95], [0.9, 99]]);

/** All pictures look somewhat alike to the model. Taking the average wallpaper away leaves what sets one apart. */
export function center(v: Vec, average: Vec): Float32Array {
  const c = Float32Array.from(v, (x, i) => x - average[i]), n = Math.sqrt(dot(c, c)) || 1;
  return c.map((x) => x / n);
}
/** A picture and a category, over how well it fits categories in general: others sit around 0, its own around 0.05. */
const fits = curve([[-0.05, 4], [-0.01, 22], [0.02, 45], [0.05, 70], [0.075, 84], [0.11, 95], [0.14, 98]]);

/** Favorites and passed ones are centered; categories are as they come. */
export interface Taste { average: Vec; favorites: Vec[]; passed: Vec[]; interests: { id: string; v: Vec; kind?: string; shade?: Shade }[]; all: Vec[] }

/** 1 to 99. `category` is Wallhaven's own (anime, people…); `found` the categories whose search it came from. */
export function match(l: Look, t: Taste, category = "", found?: Set<string>): number | null {
  if (!l.v || (!t.favorites.length && !t.interests.length)) return null;
  const v = l.v, c = center(v, t.average), parts: number[] = [];
  if (t.favorites.length) {
    const near = t.favorites.map((f) => dot(c, f)).sort((a, b) => b - a).slice(0, 3);
    if (near[0] > 0.97) parts.push(99); // one of them, or as good as
    // The more favorites, the likelier that something is a bit like one of them by chance.
    else parts.push(alike(0.4 * near[0] + 0.6 * (near.reduce((a, b) => a + b, 0) / near.length) - 0.05 * Math.log2(t.favorites.length / 5)));
  }
  if (t.interests.length) {
    const usual = t.all.reduce((s, c) => s + dot(v, c), 0) / t.all.length;
    parts.push(Math.max(...t.interests.map((i) => {
      if (i.shade === "oled") return forOled(l) ? 55 + 40 * Math.min(1, l.black) : 8;
      if (i.shade === "dark") return isDark(l) ? 60 + 25 * (1 - l.light / LIGHT_FROM) : 8;
      if (i.shade === "light") return isLight(l) ? 60 + 25 * Math.min(1, (l.light - LIGHT_FROM) / 85) : 8;
      let m = dot(v, i.v) - usual;
      // Wallhaven says it's this kind, or lists it under this category: it is in it, the picture says how much.
      if (i.kind ? i.kind === category : found?.has(i.id)) m = Math.max(m + 0.01, 0.025);
      return fits(m);
    })));
  }
  const best = Math.max(...parts);
  let p = parts.length === 1 ? best : 0.75 * best + 0.25 * Math.min(...parts);
  if (t.passed.length) p -= 110 * Math.max(0, Math.max(...t.passed.map((d) => dot(c, d))) - 0.45);
  return Math.round(Math.max(1, Math.min(99, p)));
}

/** Best first, but not ten of the same thing in a row. */
export function mix<T extends { score: number; from: string }>(items: T[]): T[] {
  const left = [...items].sort((a, b) => b.score - a.score), out: T[] = [];
  while (left.length) {
    const recent = out.slice(-5).map((x) => x.from);
    let best = 0, bestScore = -Infinity;
    left.forEach((x, i) => { const s = x.score - 4 * recent.filter((f) => f === x.from).length; if (s > bestScore) { best = i; bestScore = s; } });
    out.push(...left.splice(best, 1));
  }
  return out;
}

/** A saved category vector (signed bytes in base64), back to unit length. */
export function unpack(text: string): Float32Array {
  const raw = atob(text), v = Float32Array.from(raw, (c) => (c.charCodeAt(0) << 24) >> 24);
  const n = Math.sqrt(dot(v, v)) || 1;
  return v.map((x) => x / n);
}
