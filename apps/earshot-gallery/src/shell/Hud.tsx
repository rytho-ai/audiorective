import { useSyncExternalStore, type ReactNode } from "react";
import { EXHIBIT_COLOR } from "./models";
import type { GalleryInternal, ViewMode } from "./types";

function Compass({ g }: { g: GalleryInternal }) {
  const s = useSyncExternalStore(g.hud.subscribe, g.hud.get);
  return (
    <section aria-label="聽覺羅盤" className="sg-glass sg-compass">
      <svg viewBox="0 0 200 200" role="img" aria-label="羅盤：展品相對於你面對方向的位置">
        <circle cx="100" cy="100" r="72" fill="none" stroke="#ede6d6" strokeOpacity=".12" />
        <circle cx="100" cy="100" r="44" fill="none" stroke="#ede6d6" strokeOpacity=".12" />
        <path d="M100 100 L66 30 A78 78 0 0 1 134 30 Z" fill="#ede6d6" opacity=".1" />
        <g fontFamily="JetBrains Mono, monospace" fontSize="9" fill="#9a917f" letterSpacing="1">
          <text x="100" y="20" textAnchor="middle">
            前
          </text>
          <text x="14" y="103">
            L
          </text>
          <text x="180" y="103">
            R
          </text>
        </g>
        <circle cx="100" cy="100" r="5" fill="#ede6d6" />
        {s.compass.map((c) => {
          const r = 16 + Math.min(c.distance, 6) * 9.6;
          const a = (c.angleDeg * Math.PI) / 180;
          const x = 100 + r * Math.sin(a);
          const y = 100 - r * Math.cos(a);
          return (
            <circle
              key={c.id}
              className="sg-dot"
              cx={0}
              cy={0}
              r={6}
              fill={EXHIBIT_COLOR[c.id]}
              opacity={c.on ? 1 : 0.28}
              style={{ transform: `translate(${x}px, ${y}px)` }}
            />
          );
        })}
      </svg>
      <span className="sg-mono sg-compass-cap">聽覺羅盤</span>
    </section>
  );
}

export function Hud({ g, onLeave, children }: { g: GalleryInternal; onLeave?: () => void; children?: ReactNode }) {
  const s = useSyncExternalStore(g.hud.subscribe, g.hud.get);
  const setView = (m: ViewMode) => g.setView(m);
  return (
    <div className="sg-hud">
      <header className="sg-title">
        <span className="sg-mono sg-kicker">Exhibit 03 · 空間音訊 × React</span>
        <h1>
          會搬家的
          <br />
          聲音展覽館
        </h1>
        <p>
          戴上耳機走進展廳。
          <br />
          聲音跟著展品的位置、你面對的方向和距離改變。
        </p>
        <div className="sg-actions">
          <button
            className={"sg-go sg-start" + (s.playing ? " is-playing" : "")}
            aria-pressed={s.playing}
            onClick={() => !s.playing && g.emit("start")}
          >
            <span className="sg-start-ic">{s.playing ? <i className="sg-live" /> : "▶"}</span>
            {s.playing ? "聆聽中" : "開始聆聽"}
          </button>
          <div className="sg-seg" role="group" aria-label="視角">
            <button
              className={"sg-mono" + (s.view === "firstPerson" ? " is-on" : "")}
              aria-pressed={s.view === "firstPerson"}
              onClick={() => setView("firstPerson")}
            >
              第一人稱
            </button>
            <button
              className={"sg-mono" + (s.view === "topDown" ? " is-on" : "")}
              aria-pressed={s.view === "topDown"}
              onClick={() => setView("topDown")}
            >
              俯瞰
            </button>
          </div>
        </div>
      </header>

      <div className="sg-topright">
        <div className="sg-mono sg-readout">
          <span>Engine</span>
          <span data-k="engine">{s.readout.engine}</span>
          <span>You</span>
          <span data-k="you">{s.readout.you}</span>
          <span>Facing</span>
          <span data-k="facing">{s.readout.facing}</span>
        </div>
        <Compass g={g} />
      </div>

      <div className="sg-console-slot">{children}</div>

      <div className="sg-bottomleft">
        <div className="sg-pills">
          <button className="sg-pill sg-pill-bird" style={{ ["--c" as string]: EXHIBIT_COLOR.bird }} onClick={() => g.emit("toggle", "bird")}>
            <i className="sg-pill-dot" />
            {s.present.bird ? "收回飛鳥" : "放出飛鳥"}
          </button>
          {onLeave && (
            <button className="sg-pill" onClick={onLeave}>
              離開展廳
            </button>
          )}
        </div>
        <p className="sg-mono sg-hint">W A S D 走動 · ← → ↑ ↓ 或拖曳轉頭 · 點展品選取 · 拖收音機換位置 · B 搬回旋轉台 · V 換視角</p>
      </div>
    </div>
  );
}
