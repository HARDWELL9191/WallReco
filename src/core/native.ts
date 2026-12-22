// The app's native side (Tauri). In a plain browser during development, src/dev/mock.ts stands in.

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Vec } from "./rank";

export type AiHardware = "auto" | "npu" | "gpu" | "cpu";

export interface Native {
  get(path: string, query: [string, string][], background: boolean): Promise<any>;
  aiVectors(items: [number, string][]): Promise<Map<number, Vec>>;
  aiAvailable(): Promise<{ npu: string | null; gpu: string | null; error: string | null }>;
  aiSetHardware(h: AiHardware): Promise<void>;
  aiStart(): Promise<{ backend: string; detail: string }>;
  download(id: string, url: string, dir: string | null): Promise<string>;
  setWallpaper(path: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
  defaultDir(): Promise<string>;
  filesExist(paths: string[]): Promise<boolean[]>;
  openFolder(dir: string | null): Promise<void>;
  pickFolder(): Promise<string | null>;
  openUrl(url: string): Promise<void>;
  fullscreen(on: boolean): Promise<void>;
  updateCheck(): Promise<{ version: string } | null>;
  updateInstall(): Promise<void>;
  stateLoad(): Promise<string | null>;
  stateSave(data: string): Promise<void>;
}

export const native: Native = {
  get: (path, query, background) => invoke("api_get", { path, query, background }),
  aiVectors: async (items) => new Map(Object.entries(await invoke<Record<string, number[]>>("ai_vectors", { items })).map(([k, v]) => [Number(k), v])),
  aiAvailable: () => invoke("ai_available"),
  aiSetHardware: (hardware) => invoke("ai_set_hardware", { hardware }),
  aiStart: () => invoke("ai_start"),
  download: (id, url, dir) => invoke("download", { id, url, dir }),
  deleteFile: (path) => invoke("delete_file", { path }),
  setWallpaper: (path) => invoke("set_wallpaper", { path }),
  defaultDir: () => invoke("default_dir"),
  filesExist: (paths) => invoke("files_exist", { paths }),
  openFolder: (dir) => invoke("open_folder", { dir }),
  pickFolder: () => open({ directory: true, title: "Where wallpapers are saved" }) as Promise<string | null>,
  openUrl: (url) => openUrl(url),
  fullscreen: (on) => getCurrentWindow().setFullscreen(on),
  updateCheck: () => invoke("update_check"),
  updateInstall: () => invoke("update_install"),
  stateLoad: () => invoke("state_load"),
  stateSave: (data) => invoke("state_save", { data }),
};
