// The app's native side (Tauri). In a plain browser during development, src/dev/mock.ts stands in.

import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Look } from "./rank";

export type AiHardware = "auto" | "npu" | "gpu" | "cpu";

/** `current`: the wallpaper on the desktop. `next_at`: when it changes by itself (null: that's off). */
export interface SwitchStatus { current: string | null; next_at: number | null; error: string | null }

export interface Native {
  get(path: string, query: [string, string][], background: boolean): Promise<any>;
  aiLook(items: [id: string, preview: string][]): Promise<Record<string, Look>>;
  syncWho(): Promise<string | null>;
  syncStart(): Promise<{ code: string; url: string; device: string; interval: number }>;
  syncFinish(device: string): Promise<string | null>;
  syncPull(): Promise<string>;
  syncPush(data: string): Promise<void>;
  syncOut(): Promise<void>;
  aiAvailable(): Promise<{ npu: string | null; gpu: string | null; error: string | null }>;
  aiSetHardware(h: AiHardware): Promise<void>;
  aiStart(): Promise<{ backend: string; detail: string }>;
  download(id: string, url: string, dir: string | null): Promise<string>;
  setWallpaper(id: string, path: string): Promise<void>;
  switchStatus(): Promise<SwitchStatus>;
  /** False: no other favorite to change to. */
  switchNow(): Promise<boolean>;
  startupGet(): Promise<boolean>;
  startupSet(on: boolean): Promise<void>;
  closed(): Promise<void>;
  deleteFile(path: string): Promise<void>;
  defaultDir(): Promise<string>;
  filesExist(paths: string[]): Promise<boolean[]>;
  openFolder(dir: string | null): Promise<void>;
  pickFolder(): Promise<string | null>;
  openUrl(url: string): Promise<void>;
  /** Going there: where the page was on the screen, in screen pixels. */
  fullscreen(on: boolean): Promise<[number, number] | null>;
  /** The page has its normal size and looks right again. */
  fullscreenDone(): Promise<void>;
  updateCheck(): Promise<{ version: string } | null>;
  updateInstall(): Promise<void>;
  stateLoad(): Promise<string | null>;
  stateSave(data: string): Promise<void>;
}

export const native: Native = {
  get: (path, query, background) => invoke("api_get", { path, query, background }),
  aiLook: (items) => invoke("ai_look", { items }),
  syncWho: () => invoke("sync_who"),
  syncStart: () => invoke("sync_start"),
  syncFinish: (device) => invoke("sync_finish", { device }),
  syncPull: () => invoke("sync_pull"),
  syncPush: (data) => invoke("sync_push", { data }),
  syncOut: () => invoke("sync_out"),
  aiAvailable: () => invoke("ai_available"),
  aiSetHardware: (hardware) => invoke("ai_set_hardware", { hardware }),
  aiStart: () => invoke("ai_start"),
  download: (id, url, dir) => invoke("download", { id, url, dir }),
  deleteFile: (path) => invoke("delete_file", { path }),
  setWallpaper: (id, path) => invoke("set_wallpaper", { id, path }),
  switchStatus: () => invoke("switch_status"),
  switchNow: () => invoke("switch_now"),
  startupGet: () => invoke("startup_get"),
  startupSet: (on) => invoke("startup_set", { on }),
  closed: () => invoke("closed"),
  defaultDir: () => invoke("default_dir"),
  filesExist: (paths) => invoke("files_exist", { paths }),
  openFolder: (dir) => invoke("open_folder", { dir }),
  pickFolder: () => open({ directory: true, title: "Where wallpapers are saved" }) as Promise<string | null>,
  openUrl: (url) => openUrl(url),
  fullscreen: (on) => invoke("full_screen", { on }),
  fullscreenDone: () => invoke("full_screen_done"),
  updateCheck: () => invoke("update_check"),
  updateInstall: () => invoke("update_install"),
  stateLoad: () => invoke("state_load"),
  stateSave: (data) => invoke("state_save", { data }),
};
