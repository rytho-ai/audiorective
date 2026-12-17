import { useSyncExternalStore, type ReactNode } from "react";
import { layers, maxNotes } from "../remix";
import { pads } from "./remix-stage";
import { EXHIBIT_COLOR } from "./models";
import type { GalleryInternal, ViewMode } from "./types";

function Compass({ g }: { g: GalleryInternal }) {
  const s = useSyncExternalStore(g.hud.subscribe, g.hud.get);
  return (
    <svg className="sg-compass" viewBox="0 0 100 100" role="img" aria-label="聽覺羅盤：展品相對於你面對方向的位置">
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
        <div className="sg-wordmark">
          <span>跳台混音</span>
          <span>Earshot Gallery</span>
        </div>
        <section className="sg-ambience" aria-label="環境聲">
          <button disabled={!s.present.bird} onClick={() => g.changeSound("bird")}>
            {!s.present.bird ? "飛鳥已收回" : a.owl ? "夜梟" : "啁啾"} ⇄
          </button>
          <button onClick={() => g.changeSound("fountain")}>{a.surf ? "海浪" : "噴泉"} ⇄</button>
          <button aria-pressed={a.muted} onClick={() => g.setAmbience({ ...a, muted: !a.muted })}>
            只聽音樂
          </button>
        </section>
        <div className="sg-remix-tools">
          <button className="sg-text-btn" onClick={g.resetMix}>
            重來　R
          </button>
          <button className="sg-text-btn" onClick={() => setView("firstPerson")}>
            回展廳 ↗
          </button>
        </div>
        <section className="sg-looper" aria-label="琴鍵循環">
          <button aria-pressed={s.recording} disabled={s.noteCount >= maxNotes} onClick={g.toggleRecording}>
            {s.recording ? "● 停止疊錄" : s.noteCount === 0 ? "○ 錄下琴鍵" : s.noteCount >= maxNotes ? "已錄滿" : "○ 繼續疊錄"} <kbd>L</kbd>
          </button>
          {s.noteCount > 0 && <button onClick={g.clearNotes}>清除 {s.noteCount} 音</button>}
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
            {s.recording
              ? "跳上琴鍵錄音，每四小節循環"
              : s.noteCount > 0
                ? "旋律循環中，可以繼續試彈"
                : layers.every((k) => s.mix[k])
                  ? "四軌齊奏，再跳一次可關閉該聲部"
                  : layers.every((k) => !s.mix[k])
                    ? "跳上唱片加回音樂"
                    : "跳唱片混音　踩琴鍵彈奏　點收音機錄音"}
          </p>
        </div>
        <div className="sg-remix-keys">WASD 移動　空白鍵 跳躍　1–4 唱片　5–9 琴鍵</div>
      </div>
    );
  return (
    <div className={"sg-hud" + (s.playing ? "" : " is-entry")}>
      {!s.playing && (
        <div className="sg-entry">
          <h1>會搬家的聲音展覽館</h1>
          <p>戴上耳機，跳上唱片改變歌曲，或在展廳裡循著聲音漫遊。</p>
          <div className="sg-choices">
            <button
              disabled={s.loading === "loading"}
              className="sg-start"
              onClick={() => {
                g.setView("remix");
                g.emit("start");
              }}
            >
              跳台混音
            </button>
            <button
              disabled={s.loading === "loading"}
              className="sg-start sg-listen"
              onClick={() => {
                g.setView("firstPerson");
                g.emit("start");
              }}
            >
              開始聆聽
            </button>
          </div>
          <div className="sg-load-slot">
            {failed ? (
              <span role="alert">音樂載入失敗，請再點一次重試。</span>
            ) : percent < 100 || s.loading === "loading" ? (
              <div className="sg-loading">
                <div className="sg-load-caption">
                  <span role="status">{percent < 90 ? "正在載入音樂" : percent < 100 ? "正在準備音軌" : "正在開啟音訊"}</span>
                  <strong>{percent}%</strong>
                </div>
                <div
                  className="sg-load-track"
                  role="progressbar"
                  aria-label="音樂載入進度"
                  aria-valuenow={percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div style={{ width: percent + "%" }} />
                </div>
              </div>
            ) : (
              <span role="status">音樂已就緒，選擇上方模式開始。</span>
            )}
          </div>
          <span className="sg-entry-brand">Earshot Gallery</span>
        </div>
      )}

      <div className="sg-wordmark">
        <span>會搬家的聲音展覽館</span>
        <span>Earshot Gallery</span>
      </div>

      <div className="sg-console-slot">{children}</div>

      <Compass g={g} />

      <div className="sg-bottomright">
        <div className="sg-controls">
          <button className="sg-text-btn sg-amber" onClick={() => setView("remix")}>
            跳台混音
          </button>
          <div role="group" aria-label="視角">
            <button
              className={"sg-text-btn" + (s.view === "firstPerson" ? " is-on" : "")}
              aria-pressed={s.view === "firstPerson"}
              onClick={() => setView("firstPerson")}
            >
              第一人稱
            </button>
            <button
              className={"sg-text-btn" + (s.view === "topDown" ? " is-on" : "")}
              aria-pressed={s.view === "topDown"}
              onClick={() => setView("topDown")}
            >
              俯瞰
            </button>
          </div>
          <button className="sg-text-btn" onClick={() => g.emit("toggle", "bird")}>
            {s.present.bird ? "收回飛鳥" : "放出飛鳥"}
          </button>
          {onLeave && (
            <button className="sg-text-btn" onClick={onLeave}>
              離開展廳
            </button>
          )}
        </div>
        <p className="sg-hint">WASD 走動 · 拖曳轉頭 · V 俯瞰</p>
      </div>
    </div>
  );
}
