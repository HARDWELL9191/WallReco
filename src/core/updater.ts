// Updates, as in JellyReco: looks shortly after start and every 6 hours, says so when there's a newer
// build, and one click installs it and restarts the app.

import { native } from "./native";
import { message, store } from "./store";

type State = "idle" | "checking" | "current" | "found" | "installing";

class Updater {
  state: State = "idle";
  version = "";
  progress: number | null = null;
  error: string | null = null;

  #set(state: State) { this.state = state; store.notify(); }

  /** `quiet`: the look in the background, which says nothing when it fails. */
  async check(quiet = false) {
    if (this.state === "checking" || this.state === "installing") return;
    const before = this.state;
    this.error = null;
    if (!quiet) this.#set("checking");
    try {
      const found = await native.updateCheck();
      const news = found && found.version !== this.version;
      this.version = found?.version ?? "";
      this.#set(found ? "found" : quiet ? "idle" : "current");
      if (quiet && news) store.toast(`WallReco ${found.version} is out`, "info", { label: "Update", run: () => void this.install() }, 15_000);
    } catch (e) {
      if (!quiet) { this.error = message(e); this.#set(before === "found" ? "found" : "idle"); }
    }
  }
  async install() {
    if (this.state === "installing") return;
    this.error = this.progress = null;
    this.#set("installing");
    try { await native.updateInstall(); }
    catch (e) { this.error = message(e); this.#set("found"); store.toast(this.error, "error"); }
  }
  moved(got: number, total: number) { this.progress = total ? got / total : null; store.notify(); }

  watch() {
    setTimeout(() => void this.check(true), 8000);
    setInterval(() => void this.check(true), 6 * 3600_000);
  }
}
export const updater = new Updater();
