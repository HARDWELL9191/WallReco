import { type ReactNode, useEffect, useState } from "react";
import { type AiHardware, native } from "../core/native";
import { reco } from "../core/reco";
import { message, type Unit, useStore } from "../core/store";
import { syncer } from "../core/sync";
import { updater } from "../core/updater";
import { type MinRes, type Ratio, RATIOS } from "../core/wallhaven";
import { Group, PageHeader, Progress, Segmented } from "./components";
import { Select } from "./select";

export function SettingsPage() {
  const s = useStore();
  const [dir, setDir] = useState("");
  useEffect(() => { void native.defaultDir().then(setDir).catch(() => {}); }, []);
  const v = s.settings;
  return (
    <div className="page narrow">
      <PageHeader title="Settings" />
      <Group title="Wallpapers">
        <Row name="Aspect ratio" detail="Also changes from the filters on any page">
          <Select value={v.ratio} onChange={(e) => s.set("ratio", e.target.value as Ratio)} aria-label="Aspect ratio">{RATIOS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</Select>
        </Row>
        <Row name="Minimum size" detail="Nothing below 4K ever shows">
          <Segmented<MinRes> value={v.min} options={[{ value: "4K", label: "4K" }, { value: "5K", label: "5K" }, { value: "8K", label: "8K" }]} onChange={(x) => s.set("min", x)} />
        </Row>
        <Row name="Save to" detail={v.dir ?? dir}>
          <div className="row-line">
            {v.dir && <button className="glass-button" onClick={() => s.set("dir", null)}>Use default</button>}
            <button className="glass-button" onClick={async () => { const d = await native.pickFolder(); if (d) s.set("dir", d); }}>Choose folder</button>
          </div>
        </Row>
      </Group>
      <AutoSwitch />
      <Running />
      <ForYou />
      <Group title="Appearance">
        <Row name="Card size"><Segmented value={v.cardSize} options={[{ value: 250, label: "Small" }, { value: 320, label: "Medium" }, { value: 420, label: "Large" }]} onChange={(x) => s.set("cardSize", x)} /></Row>
      </Group>
      <SyncGroup />
      <Updates />
      <p className="footnote">Wallpapers come from Wallhaven; only safe-for-work ones are shown. This app isn't made by Wallhaven.</p>
    </div>
  );
}

const UNITS: Unit[] = ["minutes", "hours", "days", "weeks"];

/** "today at 18:40", "tomorrow at 08:00", "Friday at 08:00", "3 January at 08:00". */
function when(at: number) {
  const d = new Date(at), day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(new Date())) / 86_400_000);
  const date = days <= 0 ? "today" : days === 1 ? "tomorrow" : days < 7 ? d.toLocaleDateString("en-GB", { weekday: "long" }) : d.toLocaleDateString("en-GB", { day: "numeric", month: "long" });
  return `${date} at ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

function AutoSwitch() {
  const s = useStore();
  const a = s.settings.autoSwitch;
  const [text, setText] = useState(String(a.n));
  const [busy, setBusy] = useState(false);
  // Saved first: the native side reads its schedule from there.
  const set = async (x: Partial<typeof a>) => { s.set("autoSwitch", { ...a, ...x }); await s.flush(); s.switched(await native.switchStatus()); };
  // Counts when you're done typing, so "12" isn't "1" on the way.
  const done = () => { const n = Math.min(999, Math.max(1, Math.round(Number(text)) || a.n)); setText(String(n)); if (n !== a.n) void set({ n }); };
  const now = async () => {
    setBusy(true);
    try { if (!(await native.switchNow())) s.toast("Add another favorite first"); } catch (e) { s.toast(message(e), "error"); }
    setBusy(false);
  };
  const next = s.switching?.error ?? (s.favorites.length < 2 ? "Add at least two favorites for it to go through" : s.switching?.next_at ? `Next: ${when(Math.max(Date.now(), s.switching.next_at))}` : "");
  return (
    <Group title="Auto switch">
      <Row name="Change my wallpaper by itself" detail="Goes through your favorites in random order">
        <Switch on={a.on} set={(on) => void set({ on })} label="Change my wallpaper by itself" />
      </Row>
      {a.on && <>
        <Row name="Every" detail="By your PC's clock. After a longer break it changes once">
          <div className="row-line">
            <input className="every" type="number" min={1} max={999} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} aria-label="How many" />
            <Select value={a.unit} onChange={(e) => void set({ unit: e.target.value as Unit })} aria-label="Unit">{UNITS.map((u) => <option key={u} value={u}>{a.n === 1 ? u.slice(0, -1) : u}</option>)}</Select>
          </div>
        </Row>
        <Row name="Wallpaper" detail={next}><button className="glass-button" disabled={busy} onClick={() => void now()}>{busy ? "Changing" : "Change now"}</button></Row>
      </>}
    </Group>
  );
}

function Running() {
  const s = useStore();
  const [startup, setStartup] = useState<boolean | null>(null);
  useEffect(() => { void native.startupGet().then(setStartup).catch(() => {}); }, []);
  const start = async (on: boolean) => { setStartup(on); try { await native.startupSet(on); } catch (e) { setStartup(!on); s.toast(message(e), "error"); } };
  return (
    <Group title="In the background">
      <Row name="Keep running when closed" detail="Closing the window leaves WallReco in the tray, by the clock. Off: closing quits it">
        <Switch on={s.settings.closeToTray} set={(on) => s.set("closeToTray", on)} label="Keep running when closed" />
      </Row>
      <Row name="Start with the PC" detail="Opens in the tray, without a window">
        <Switch on={!!startup} disabled={startup === null} set={(on) => void start(on)} label="Start with the PC" />
      </Row>
    </Group>
  );
}

const Switch = ({ on, set, label, disabled }: { on: boolean; set: (on: boolean) => void; label: string; disabled?: boolean }) => (
  <input type="checkbox" role="switch" className="switch" checked={on} disabled={disabled} onChange={(e) => set(e.target.checked)} aria-label={label} />
);

function SyncGroup() {
  useStore();
  const { login, code, busy, last, error } = syncer;
  if (code) return (
    <Group title="Sync">
      <div className="sync-code">
        <span>Type this code on GitHub, then allow WallReco</span>
        <strong>{code.code}</strong>
        <div className="row-line">
          <button className="glass-button prominent" onClick={() => { void navigator.clipboard?.writeText(code.code).catch(() => {}); void native.openUrl(code.url); }}>Copy and open GitHub</button>
          <button className="glass-button" onClick={() => syncer.cancel()}>Cancel</button>
        </div>
        <small className="muted">This page changes by itself when you're done.</small>
      </div>
    </Group>
  );
  const synced = last ? `Synced at ${new Date(last).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}` : "Not synced yet";
  return (
    <Group title="Sync">
      <Row name={login ? `Signed in as ${login}` : "Favorites on all your PCs"} detail={error ?? (login ? (busy ? "Syncing" : synced) : "Favorites, Not for me and your categories, in a secret gist on your own GitHub")}>
        {login ? <div className="row-line"><button className="glass-button" disabled={busy} onClick={() => void syncer.now()}>Sync now</button><button className="glass-button" onClick={() => void syncer.signOut()}>Sign out</button></div>
          : <button className="glass-button" onClick={() => void syncer.signIn()}>Sign in with GitHub</button>}
      </Row>
    </Group>
  );
}

function Updates() {
  useStore();
  const { state, version, progress, error } = updater;
  const mine = `You have ${import.meta.env.VITE_APP_VERSION ?? "1.0.0"}`;
  const says = error ?? (state === "found" ? `WallReco ${version} is out. ${mine}` : state === "installing" ? "WallReco restarts by itself when it's done" : state === "current" ? `${mine}, the latest version` : mine);
  return (
    <Group title="Updates">
      <Row name="WallReco" detail={says}>
        {state === "found" ? <button className="glass-button prominent" onClick={() => void updater.install()}>Update and restart</button>
          : state === "installing" ? <button className="glass-button" disabled><Progress value={progress} size={16} /> Updating{progress === null ? "" : ` ${Math.round(progress * 100)}%`}</button>
          : <button className="glass-button" disabled={state === "checking"} onClick={() => void updater.check()}>{state === "checking" ? "Checking" : "Check for updates"}</button>}
      </Row>
    </Group>
  );
}

function ForYou() {
  const s = useStore();
  const [has, setHas] = useState<{ npu: string | null; gpu: string | null } | null>(null);
  const [status, setStatus] = useState("");
  useEffect(() => { void native.aiAvailable().then(setHas).catch(() => {}); }, []);
  const pick = async (h: AiHardware) => {
    s.set("aiHardware", h);
    setStatus("Starting…");
    try { await native.aiSetHardware(h); setStatus((await native.aiStart()).detail); } catch (e) { setStatus(String(e)); }
  };
  return (
    <Group title="For You">
      <Row name="What you like" detail={`${s.settings.interests?.length ?? 0} categories picked`}><button className="glass-button" onClick={() => { s.choosing = true; s.notify(); }}>Change</button></Row>
      <Row name="AI hardware" detail={status || "Automatic uses the NPU, then the graphics card, then the processor"}>
        <div className="row-line">
          <Select value={s.settings.aiHardware} onChange={(e) => void pick(e.target.value as AiHardware)} aria-label="AI hardware">
            <option value="auto">Automatic</option>
            {has?.npu && <option value="npu">{has.npu}</option>}
            {has?.gpu && <option value="gpu">Graphics card, {has.gpu}</option>}
            <option value="cpu">Processor</option>
          </Select>
          <button className="glass-button" onClick={() => void pick(s.settings.aiHardware)}>Test</button>
        </div>
      </Row>
      <Row name="Not for me" detail={s.disliked.length === 1 ? "1 wallpaper passed on" : `${s.disliked.length} wallpapers passed on`}><button className="glass-button" disabled={!s.disliked.length} onClick={() => { s.forgive(); reco.rebuild(); s.toast("They can show up again", "success"); }}>Reset</button></Row>
    </Group>
  );
}

const Row = ({ name, detail, children }: { name: string; detail?: string; children: ReactNode }) => (
  <div className="toggle-row"><span className="toggle-text"><span>{name}</span>{detail && <small className="muted">{detail}</small>}</span>{children}</div>
);
