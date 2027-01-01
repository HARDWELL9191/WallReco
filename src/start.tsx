import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { native, type SwitchStatus } from "./core/native";
import { store } from "./core/store";
import { syncer } from "./core/sync";
import { updater } from "./core/updater";
import { setGet } from "./core/wallhaven";
import { App, Guard } from "./ui/app";

// Windows (WebView2) and Linux (WebKitGTK) differ in the font and in the glass's lens.
document.documentElement.classList.add(/Windows/.test(navigator.userAgent) ? "platform-windows" : "platform-linux");

if (isTauri()) {
  void listen<{ id: string; got: number; total: number }>("download", (e) => store.progress(e.payload.id, e.payload.got, e.payload.total));
  void listen<{ got: number; total: number }>("update", (e) => updater.moved(e.payload.got, e.payload.total));
  void listen<SwitchStatus>("switched", (e) => store.switched(e.payload));
  // The window's gone from view: save, then say it can really go.
  void listen("closing", async () => { await store.flush(); await syncer.finish().catch(() => {}); await store.flush(); void native.closed(); });
  // No browser menu over the app (text fields keep theirs).
  window.addEventListener("contextmenu", (e) => { if (!(e.target as HTMLElement).closest("input")) e.preventDefault(); });
} else if (import.meta.env.DEV) {
  Object.assign(native, (await import("./dev/mock")).mock);
}
setGet(native.get);

// Light follows the pointer on glass you can press.
window.addEventListener("pointermove", (e) => {
  const el = (e.target as Element).closest?.<HTMLElement>(".glass-button, .round-button, .segmented button");
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.setProperty("--mx", `${e.clientX - r.left}px`);
  el.style.setProperty("--my", `${e.clientY - r.top}px`);
}, { passive: true });

// (On Linux not every desktop can: the first try says so.)
store.layered = isTauri() || import.meta.env.DEV && location.search === "?windows";
await store.load();
void native.aiSetHardware(store.settings.aiHardware).catch(() => {});
createRoot(document.getElementById("root")!).render(<Guard><App /></Guard>);
updater.watch();
void syncer.begin();
