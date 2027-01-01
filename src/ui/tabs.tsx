// The sidebar's tabs. Drag one up or down (or hold it until it lifts): the others make room, and it
// settles where you let go. With the keyboard: Alt and an arrow.

import { type PointerEvent as RPointerEvent, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Store, useStore } from "../core/store";
import { moved, ordered, type SideTab } from "../core/tabs";
import { Icon } from "./icons";

const HOLD = 260;
const SETTLE = 380;
const LOOK: Record<SideTab, { name: string; icon: string; count?: (s: Store) => number }> = {
  home: { name: "Home", icon: "home" },
  forYou: { name: "For You", icon: "wand" },
  browse: { name: "Browse", icon: "grid" },
  favorites: { name: "Favorites", icon: "heart", count: (s) => s.favorites.length },
  notForMe: { name: "Not for me", icon: "thumbsDown", count: (s) => s.disliked.length },
  downloads: { name: "Downloads", icon: "download", count: (s) => s.downloads.length },
};

interface Drag { from: number; to: number; dy: number; step: number; settling: boolean }

export function Tabs() {
  const s = useStore();
  const order = ordered(s.settings.tabs);
  const [drag, setDrag] = useState<Drag | null>(null);
  const list = useRef<HTMLDivElement>(null);
  // The press: where it began, and whether it became a drag (then letting go isn't a click).
  const press = useRef<{ i: number; id: number; x: number; y: number; timer: number; lifted: boolean; lift: () => void } | null>(null);
  const noClick = useRef(false);
  const settle = useRef(0);
  const now = useRef(drag);
  now.current = drag;
  useEffect(() => () => { clearTimeout(press.current?.timer); clearTimeout(settle.current); }, []);

  const down = (e: RPointerEvent, i: number) => {
    if (e.button !== 0 || drag) return;
    noClick.current = false;
    const el = list.current!, id = e.pointerId;
    const p = { i, id, x: e.clientX, y: e.clientY, lifted: false, timer: 0, lift: () => {} };
    p.lift = () => {
      clearTimeout(p.timer);
      const [a, b] = el.children as unknown as HTMLElement[];
      p.lifted = noClick.current = true;
      el.setPointerCapture(id);
      setDrag({ from: i, to: i, dy: 0, step: b.offsetTop - a.offsetTop, settling: false });
    };
    p.timer = window.setTimeout(p.lift, HOLD);
    press.current = p;
    // Let go somewhere else before it lifted: nothing to lift any more.
    window.addEventListener("pointerup", () => { if (!p.lifted) { clearTimeout(p.timer); if (press.current === p) press.current = null; } }, { once: true });
  };
  const move = (e: RPointerEvent) => {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    if (!p.lifted) {
      // A mouse just drags. A finger has to hold first, moving right away could be meant for scrolling.
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= (e.pointerType === "touch" ? 10 : 5)) return;
      if (e.pointerType === "touch") { clearTimeout(p.timer); press.current = null; return; }
      p.lift();
    }
    const raw = e.clientY - p.y;
    setDrag((d) => {
      if (!d || d.settling) return d;
      const top = -d.from * d.step, bottom = (order.length - 1 - d.from) * d.step;
      // Past the ends it gives, less and less.
      const past = raw < top ? raw - top : raw > bottom ? raw - bottom : 0;
      const dy = raw - past + Math.sign(past) * 26 * (1 - 1 / (Math.abs(past) / 60 + 1));
      return { ...d, dy, to: Math.max(0, Math.min(order.length - 1, d.from + Math.round(dy / d.step))) };
    });
  };
  const up = () => {
    const p = press.current;
    press.current = null;
    clearTimeout(p?.timer);
    if (!p?.lifted) return;
    setDrag((d) => d && { ...d, dy: (d.to - d.from) * d.step, settling: true });
    // The new order and the end of the drag are drawn together, or it would jump back for a moment.
    settle.current = window.setTimeout(() => flushSync(() => {
      const d = now.current;
      if (d && d.to !== d.from) s.set("tabs", moved(order, d.from, d.to));
      setDrag(null);
      noClick.current = false;
    }), SETTLE);
  };

  return (
    <div className={`nav-tabs ${drag ? "dragging" : ""} ${drag?.settling ? "settling" : ""}`} ref={list} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {order.map((tab, i) => {
        const { name, icon, count } = LOOK[tab], n = count?.(s), lifted = drag?.from === i;
        const shift = !drag || lifted ? 0 : i > drag.from && i <= drag.to ? -drag.step : i < drag.from && i >= drag.to ? drag.step : 0;
        return (
          <button key={tab} className={`nav-item ${s.tab === tab ? "on" : ""} ${lifted ? "lifted" : ""}`} aria-current={s.tab === tab ? "page" : undefined}
            style={drag ? { transform: lifted ? `translateY(${drag.dy}px) scale(${drag.settling ? 1 : 1.045})` : `translateY(${shift}px)` } : undefined}
            onPointerDown={(e) => down(e, i)} onDragStart={(e) => e.preventDefault()}
            onClick={() => { if (noClick.current) { noClick.current = false; return; } s.select(tab); }}
            onKeyDown={(e) => { const to = i + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0); if (e.altKey && to !== i && to >= 0 && to < order.length) { e.preventDefault(); s.set("tabs", moved(order, i, to)); } }}>
            <Icon name={icon} size={20} /> <span className="nav-label">{name}</span>{!!n && <span className="nav-count">{n}</span>}
          </button>
        );
      })}
    </div>
  );
}
