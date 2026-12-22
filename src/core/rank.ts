// The maths behind the match %: how much a wallpaper looks like your favorites, and how much it looks
// like the categories you picked. The curves come from measuring the model on real Wallhaven pictures.

export type Vec = ArrayLike<number>;
export const dot = (a: Vec, b: Vec) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };

/** What the app saw in a wallpaper. */
export interface Look { black: number; light: number; v: Vec | null }
/** Black enough for an OLED: a good part of its pixels off, and nothing big and bright. */
export const forOled = (l: Look) => l.black >= 0.4 && l.light <= 60;

/** Straight lines between measured points. */
const curve = (points: [number, number][]) => (x: number) => {
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) if (x <= points[i][0]) { const [a, p] = points[i - 1], [b, q] = points[i]; return p + ((x - a) / (b - a)) * (q - p); }
  return points.at(-1)![1];
};
/** Two pictures: unrelated ones sit around 0.49, the closest of hundreds around 0.8. */
const alike = curve([[0.3, 3], [0.49, 25], [0.6, 48], [0.7, 68], [0.8, 85], [0.88, 94], [0.96, 99]]);
/** A picture and a category, over how well it fits categories in general: others sit around 0, its own around 0.05. */
const fits = curve([[-0.05, 4], [-0.01, 22], [0.02, 45], [0.05, 70], [0.075, 84], [0.11, 95], [0.14, 98]]);

export interface Taste { favorites: Vec[]; passed: Vec[]; interests: { id: string; v: Vec; kind?: string; oled?: boolean }[]; all: Vec[] }

/** 1 to 99. `category` is Wallhaven's own (anime, people…); `found` the categories whose search it came from. */
export function match(l: Look, t: Taste, category = "", found?: Set<string>): number | null {
  if (!l.v || (!t.favorites.length && !t.interests.length)) return null;
  const v = l.v, parts: number[] = [];
  if (t.favorites.length) {
    const near = t.favorites.map((f) => dot(v, f)).sort((a, b) => b - a).slice(0, 3);
    parts.push(0.75 * alike(near[0]) + 0.25 * alike(near.reduce((a, b) => a + b, 0) / near.length));
  }
  if (t.interests.length) {
    const usual = t.all.reduce((s, c) => s + dot(v, c), 0) / t.all.length;
    parts.push(Math.max(...t.interests.map((i) => {
      if (i.oled) return forOled(l) ? 55 + 40 * Math.min(1, l.black) : 8;
      let m = dot(v, i.v) - usual;
      // Wallhaven says it's this kind, or lists it under this category: it is in it, the picture says how much.
      if (i.kind ? i.kind === category : found?.has(i.id)) m = Math.max(m + 0.01, 0.025);
      return fits(m);
    })));
  }
  const best = Math.max(...parts);
  let p = parts.length === 1 ? best : 0.75 * best + 0.25 * Math.min(...parts);
  if (t.passed.length) p -= 180 * Math.max(0, Math.max(...t.passed.map((d) => dot(v, d))) - 0.72);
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
