import { useSyncExternalStore, type ReactNode } from "react";
import { EXHIBIT_COLOR } from "./models";
import type { GalleryInternal, ViewMode } from "./types";

function Compass({ g }: { g: GalleryInternal }) {
  const s = useSyncExternalStore(g.hud.subscribe, g.hud.get);
  return (
    <svg className="sg-compass" viewBox="0 0 100 100" role="img" aria-label="Listening compass: where each exhibit is relative to the way you face">
      <circle cx="50" cy="50" r="46" fill="rgba(13,11,9,.6)" stroke="rgba(236,228,211,.16)" />
      <path d="M50 50 L33 12 A42 42 0 0 1 67 12 Z" fill="rgba(236,228,211,.1)" />
      <circle cx="50" cy="50" r="3" fill="#ece4d3" />
      {s.compass.map((c) => {
        const r = 8 + (Math.min(c.distance, 6) / 6) * 34;
        const a = (c.angleDeg * Math.PI) / 180;
        const x = 50 + r * Math.sin(a);
        const y = 50 - r * Math.cos(a);
        return (
          <circle
            key={c.id}
            className="sg-dot"
            cx={0}
            cy={0}
            r={4}
            fill={EXHIBIT_COLOR[c.id]}
            opacity={c.on ? 1 : 0.28}
            style={{ transform: `translate(${x}px, ${y}px)` }}
          />
        );
      })}
    </svg>
  );
}

export function Hud({ g, onLeave, children }: { g: GalleryInternal; onLeave?: () => void; children?: ReactNode }) {
  const s = useSyncExternalStore(g.hud.subscribe, g.hud.get);
  const setView = (m: ViewMode) => g.setView(m);
  return (
    <div className={"sg-hud" + (s.playing ? "" : " is-entry")}>
      {!s.playing && (
        <div className="sg-entry">
          <h1>A sound gallery that moves with you</h1>
          <p>Put on headphones. The sound shifts with each exhibit's position, the way you face, and how far away you are.</p>
          <button className="sg-start" onClick={() => g.emit("start")}>
            Start listening
          </button>
          <span className="sg-entry-note">Your browser needs a click before it will play sound.</span>
          <span className="sg-entry-brand">Earshot Gallery</span>
        </div>
      )}

      <div className="sg-wordmark">
        <span>A sound gallery that moves with you</span>
        <span>Earshot Gallery</span>
      </div>

      <div className="sg-console-slot">{children}</div>

      <Compass g={g} />

      <div className="sg-bottomright">
        <div className="sg-controls">
          <div role="group" aria-label="View">
            <button
              className={"sg-text-btn" + (s.view === "firstPerson" ? " is-on" : "")}
              aria-pressed={s.view === "firstPerson"}
              onClick={() => setView("firstPerson")}
            >
              First person
            </button>
            <button
              className={"sg-text-btn" + (s.view === "topDown" ? " is-on" : "")}
              aria-pressed={s.view === "topDown"}
              onClick={() => setView("topDown")}
            >
              Top-down
            </button>
          </div>
          <button className="sg-text-btn" onClick={() => g.emit("toggle", "bird")}>
            {s.present.bird ? "Recall the bird" : "Release the bird"}
          </button>
          {onLeave && (
            <button className="sg-text-btn" onClick={onLeave}>
              Leave gallery
            </button>
          )}
        </div>
        <p className="sg-hint">WASD to walk · drag to look · V for top-down</p>
      </div>
    </div>
  );
}
