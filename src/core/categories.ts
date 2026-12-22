// The category menu. Wallhaven itself only has General, Anime and People; the rest are tag searches
// on top of that. tools/live_check.ts asks Wallhaven how many 4K wallpapers each one has.

import type { Kind } from "./wallhaven.ts";

export interface Category { id: string; name: string; group: string; icon: string; tint: string; q?: string; kind?: Kind; color?: string }

const g = (group: string, icon: string, tint: string, kind: Kind | undefined, list: (string | [name: string, q: string, more?: Partial<Category>])[]): Category[] =>
  list.map((x) => {
    const [name, q, more] = typeof x === "string" ? [x, x.toLowerCase()] : x;
    return { id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), name, group, icon, tint, q: q || undefined, kind, ...more };
  });

export const CATEGORIES: Category[] = [
  ...g("Popular", "sparkles", "#fa739e", undefined, [
    ["Anime", "", { kind: "anime" }], ["OLED", "black background", { color: "000000", icon: "moon", tint: "#2a2b36" }], ["Nature", "nature", { kind: "general", icon: "leaf", tint: "#2fa866" }],
    ["Cars", "car", { kind: "general", icon: "car", tint: "#e0393b" }], ["Space", "space", { kind: "general", icon: "planet", tint: "#5e5ce6" }], ["Games", "video games", { icon: "gamepad", tint: "#2a93c9" }],
    ["Cities", "cityscape", { kind: "general", icon: "city", tint: "#e08a1e" }], ["Minimal", "minimalism", { icon: "circle", tint: "#7f8ca5" }], ["People", "", { kind: "people", icon: "person", tint: "#c2703d" }],
  ]),
  ...g("Nature", "leaf", "#2fa866", "general", [
    ["Mountains", "mountains", { icon: "mountain", tint: "#4d8fc4" }], ["Forest", "forest", { tint: "#2c7a4b" }], ["Ocean", "sea", { icon: "wave", tint: "#1aa3cf" }], ["Beach", "beach", { icon: "wave", tint: "#e0a94a" }],
    ["Lakes", "lake", { icon: "wave", tint: "#3c86a8" }], ["Waterfalls", "waterfall", { icon: "wave", tint: "#3aa39b" }], ["Sunset", "sunset", { icon: "sun", tint: "#ff7a45" }], ["Sunrise", "sunrise", { icon: "sun", tint: "#ffb04a" }],
    ["Night sky", "night sky", { icon: "moon", tint: "#3a3f8f" }], ["Aurora", "aurorae", { icon: "sparkles", tint: "#1fb58f" }], ["Clouds", "clouds", { icon: "cloud", tint: "#7fa3c9" }], ["Snow", "snow", { icon: "cloud", tint: "#8fb4d6" }],
    ["Winter", "winter", { icon: "cloud", tint: "#6f97c2" }], ["Autumn", "fall", { tint: "#cf6a28" }], ["Desert", "desert", { icon: "sun", tint: "#d39a52" }], ["Rain", "rain", { icon: "cloud", tint: "#54708f" }],
    ["Storms", "storm", { icon: "zap", tint: "#4f5a80" }], ["Flowers", "flowers", { icon: "flower", tint: "#e0609a" }], ["Islands", "island", { icon: "wave", tint: "#22a7a0" }], ["Volcanoes", "volcano", { icon: "flame", tint: "#c43d24" }],
  ]),
  ...g("Anime and art", "palette", "#ff6482", undefined, [
    ["Anime landscapes", "landscape", { kind: "anime", icon: "mountain", tint: "#e0699f" }], ["Anime cities", "city", { kind: "anime", icon: "city", tint: "#a35fd6" }], ["Studio Ghibli", "Studio Ghibli", { kind: "anime", icon: "leaf", tint: "#5aa36b" }],
    ["One Piece", "One Piece", { kind: "anime", icon: "sparkles", tint: "#d9553f" }], ["Naruto", "Naruto", { kind: "anime", icon: "sparkles", tint: "#ed8b2f" }], ["Demon Slayer", "Kimetsu no Yaiba", { kind: "anime", icon: "sparkles", tint: "#3f8f86" }],
    ["Attack on Titan", "Shingeki no Kyojin", { kind: "anime", icon: "sparkles", tint: "#7d6a55" }], ["Jujutsu Kaisen", "Jujutsu Kaisen", { kind: "anime", icon: "sparkles", tint: "#5b5fc7" }],
    "Digital art", ["Fantasy", "fantasy art", { icon: "wand", tint: "#7d5cff" }], ["Dragons", "dragon", { icon: "flame", tint: "#b8433a" }], ["Concept art", "concept art", { tint: "#c98455" }], ["Pixel art", "pixel art", { icon: "grid", tint: "#4fae6c" }],
    ["Paintings", "painting", { tint: "#b9854a" }], ["Illustration", "illustration", { tint: "#e2708a" }], ["Low poly", "low poly", { icon: "diamond", tint: "#38a4b8" }],
  ]),
  ...g("Look and feel", "layers", "#bf5af2", undefined, [
    "Abstract", ["Dark", "dark", { icon: "moon", tint: "#33343f" }], ["Neon", "neon", { icon: "zap", tint: "#e0359c" }], ["Cyberpunk", "cyberpunk", { icon: "zap", tint: "#c02bb0" }], ["Synthwave", "synthwave", { icon: "sun", tint: "#a044e0" }],
    ["Vaporwave", "vaporwave", { icon: "sun", tint: "#e07ad0" }], ["Gradients", "gradient", { icon: "circle", tint: "#6a78f0" }], ["Black and white", "monochrome", { icon: "circle", tint: "#6b6b72" }], ["Colorful", "colorful", { icon: "palette", tint: "#f0803c" }],
    ["Geometric", "geometry", { icon: "diamond", tint: "#4b8fe0" }], ["Patterns", "pattern", { icon: "grid", tint: "#8a6fd0" }], ["3D", "3D", { icon: "diamond", tint: "#4aa0a8" }], ["Fractals", "fractal", { tint: "#9b4fd0" }], ["Macro", "macro", { icon: "eye", tint: "#58a05a" }],
  ]),
  ...g("Sci-fi and space", "rocket", "#0a84ff", undefined, [
    ["Sci-fi", "science fiction"], ["Planets", "planet", { icon: "planet", tint: "#8a5fd0" }], ["Galaxies", "galaxy", { icon: "planet", tint: "#5a48b8" }], ["Nebulae", "nebula", { icon: "planet", tint: "#b04fa8" }], ["Moon", "Moon", { icon: "moon", tint: "#5d6478" }],
    ["Spaceships", "spaceship"], ["Astronauts", "astronaut", { tint: "#6d8296" }], ["Robots", "robot", { icon: "chip", tint: "#4a90a4" }], ["Futuristic", "futuristic", { tint: "#3f6fd8" }],
  ]),
  ...g("Cars and machines", "car", "#e0393b", "general", [
    ["Supercars", "supercars"], "Porsche", "BMW", "Ferrari", "Lamborghini", ["Mercedes", "Mercedes-Benz", { tint: "#7a8494" }], "Audi", ["Nissan", "Nissan", { tint: "#8b919c" }], "Toyota", ["Classic cars", "vintage car", { tint: "#a8763e" }],
    ["Motorcycles", "motorcycle", { tint: "#b5532f" }], ["Formula 1", "Formula 1", { tint: "#d6302e" }], ["Aircraft", "aircraft", { icon: "rocket", tint: "#5c89b8" }], ["Trains", "train", { tint: "#6b7f5e" }], ["Ships", "ship", { icon: "wave", tint: "#3d7396" }],
  ]),
  ...g("Games", "gamepad", "#2a93c9", undefined, [
    ["Cyberpunk 2077", "Cyberpunk 2077", { tint: "#d9b51f" }], ["The Witcher", "The Witcher", { tint: "#9a5b4a" }], ["Elden Ring", "Elden Ring", { tint: "#b8923f" }], ["Genshin Impact", "Genshin Impact", { tint: "#5fa8d8" }], ["Red Dead Redemption", "Red Dead Redemption", { tint: "#b23428" }],
    ["Grand Theft Auto", "Grand Theft Auto", { tint: "#d066a6" }], ["The Last of Us", "The Last of Us", { tint: "#5d7a55" }], ["Zelda", "The Legend of Zelda", { tint: "#3f9a6d" }], ["Minecraft", "Minecraft", { tint: "#5d9b45" }], ["League of Legends", "League of Legends", { tint: "#3b7fa6" }],
  ]),
  ...g("Places", "city", "#e08a1e", "general", [
    ["Architecture", "architecture"], ["Japan", "Japan", { tint: "#d04a5a" }], ["Tokyo", "Tokyo", { tint: "#a04fc0" }], ["New York", "New York City", { tint: "#5377a8" }], ["Night cities", "city lights", { tint: "#4a4fa8" }], ["Streets", "street", { tint: "#8a7560" }],
    ["Bridges", "bridge", { tint: "#6f86a0" }], ["Castles", "castle", { tint: "#857055" }], ["Interiors", "interior", { icon: "home", tint: "#a8845c" }], ["Ruins", "ruins", { tint: "#8f8460" }],
  ]),
  ...g("Animals and more", "paw", "#b98146", "general", [
    "Animals", ["Cats", "cats"], ["Dogs", "dog"], ["Wolves", "wolf", { tint: "#6d7889" }], ["Big cats", "big cats", { tint: "#d0862f" }], ["Birds", "birds", { tint: "#4aa3b0" }], ["Underwater", "underwater", { icon: "wave", tint: "#1f86b8" }], ["Horses", "horse", { tint: "#8f5f3f" }],
    ["Technology", "technology", { icon: "chip", tint: "#4b7fc0" }], ["Music", "music", { icon: "music", tint: "#c0508f" }], ["Food", "food", { icon: "flame", tint: "#d0703c" }], ["Sports", "sport", { icon: "activity", tint: "#3fa35f" }], ["Movies", "movies", { icon: "film", tint: "#a83f4a" }],
  ]),
];
export const GROUPS = [...new Set(CATEGORIES.map((c) => c.group))];
export const categoryById = (id: string) => CATEGORIES.find((c) => c.id === id);
