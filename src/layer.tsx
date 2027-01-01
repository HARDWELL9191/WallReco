// The page of the full-screen picture's own window. It lies over the whole screen and is
// see-through until the picture is drawn exactly over the one in the app; from there it grows. Closing
// is the same backwards, and the app underneath looks the same all along.

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { native } from "./core/native";
import { Icon } from "./ui/icons";
import { type Bar, EASE, frames, type Spot, still, type ToLayer, type ToMain, useIdle, ViewerBar, wait } from "./ui/viewer";

if (!isTauri() && import.meta.env.DEV) Object.assign(native, (await import("./dev/mock")).mock);
document.documentElement.classList.add(/Windows/.test(navigator.userAgent) || !isTauri() ? "platform-windows" : "platform-linux");
window.addEventListener("contextmenu", (e) => e.preventDefault());

/** WebKit (Linux) takes a moment over a window's first picture, and an animation runs on meanwhile. So it
    starts once frames come quickly one after the other. */
const drawing = async () => {
  const until = performance.now() + 1500;
  for (let quick = 0, last = 0; quick < 2 && performance.now() < until;) {
    const t = await Promise.race([new Promise<number>(requestAnimationFrame), wait(400).then(() => 0)]);
    quick = t && t - last < 45 ? quick + 1 : 0;
    last = t;
  }
};
const LINUX = document.documentElement.classList.contains("platform-linux");

type Open = Extract<ToLayer, { t: "open" }>;
const tell = (m: ToMain) => native.tell("main", m).catch(() => {});

function Layer() {
  const [open, setOpen] = useState<{ n: number; o: Open } | null>(null);
  const [bar, setBar] = useState<Bar | null>(null);
  const close = useRef<(() => void) | null>(null);
  // Kept while its page is open in the app, so the picture is here when it's asked for.
  const early = useRef<HTMLImageElement | null>(null);
  useEffect(() => {
    let n = 0;
    void native.hear("layer", (m: ToLayer) => {
      if (m.t === "load") { if (early.current?.src !== m.w.path) { early.current = new Image(); early.current.src = m.w.path; } }
      else if (m.t === "open") { setBar(m.bar); setOpen({ n: ++n, o: m }); }
      else if (m.t === "bar") setBar(m.bar);
      else if (close.current) close.current();
      else void native.layerClose().then(() => tell({ t: "closed" }));
    }).then(() => native.layerReady());
  }, []);
  return open && bar && <Picture key={open.n} o={open.o} bar={bar} close={close} gone={() => setOpen(null)} />;
}

function Picture({ o, bar, close, gone }: { o: Open; bar: Bar; close: React.RefObject<(() => void) | null>; gone: () => void }) {
  const { w } = o;
  const [loaded, setLoaded] = useState(false);
  const [settled, setSettled] = useState(false);
  const idle = useIdle();
  const back = useRef<HTMLDivElement>(null), frame = useRef<HTMLDivElement>(null), full = useRef<HTMLImageElement>(null), tools = useRef<HTMLDivElement>(null), toasts = useRef<HTMLDivElement>(null);

  /** Set while the opening is being set up on its first frame: everything's drawn before it plays (Linux). */
  const paused = useRef<Animation[] | null>(null);
  /** The opening's move, to its end. */
  const grown = useRef<Promise<unknown> | null>(null);
  const play = (a: Animation) => { if (paused.current) { a.pause(); paused.current.push(a); } return a; };

  /** The frame over a place on the screen: as large as covers it, and cut to it. */
  const over = (s: Spot) => {
    const d = devicePixelRatio, el = frame.current!, [fw, fh] = [el.offsetWidth, el.offsetHeight];
    const k = Math.max(s.w / d / fw, s.h / d / fh), cut = [(fh - s.h / d / k) / 2, (fw - s.w / d / k) / 2];
    return {
      transform: `translate(${(s.x + s.w / 2) / d - innerWidth / 2}px, ${(s.y + s.h / 2) / d - innerHeight / 2}px) scale(${k})`,
      radius: `${s.radius / d / k}px`, zoom: `scale(${s.zoom})`, k,
      // Only for a picture that isn't whole on the page either.
      cut: Math.max(...cut) * k > 0.6 ? `inset(${cut[0]}px ${cut[1]}px round ${s.radius / d / k}px)` : null,
    };
  };
  /** Between its place on the page and full screen. Apart from the move itself, which the graphics card does alone. */
  const move = (s: Spot, open: boolean, duration: number) => {
    // (WebKit forgets an animation's own curve once the graphics card runs it, but keeps to a keyframe's.)
    const p = over(s), all = { duration, easing: LINUX ? "linear" : EASE, fill: "both" as const }, curve = LINUX ? { easing: EASE } : {};
    const go = (el: Element | null, from: Keyframe, to: Keyframe) => play(el!.animate(open ? [{ ...from, ...curve }, to] : [{ ...to, ...curve }, from], all));
    if (p.cut) go(frame.current, { clipPath: p.cut }, { clipPath: "inset(0px 0px round 0px)" });
    else go(frame.current, { borderRadius: p.radius }, { borderRadius: "0px" });
    if (s.zoom !== 1) go(full.current, { transform: p.zoom }, { transform: "none" });
    return go(frame.current, { transform: p.transform }, { transform: "none" }).finished.catch(() => {});
  };
  const fade = (el: HTMLElement | null, open: boolean, duration: number) => el && play(el.animate([{ opacity: open ? 0 : 1 }, { opacity: open ? 1 : 0 }], { duration, fill: "both" })).finished
    // (On Linux clearing it draws everything again: not while the picture's still growing.)
    .then(async (a) => { if (LINUX) await grown.current; if (open) a.cancel(); }).catch(() => {});

  useLayoutEffect(() => {
    let closing = false;
    const opening = (async () => {
      // Still see-through: the window gets its size, and the sharp picture is made ready to draw.
      for (const until = performance.now() + 500; Math.abs(innerWidth * devicePixelRatio - o.screen[0]) > 3 && performance.now() < until;) await frames(1);
      if (o.had) await Promise.race([full.current!.decode().catch(() => {}), wait(900)]);
      const el = frame.current!, quick = still();
      if (o.from && !quick) {
        const p = over(o.from);
        el.style.transform = p.transform;
        if (p.cut) el.style.clipPath = p.cut; else el.style.borderRadius = p.radius;
        el.style.setProperty("--blur", `${14 / p.k}px`);
        full.current!.style.transform = p.zoom;
        el.style.visibility = "visible";
        // On the screen, exactly over the app's own, before it moves.
        await frames(2);
      }
      const covered = () => void tell({ t: "covered" });
      el.style.visibility = back.current!.style.visibility = tools.current!.style.visibility = "visible";
      if (quick) covered();
      else {
        if (LINUX) paused.current = []; else covered();
        void fade(back.current, true, 300);
        void fade(tools.current, true, 300);
        const there = o.from ? move(o.from, true, 520) : fade(el, true, 240);
        if (o.from) grown.current = there;
        if (paused.current) {
          const all = paused.current;
          paused.current = null;
          await drawing();
          covered();
          all.forEach((a) => a.play());
        }
        await there;
      }
      el.style.transform = el.style.borderRadius = el.style.clipPath = full.current!.style.transform = "";
      setSettled(true);
    })();
    const shut = async () => {
      if (closing) return;
      closing = true;
      await opening;
      void fade(tools.current, false, 120);
      void fade(toasts.current, false, 120);
      if (!still()) {
        void fade(back.current, false, 360);
        if (o.home) {
          await move(o.home, false, 440);
          // Exactly over the app's own picture now, so this only softens the last trace of a difference.
          await fade(frame.current, false, 70);
        } else await fade(frame.current, false, 220);
      }
      close.current = null;
      gone();
      // Nothing in it any more, on the screen as well: now it can go.
      await frames(2);
      await native.layerClose().catch(() => {});
      await tell({ t: "closed" });
    };
    close.current = () => void shut();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") void shut(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ratio = w.dimension_x / w.dimension_y, shut = () => close.current?.();
  return (
    <div className={`viewer ${idle ? "idle" : ""}`} onClick={shut}>
      <div className="viewer-back" ref={back} />
      <div className="viewer-frame" ref={frame} style={{ width: `min(100vw, ${100 * ratio}vh)`, aspectRatio: ratio }}>
        {/* Under a sharp picture nobody sees it, and it takes WebKit a while to draw. */}
        {!(LINUX && o.had) && <img className="viewer-thumb" src={w.thumbs.original} alt="" />}
        <img ref={full} className={`viewer-full ${o.had || (loaded && settled) ? "loaded" : ""}`} src={w.path} alt="" onLoad={() => setLoaded(true)} />
      </div>
      {!loaded && settled && <span className="viewer-wait"><span className="spinner" /></span>}
      <ViewerBar bar={tools} favorite={bar.favorite} busy={bar.busy} onApply={() => void tell({ t: "apply" })} onFavorite={() => void tell({ t: "favorite" })} onClose={shut} />
      <div className="toasts" role="status" ref={toasts} onClick={(e) => e.stopPropagation()}>
        {bar.toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.tone}`}>
            <Icon name={t.tone === "success" ? "checkCircle" : "info"} size={16} />
            <span>{t.text}</span>
            {t.action && <button className="link-button" onClick={() => void tell({ t: "toast", id: t.id, act: true })}>{t.action}</button>}
            <button className="toast-close" onClick={() => void tell({ t: "toast", id: t.id, act: false })} aria-label="Dismiss"><Icon name="x" size={13} /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Layer />);
