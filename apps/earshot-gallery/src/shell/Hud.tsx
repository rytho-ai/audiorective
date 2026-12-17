import { Recorder } from "./Recorder";
import { PlayGuide } from "./PlayGuide";
import { useSyncExternalStore, type ReactNode } from "react";
import { layers, maxNotes } from "../remix";
import { pads } from "./remix-stage";
import { EXHIBIT_COLOR } from "./models";
import type { GalleryInternal, ViewMode } from "./types";

function Compass({ g }: { g: GalleryInternal }) {
  const s = useSyncExternalStore(g.hud.subscribe, g.hud.get);
  return (
    <svg className="sg-compass" viewBox="0 0 100 100" role="img" aria-label="Exhibit locations relative to your heading">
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
  const a = s.ambience;
  const percent = s.loadPercent;
  const failed = s.loading === "failed" || percent < 0;
  const setView = (m: ViewMode) => g.setView(m);
  if (s.playing && s.view === "remix")
    return (
      <div className="sg-hud sg-remix">
        {s.guide && <PlayGuide g={g} />}
        <Recorder g={g} recording={s.recording} count={s.noteCount} />
        <div className="sg-wordmark">
          <span>Jump Remix</span>
          <span>Earshot Gallery</span>
        </div>
        <section className="sg-ambience" aria-label="Ambience">
          <button disabled={!s.present.bird} onClick={() => g.changeSound("bird")}>
            {!s.present.bird ? "Bird away" : a.owl ? "Owl" : "Chirps"} ⇄
          </button>
          <button onClick={() => g.changeSound("fountain")}>{a.surf ? "Surf" : "Fountain"} ⇄</button>
          <button aria-pressed={a.muted} onClick={() => g.setAmbience({ ...a, muted: !a.muted })}>
            Music only
          </button>
        </section>
        <div className="sg-remix-tools">
          <button className="sg-text-btn sg-amber" aria-haspopup="dialog" aria-keyshortcuts="H" onClick={() => g.setGuide(true)}>
            How to play
          </button>
          <button className="sg-text-btn" onClick={g.resetMix}>
            Reset · R
          </button>
          <button className="sg-text-btn" onClick={() => setView("firstPerson")}>
            Gallery ↗
          </button>
        </div>
        <section className="sg-visits" aria-label="Explore the room">
          <button onClick={() => g.visit("pool")}>
            {s.swimming ? "Jump out" : "Dive in"} <kbd>P</kbd>
          </button>
          {s.present.bird && (
            <button aria-pressed={s.following} onClick={g.callBird}>
              {s.following ? "Release bird" : "Call bird"} <kbd>B</kbd>
            </button>
          )}
          <button onClick={() => g.visit("radio")}>
            Loop <kbd>T</kbd>
          </button>
        </section>
        <section className="sg-looper" aria-label="Melody loop">
          <button aria-pressed={s.recording} disabled={s.noteCount >= maxNotes} onClick={g.toggleRecording}>
            {s.recording ? "● Stop recording" : s.noteCount === 0 ? "○ Record keys" : s.noteCount >= maxNotes ? "Loop full" : "○ Overdub"}{" "}
            <kbd>L</kbd>
          </button>
          {s.noteCount > 0 && <button onClick={g.clearNotes}>Clear ({s.noteCount})</button>}
        </section>
        <div className="sg-mix">
          <div className="sg-layers">
            {layers.map((key, i) => (
              <button key={key} data-layer={key} aria-pressed={s.mix[key]} style={{ color: pads[key].color }} onClick={() => g.jumpTo(key)}>
                <kbd>{i + 1}</kbd>
                <span>{pads[key].name}</span>
                <i />
              </button>
            ))}
          </div>
          <p aria-live="polite">
            {s.swimming
              ? "Swim with WASD or tap the water · Space to jump out"
              : s.recording
                ? s.noteCount
                  ? "Tap the recorder again to finish · Your notes keep looping"
                  : "Jump on the glowing ivory keys to record your melody"
                : s.noteCount > 0
                  ? "Your melody repeats every four bars · Play along on the keys"
                  : layers.every((k) => s.mix[k])
                    ? "Full mix · Jump again to mute a part"
                    : layers.every((k) => !s.mix[k])
                      ? "Jump on a record to bring the music back"
                      : "Jump on records to mix · Tap the recorder to loop a melody"}
          </p>
        </div>
        <div className="sg-remix-keys">WASD move · Space jump · 1–4 records · 5–9 keys</div>
      </div>
    );
  return (
    <div className={"sg-hud" + (s.playing ? "" : " is-entry")}>
      {!s.playing && (
        <div className="sg-entry">
          <h1>Earshot Gallery</h1>
          <p>Put on headphones. Jump between records or follow sounds through the gallery.</p>
          <div className="sg-choices">
            <button
              disabled={s.loading === "loading"}
              className="sg-start"
              onClick={() => {
                g.setView("remix");
                g.emit("start");
              }}
            >
              Jump Remix
            </button>
            <button
              disabled={s.loading === "loading"}
              className="sg-start sg-listen"
              onClick={() => {
                g.setView("firstPerson");
                g.emit("start");
              }}
            >
              Explore Gallery
            </button>
          </div>
          <div className="sg-load-slot">
            {failed ? (
              <span role="alert">Audio failed to load. Choose a mode to retry.</span>
            ) : percent < 100 || s.loading === "loading" ? (
              <div className="sg-loading">
                <div className="sg-load-caption">
                  <span role="status">{percent < 90 ? "Loading music" : percent < 100 ? "Preparing tracks" : "Starting audio"}</span>
                  <strong>{percent}%</strong>
                </div>
                <div
                  className="sg-load-track"
                  role="progressbar"
                  aria-label="Music loading progress"
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div style={{ width: percent + "%" }} />
                </div>
              </div>
            ) : (
              <span role="status">Audio ready. Choose a mode to begin.</span>
            )}
          </div>
          <span className="sg-entry-brand">Audiorective</span>
        </div>
      )}

      <div className="sg-wordmark">
        <span>Earshot Gallery</span>
        <span>Spatial audio</span>
      </div>

      <div className="sg-console-slot">{children}</div>

      <Compass g={g} />

      <div className="sg-bottomright">
        <div className="sg-controls">
          <button className="sg-text-btn sg-amber" onClick={() => setView("remix")}>
            Jump Remix
          </button>
          <div role="group" aria-label="Camera">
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
              Overhead
            </button>
          </div>
          <button className="sg-text-btn" onClick={() => g.emit("toggle", "bird")}>
            {s.present.bird ? "Hide bird" : "Show bird"}
          </button>
          {onLeave && (
            <button className="sg-text-btn" onClick={onLeave}>
              Leave
            </button>
          )}
        </div>
        <p className="sg-hint">WASD move · Drag to look · V switch view</p>
      </div>
    </div>
  );
}
