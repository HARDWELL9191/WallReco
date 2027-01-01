// Keeps favorites, Not for me and picked categories the same on every PC signed in to the same GitHub
// account: reads the shared copy, merges, writes back only if something's new.

import { merge, read, same } from "./merge";
import { native } from "./native";
import { message, store } from "./store";

class Syncer {
  login: string | null = null;
  /** The code to type on GitHub while signing in. */
  code: { code: string; url: string } | null = null;
  busy = false;
  /** Asking GitHub for a code. */
  starting = false;
  /** Looked up whether this PC is signed in. */
  known = false;
  last = 0;
  error: string | null = null;
  #timer = 0;
  #waiting = false;
  #again = false;
  #attempt = 0;

  async begin() {
    // (A locked keyring asks for its password first: the first start doesn't wait for that.)
    const slow = setTimeout(() => { this.known = true; store.notify(); }, 3000);
    this.login = await native.syncWho().catch(() => null);
    clearTimeout(slow);
    this.known = true;
    store.notify();
    store.onChange = () => this.soon(2500);
    if (this.login) void this.now();
    setInterval(() => { if (this.login) void this.now(); }, 5 * 60_000);
    window.addEventListener("focus", () => { if (this.login && Date.now() - this.last > 60_000) void this.now(); });
  }
  /** Before the window closes: sends what hasn't gone out yet. */
  async finish() {
    if (!this.login) return;
    // One that's under way gets to finish (the window waits a few seconds at most).
    for (let i = 0; this.busy && i < 60; i++) await new Promise((r) => setTimeout(r, 100));
    clearTimeout(this.#timer);
    if (this.#waiting || this.#again) { this.#again = false; await this.now(); }
  }
  soon(ms: number) { if (!this.login) return; clearTimeout(this.#timer); this.#waiting = true; this.#timer = window.setTimeout(() => void this.now(), ms); }

  async now() {
    if (this.busy) { this.#again = true; return; }
    this.busy = true;
    this.#waiting = false;
    store.notify();
    try {
      const there = read(await native.syncPull());
      const both = merge(there, store.shared());
      store.take(both);
      if (!same(both, there)) await native.syncPush(JSON.stringify(both));
      this.last = Date.now();
      this.error = null;
    } catch (e) {
      this.error = message(e);
      if (this.error.startsWith("GitHub signed this PC out")) { this.login = null; void native.syncOut().catch(() => {}); }
    }
    this.busy = false;
    store.notify();
    if (this.#again) { this.#again = false; this.soon(500); }
  }

  async signIn() {
    const mine = ++this.#attempt;
    this.error = null;
    this.starting = true;
    store.notify();
    try {
      const c = await native.syncStart().finally(() => { this.starting = false; });
      if (mine !== this.#attempt) return;
      this.code = c;
      store.notify();
      while (mine === this.#attempt) {
        await new Promise((r) => setTimeout(r, (c.interval + 1) * 1000));
        if (mine !== this.#attempt) return;
        // Offline for a moment: the code is still good (when it runs out, GitHub says so).
        const login = await native.syncFinish(c.device).catch((e) => { if (message(e).startsWith("Couldn't reach GitHub")) return null; throw e; });
        if (login) { this.login = login; this.code = null; store.joining(); await this.now(); return; }
      }
    } catch (e) { if (mine === this.#attempt) { this.error = message(e); this.code = null; store.notify(); } }
  }
  cancel() { this.#attempt++; this.code = null; store.notify(); }
  async signOut() { this.#attempt++; await native.syncOut().catch(() => {}); this.login = null; this.error = null; store.notify(); }
}
export const syncer = new Syncer();
