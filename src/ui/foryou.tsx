// For You: the AI's picks, and choosing what you like (on first launch, and again from Settings).

import { useCallback, useEffect, useState } from "react";
import icon from "../assets/icon.png";
import { CATEGORIES, GROUPS } from "../core/categories";
import { reco } from "../core/reco";
import { useStore } from "../core/store";
import { Empty, ErrorNote, Grid, LoadMore, PageHeader, Shelf, Spinner, WallCard } from "./components";
import { Icon } from "./icons";

const useReco = () => {
  const s = useStore();
  const key = JSON.stringify([s.settings.interests, s.settings.ratio, s.settings.min, reco.ready]);
  useEffect(() => reco.ensure(), [key]);
  const gone = new Set(s.disliked.map((d) => d.id));
  return { s, picks: reco.picks.filter((p) => !gone.has(p.w.id)) };
};

export function ForYouPage() {
  const { s, picks } = useReco();
  const more = useCallback(() => void reco.more(), []);
  const change = <button className="glass-button" onClick={() => { s.choosing = true; s.notify(); }}><Icon name="sliders" size={16} /> What you like</button>;
  return (
    <div className="page">
      <PageHeader title="For You" subtitle={reco.plain ? "Sorted by matching tags. The AI couldn't start; see Settings." : "Favorites and Not for me teach it your taste"}>
        {change}
        {reco.ready && <button className="glass-button" disabled={reco.busy} onClick={() => reco.rebuild()}><Icon name="refresh" size={16} /> New picks</button>}
      </PageHeader>
      {!reco.ready ? <Empty icon="wand" title="Tell it what you like" text="Pick a few categories, or favorite some wallpapers, and the picks start here.">{change}</Empty> : <>
        <Grid min={s.settings.cardSize}>{picks.map((p) => <WallCard key={p.w.id} w={p.w} match={p.match} />)}</Grid>
        <LoadMore key={reco.picks.length} active={!reco.busy && !reco.done && !reco.error} onVisible={more} />
        {reco.error ? <ErrorNote text={reco.error} retry={more} /> : reco.busy ? <Spinner label={picks.length ? undefined : "Finding wallpapers you'll like"} />
          : reco.done && !picks.length && <Empty icon="image" title="No picks at this size" text="Try another aspect ratio or a lower minimum size in Settings." />}
      </>}
    </div>
  );
}

export function ForYouShelf() {
  const { s, picks } = useReco();
  if (!reco.ready || (!picks.length && !reco.busy)) return null;
  const w = s.settings.cardSize;
  return (
    <Shelf title="For You" icon="wand" action={{ label: "See all", run: () => s.select("forYou") }}>
      {picks.length ? picks.slice(0, 24).map((p) => <WallCard key={p.w.id} w={p.w} width={w} match={p.match} />)
        : Array.from({ length: 5 }, (_, i) => <div key={i} className="ghost" style={{ width: w, height: Math.round(w * 9 / 16) + 25 }}><div /></div>)}
    </Shelf>
  );
}

export function Interests() {
  const s = useStore();
  const first = s.settings.interests === null;
  const [on, setOn] = useState<string[]>(s.settings.interests ?? []);
  const close = (save: boolean) => { s.choosing = false; if (save || first) s.set("interests", save ? on : []); else s.notify(); };
  const left = Math.max(0, 3 - on.length);
  useEffect(() => {
    if (first) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(false); } };
    window.addEventListener("keydown", esc, true);
    return () => window.removeEventListener("keydown", esc, true);
  });
  return (
    <div className="interests" role="dialog" aria-modal="true" aria-label="What do you like?">
      <div className="interests-scroll">
        <header>{first && <img src={icon} alt="" />}<h1>{first ? "Welcome to WallReco" : "What do you like?"}</h1><p>Pick at least three. For You starts from these and gets better as you favorite things.</p></header>
        {GROUPS.map((g) => (
          <section key={g}>
            <h2>{g}</h2>
            <div className="pick-grid">
              {CATEGORIES.filter((c) => c.group === g).map((c) => {
                const picked = on.includes(c.id);
                return (
                  <button key={c.id} className={`pick-tile ${picked ? "on" : ""}`} style={{ ["--t" as string]: c.tint }} aria-pressed={picked} onClick={() => setOn(picked ? on.filter((x) => x !== c.id) : [...on, c.id])}>
                    <Icon name={c.icon} size={20} /><span>{c.name}</span>{picked && <Icon name="check" size={16} strokeWidth={2.6} />}
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
      <footer className="interests-bar panel lg">
        <span className="muted">{left ? `Pick ${left} more` : `${on.length} picked`}</span>
        <button className="glass-button big" onClick={() => close(false)}>{first ? "Skip" : "Cancel"}</button>
        <button className="glass-button big prominent" disabled={left > 0} onClick={() => close(true)}>{first ? "Start" : "Save"}</button>
      </footer>
    </div>
  );
}
