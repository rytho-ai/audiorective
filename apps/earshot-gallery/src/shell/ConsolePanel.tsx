import type { ExhibitId } from "./types";

export interface ConsoleItem {
  id: ExhibitId;
  no: string;
  name: string;
  color: string;
  where: string;
  /** 0..100 */
  volume: number;
  muted: boolean;
  selected: boolean;
}

export interface ConsolePanelProps {
  items: ConsoleItem[];
  note: string;
  onVolume: (id: ExhibitId, volume: number) => void;
  onMute: (id: ExhibitId) => void;
  onPick: (id: ExhibitId) => void;
  onUnmount: () => void;
  onMoveHint: () => void;
  /** label of the carry link (defaults to 搬到木桌 →) */
  moveLabel?: string;
}

/** Presentational glass console: no state, no engine. */
export function ConsolePanel({ items, note, onVolume, onMute, onPick, onUnmount, onMoveHint, moveLabel = "搬到木桌 →" }: ConsolePanelProps) {
  return (
    <section aria-label="控制台" className="sg-glass sg-console">
      <div className="sg-console-head">
        <div>
          <h2>控制台</h2>
          <span className="sg-mono sg-console-tag">&lt;Console /&gt; · 已掛上</span>
        </div>
        <button className="sg-pill sg-pill-quiet" onClick={onUnmount}>
          卸載
        </button>
      </div>
      {items.map((it) => (
        <div key={it.id} className={"sg-row" + (it.selected ? " is-selected" : "")} data-id={it.id}>
          <div className="sg-row-top">
            <button className="sg-row-pick" onClick={() => onPick(it.id)}>
              <span className="sg-mono sg-row-no" style={{ color: it.color }}>
                {it.no}
              </span>
              <span className="sg-row-name">
                <span>{it.name}</span>
                <span className="sg-mono sg-row-where">{it.where}</span>
              </span>
            </button>
            <button
              className={"sg-pill sg-mute" + (it.muted ? " is-muted" : "")}
              aria-pressed={it.muted}
              aria-label={(it.muted ? "取消靜音 " : "靜音 ") + it.name}
              onClick={() => onMute(it.id)}
            >
              {it.muted ? "已靜音" : "靜音"}
            </button>
          </div>
          <label className="sg-vol-row">
            <span className="sg-mono">Vol</span>
            <input
              className="sg-vol"
              type="range"
              min={0}
              max={100}
              value={it.volume}
              aria-label={it.name + " 音量"}
              style={{ ["--c" as string]: it.color }}
              onChange={(e) => onVolume(it.id, Number(e.target.value))}
            />
            <span className="sg-mono sg-vol-n">{it.volume}</span>
          </label>
        </div>
      ))}
      <div className="sg-console-foot">
        <p>{note}</p>
        <button className="sg-go sg-link" onClick={onMoveHint}>
          {moveLabel}
        </button>
      </div>
    </section>
  );
}

export function ConsoleUnmounted({ onMount }: { onMount: () => void }) {
  return (
    <section aria-label="控制台已卸載" className="sg-console-off">
      <span className="sg-mono">&lt;Console /&gt; · 已卸載</span>
      <h2>控制台拆掉了，聲音還在</h2>
      <p>引擎不跟著元件消失。掛回來時，音量和靜音要跟拆之前一樣。</p>
      <button className="sg-go sg-amber-btn" onClick={onMount}>
        重新掛上
      </button>
    </section>
  );
}
