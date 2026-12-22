// Two pages in one: the app, and the full-screen picture's own window (only on Windows).

import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "@fontsource-variable/inter";
import "./styles.css";

const layer = isTauri() ? getCurrentWindow().label === "layer" : import.meta.env.DEV && location.search === "?layer";
if (layer) document.documentElement.classList.add("layer");
void (layer ? import("./layer") : import("./start"));
