// The category menu. Wallhaven itself only has General, Anime and People; the rest are tag searches
// on top of that. tools/live_check.ts asks Wallhaven how many 4K wallpapers each one has.

import type { Shade } from "./rank.ts";
import type { Kind, Query } from "./wallhaven.ts";

export interface Category { id: string; name: string; group: string; icon: string; q?: string; kind?: Kind; color?: string; /** Checked by its pixels, not tags. */ shade?: Shade }

const g = (group: string, icon: string, kind: Kind | undefined, list: (string | [name: string, q: string, more?: Partial<Category>])[]): Category[] =>
  list.map((x) => {
    const [name, q, more] = typeof x === "string" ? [x, x.toLowerCase()] : x;
    return { id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, group, icon, q: q || undefined, kind, ...more };
  });

export const CATEGORIES: Category[] = [
  ...g("Popular", "sparkles", undefined, [
    ["Anime", "", { kind: "anime" }], ["OLED", "black background", { color: "000000", shade: "oled", icon: "moon" }], ["Dark", "", { shade: "dark", icon: "night" }], ["Light", "", { shade: "light", icon: "sun" }], ["Nature", "nature", { kind: "general", icon: "leaf" }],
    ["Cars", "car", { kind: "general", icon: "car" }], ["Space", "space", { kind: "general", icon: "planet" }], ["Games", "video games", { icon: "gamepad" }],
    ["Cities", "cityscape", { kind: "general", icon: "city" }], ["Minimal", "minimalism", { icon: "circle" }], ["People", "", { kind: "people", icon: "person" }],
  ]),
  ...g("Nature", "leaf", "general", [
    ["Mountains", "mountains", { icon: "mountain" }], ["Forest", "forest"], ["Ocean", "sea", { icon: "wave" }], ["Beach", "beach", { icon: "wave" }],
    ["Lakes", "lake", { icon: "wave" }], ["Waterfalls", "waterfall", { icon: "wave" }], ["Sunset", "sunset", { icon: "sun" }], ["Sunrise", "sunrise", { icon: "sun" }],
    ["Night sky", "night sky", { icon: "moon" }], ["Aurora", "aurorae", { icon: "sparkles" }], ["Clouds", "clouds", { icon: "cloud" }], ["Snow", "snow", { icon: "cloud" }],
    ["Winter", "winter", { icon: "cloud" }], ["Autumn", "fall"], ["Desert", "desert", { icon: "sun" }], ["Rain", "rain", { icon: "cloud" }],
    ["Storms", "storm", { icon: "zap" }], ["Flowers", "flowers", { icon: "flower" }], ["Islands", "island", { icon: "wave" }], ["Volcanoes", "volcano", { icon: "flame" }],
  ]),
  ...g("Anime and art", "palette", undefined, [
    ["Anime landscapes", "landscape", { kind: "anime", icon: "mountain" }], ["Anime cities", "city", { kind: "anime", icon: "city" }], ["Studio Ghibli", "Studio Ghibli", { kind: "anime", icon: "leaf" }],
    ["One Piece", "One Piece", { kind: "anime", icon: "sparkles" }], ["Naruto", "Naruto", { kind: "anime", icon: "sparkles" }], ["Demon Slayer", "Kimetsu no Yaiba", { kind: "anime", icon: "sparkles" }],
    ["Attack on Titan", "Shingeki no Kyojin", { kind: "anime", icon: "sparkles" }], ["Jujutsu Kaisen", "Jujutsu Kaisen", { kind: "anime", icon: "sparkles" }],
    "Digital art", ["Fantasy", "fantasy art", { icon: "wand" }], ["Dragons", "dragon", { icon: "flame" }], ["Concept art", "concept art"], ["Pixel art", "pixel art", { icon: "grid" }],
    ["Paintings", "painting"], ["Illustration", "illustration"], ["Low poly", "low poly", { icon: "diamond" }],
  ]),
  ...g("Look and feel", "layers", undefined, [
    "Abstract", ["Neon", "neon", { icon: "zap" }], ["Cyberpunk", "cyberpunk", { icon: "zap" }], ["Synthwave", "synthwave", { icon: "sun" }],
    ["Vaporwave", "vaporwave", { icon: "sun" }], ["Gradients", "gradient", { icon: "circle" }], ["Black and white", "monochrome", { icon: "circle" }], ["Colorful", "colorful", { icon: "palette" }],
    ["Geometric", "geometry", { icon: "diamond" }], ["Patterns", "pattern", { icon: "grid" }], ["3D", "3D", { icon: "diamond" }], ["Fractals", "fractal"], ["Macro", "macro", { icon: "eye" }],
  ]),
  ...g("Sci-fi and space", "rocket", undefined, [
    ["Sci-fi", "science fiction"], ["Planets", "planet", { icon: "planet" }], ["Galaxies", "galaxy", { icon: "planet" }], ["Nebulae", "nebula", { icon: "planet" }], ["Moon", "Moon", { icon: "moon" }],
    ["Spaceships", "spaceship"], ["Astronauts", "astronaut"], ["Robots", "robot", { icon: "chip" }], ["Futuristic", "futuristic"],
  ]),
  ...g("Cars and machines", "car", "general", [
    ["Supercars", "supercars"], "Porsche", "BMW", "Ferrari", "Lamborghini", ["Mercedes", "Mercedes-Benz"], "Audi", ["Nissan", "Nissan"], "Toyota", ["Classic cars", "vintage car"],
    ["Motorcycles", "motorcycle"], ["Formula 1", "Formula 1"], ["Aircraft", "aircraft", { icon: "rocket" }], ["Trains", "train"], ["Ships", "ship", { icon: "wave" }],
  ]),
  ...g("Games", "gamepad", undefined, [
    ["Cyberpunk 2077", "Cyberpunk 2077"], ["The Witcher", "The Witcher"], ["Elden Ring", "Elden Ring"], ["Genshin Impact", "Genshin Impact"], ["Red Dead Redemption", "Red Dead Redemption"],
    ["Grand Theft Auto", "Grand Theft Auto"], ["The Last of Us", "The Last of Us"], ["Zelda", "The Legend of Zelda"], ["Minecraft", "Minecraft"], ["League of Legends", "League of Legends"],
  ]),
  ...g("Places", "city", "general", [
    ["Architecture", "architecture"], ["Japan", "Japan"], ["Tokyo", "Tokyo"], ["New York", "New York City"], ["Night cities", "city lights"], ["Streets", "street"],
    ["Bridges", "bridge"], ["Castles", "castle"], ["Interiors", "interior", { icon: "home" }], ["Ruins", "ruins"],
  ]),
  ...g("Animals and more", "paw", "general", [
    "Animals", ["Cats", "cats"], ["Dogs", "dog"], ["Wolves", "wolf"], ["Big cats", "big cats"], ["Birds", "birds"], ["Underwater", "underwater", { icon: "wave" }], ["Horses", "horse"],
    ["Technology", "technology", { icon: "chip" }], ["Music", "music", { icon: "music" }], ["Food", "food", { icon: "flame" }], ["Sports", "sport", { icon: "activity" }], ["Movies", "movies", { icon: "film" }],
  ]),
];
export const GROUPS = [...new Set(CATEGORIES.map((c) => c.group))];
export const categoryById = (id: string) => CATEGORIES.find((c) => c.id === id);

/** Several categories at once: wallpapers that are all of them (Anime + OLED: anime on black). */
export function combine(ids: string[], text = ""): Pick<Query, "q" | "kinds" | "color" | "shade"> {
  const all = ids.flatMap((id) => categoryById(id) ?? []);
  const shade = [...new Set(all.flatMap((c) => c.shade ?? []))];
  // OLED with Dark or Light means either, so OLED's tag mustn't narrow it.
  const list = shade.length > 1 ? all.filter((c) => !c.shade) : all;
  // Wallhaven takes every word as "must have", so tags are simply put together, each word once.
  const words = [text.trim(), ...list.map((c) => c.q ?? "")].join(" ").split(/\s+/).filter(Boolean);
  const q = words.filter((w, i) => words.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i).join(" ");
  // Anime and People decide the kind. General only holds when every category asks for it.
  const said = new Set(list.map((c) => c.kind));
  const strong = [...said].filter((k): k is Kind => k === "anime" || k === "people");
  const kinds = strong.length ? strong : said.size === 1 && said.has("general") ? ["general" as Kind] : undefined;
  return { q: q || undefined, kinds, color: list.find((c) => c.color)?.color, shade: shade.length ? shade : undefined };
}
