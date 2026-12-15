import type { ExhibitId } from "./types";

export interface ConsoleItem {
  id: ExhibitId;
  name: string;
  color: string;
  /** 0..100 */
  volume: number;
  muted: boolean;
  selected: boolean;
}

export interface ConsolePanelProps {
  items: ConsoleItem[];
  onVolume: (id: ExhibitId, volume: number) => void;
  onMute: (id: ExhibitId) => void;
  onPick: (id: ExhibitId) => void;
  onUnmount: () => void;
}

/** Presentational console, one quiet column: no state, no engine. */
export function ConsolePanel({ items, onVolume, onMute, onPick, onUnmount }: ConsolePanelProps) {
  return (
    <section aria-label="Console" className="sg-console">
      <div className="sg-console-head">
        <span>Console</span>
        <button className="sg-text-btn" onClick={onUnmount}>
          Unmount
        </button>
      </div>
      {items.map((it) => (
        <div key={it.id} className={"sg-row" + (it.selected ? " is-selected" : "")} data-id={it.id}>
          <i className="sg-row-dot" style={{ background: it.color }} />
          <div className="sg-row-main">
            <button className="sg-row-name" onClick={() => onPick(it.id)}>
              {it.name}
            </button>
            <input
              className="sg-vol"
              type="range"
              min={0}
              max={100}
              value={it.volume}
              aria-label={it.name + " volume"}
              onChange={(e) => onVolume(it.id, Number(e.target.value))}
            />
          </div>
          <button
            className={"sg-text-btn" + (it.muted ? " sg-amber" : "")}
            aria-pressed={it.muted}
            aria-label={(it.muted ? "Unmute " : "Mute ") + it.name}
            onClick={() => onMute(it.id)}
          >
            {it.muted ? "Muted" : "Mute"}
          </button>
        </div>
      ))}
    </section>
  );
}

export function ConsoleUnmounted({ onMount }: { onMount: () => void }) {
  return (
    <section aria-label="Console unmounted" className="sg-console-off">
      <span>The console is gone, but the sound stays.</span>
      <button className="sg-text-btn sg-amber" onClick={onMount}>
        Mount again
      </button>
    </section>
  );
}
