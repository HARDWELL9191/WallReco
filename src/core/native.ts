// The app's native side (Tauri). In a plain browser during development, src/dev/mock.ts stands in.

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";

export interface Native {
  get(path: string, query: [string, string][]): Promise<any>;
  download(id: string, url: string, dir: string | null): Promise<string>;
  setWallpaper(path: string): Promise<void>;
  defaultDir(): Promise<string>;
  filesExist(paths: string[]): Promise<boolean[]>;
  openFolder(dir: string | null): Promise<void>;
  pickFolder(): Promise<string | null>;
  openUrl(url: string): Promise<void>;
  fullscreen(on: boolean): Promise<void>;
  stateLoad(): Promise<string | null>;
  stateSave(data: string): Promise<void>;
}

export const native: Native = {
  get: (path, query) => invoke("api_get", { path, query }),
  download: (id, url, dir) => invoke("download", { id, url, dir }),
  setWallpaper: (path) => invoke("set_wallpaper", { path }),
  defaultDir: () => invoke("default_dir"),
  filesExist: (paths) => invoke("files_exist", { paths }),
  openFolder: (dir) => invoke("open_folder", { dir }),
  pickFolder: () => open({ directory: true, title: "Where wallpapers are saved" }) as Promise<string | null>,
  openUrl: (url) => openUrl(url),
  fullscreen: (on) => getCurrentWindow().setFullscreen(on),
  stateLoad: () => invoke("state_load"),
  stateSave: (data) => invoke("state_save", { data }),
};
