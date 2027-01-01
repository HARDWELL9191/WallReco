// What each category looks like, in words, for tools/category_vectors.py.
import { CATEGORIES } from "../src/core/categories.ts";
const same = (a: string, b?: string) => !b || a.toLowerCase() === b.toLowerCase();
console.log(JSON.stringify(Object.fromEntries(CATEGORIES.map((c) => {
  const what = same(c.name, c.q) ? c.name : `${c.name}, ${c.q}`;
  const how = c.kind === "anime" ? "an anime drawing of" : c.kind === "general" ? "a photo of" : "a wallpaper of";
  return [c.id, c.id === "anime" ? ["an anime drawing", "anime artwork", "a drawing of an anime character"] : c.id === "people" ? ["a photo of a person", "a portrait of a woman", "a photo of a man"] : [`${how} ${what}`, `${what} wallpaper`, what]];
}))));
