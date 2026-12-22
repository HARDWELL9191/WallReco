// The categories in the sidebar and on Explore. Wallhaven itself only has General, Anime and
// People; the rest are tag searches on top of that.

import type { Kind } from "./wallhaven.ts";

export interface Category { id: string; name: string; icon: string; q?: string; kind?: Kind; color?: string; tint: [string, string]; pinned?: boolean }

export const CATEGORIES: Category[] = [
  { id: "anime", name: "Anime", icon: "sparkles", kind: "anime", tint: ["#fa739e", "#8e6bff"], pinned: true },
  { id: "oled", name: "OLED", icon: "moon", q: "black background", color: "000000", tint: ["#23242c", "#050506"], pinned: true },
  { id: "nature", name: "Nature", icon: "leaf", q: "nature", kind: "general", tint: ["#34c759", "#0f6b5c"], pinned: true },
  { id: "cars", name: "Cars", icon: "car", q: "car", kind: "general", tint: ["#ff453a", "#7a1430"], pinned: true },
  { id: "space", name: "Space", icon: "planet", q: "space", kind: "general", tint: ["#5e5ce6", "#1b1040"], pinned: true },
  { id: "cities", name: "Cities", icon: "city", q: "cityscape", kind: "general", tint: ["#ff9f0a", "#5a3a8c"], pinned: true },
  { id: "games", name: "Games", icon: "gamepad", q: "video games", tint: ["#30b0c7", "#2440a0"], pinned: true },
  { id: "minimal", name: "Minimal", icon: "circle", q: "minimalism", tint: ["#8e9bb3", "#3d4a63"], pinned: true },
  { id: "abstract", name: "Abstract", icon: "layers", q: "abstract", kind: "general", tint: ["#bf5af2", "#ff375f"] },
  { id: "cyberpunk", name: "Cyberpunk", icon: "zap", q: "cyberpunk", tint: ["#ff2d92", "#00a0c8"] },
  { id: "fantasy", name: "Fantasy", icon: "wand", q: "fantasy art", tint: ["#7d5cff", "#146c78"] },
  { id: "scifi", name: "Sci-fi", icon: "rocket", q: "science fiction", tint: ["#0a84ff", "#14284f"] },
  { id: "mountains", name: "Mountains", icon: "mountain", q: "mountains", kind: "general", tint: ["#64a8d8", "#3a4a6b"] },
  { id: "ocean", name: "Ocean", icon: "wave", q: "sea", kind: "general", tint: ["#32c5e9", "#0b4a8f"] },
  { id: "animals", name: "Animals", icon: "paw", q: "animals", kind: "general", tint: ["#d9a05b", "#6b3f1d"] },
  { id: "digital", name: "Digital art", icon: "palette", q: "digital art", tint: ["#ff6482", "#ff9f0a"] },
];
export const categoryById = (id: string) => CATEGORIES.find((c) => c.id === id);
