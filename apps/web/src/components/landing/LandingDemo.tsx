import { useText } from "./useText";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useValue } from "@audiorective/react";
import type { Param, SchedulableParam } from "@audiorective/core";
import { engine, EngineProvider, useEngine } from "./audio/engine";
import { MIN_CUTOFF, MAX_CUTOFF, MAX_WET } from "./audio/padCoordinates";
import type { DrumTrack } from "../../demos/sequencer/audio/DrumMachine";
import { stepFromPattern } from "../../demos/sequencer/audio/stepFromPattern";
import { BounceIt, Measure, OpenInDaw } from "./ExtraConsoles";
import { Notation } from "./Notation";

function Slider({
  label,
  param,
  min,
  max,
  step = 1,
  unit = "",
}: {
  label: string;
  param: Param<number> | SchedulableParam;
  min: number;
  max: number;
  step?: number;
  unit?: string;
}) {
  const value = useValue(param);
  return (
    <label className="console-slider">
      <span>
        {label}
        <output>
          {value.toFixed(step < 1 ? 2 : 0)}
          {unit}
        </output>
      </span>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => {
          param.value = Number(event.target.value);
        }}
      />
    </label>
  );
}

function Transport({ compact = false }: { compact?: boolean }) {
  const t = useText();
  const e = useEngine();
  const state = useValue(e.machine.state);
  const muted = useValue(e.master.params.muted);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const handlePlay = async () => {
    setPending(true);
    setError("");
    try {
      if (state === "playing") await e.pause();
      else await e.play();
    } catch {
      setError("Audio could not start. Please try Play again.");
    } finally {
      setPending(false);
    }
  };
  return (
    <div className={compact ? "transport transport--compact" : "transport"}>
      <button className="console-button console-button--primary" disabled={pending} onClick={handlePlay}>
        {pending ? t("Starting…", "啟動中…") : state === "playing" ? t("Pause", "暫停") : t("Play beat", "播放節奏")}
        <span aria-hidden="true">{state === "playing" ? "Ⅱ" : "▶"}</span>
      </button>
      <button
        className="console-button"
        aria-pressed={muted}
        onClick={() => {
          e.master.params.muted.value = !muted;
        }}
      >
        {muted ? t("Unmute", "取消靜音") : t("Mute", "靜音")}
      </button>
      {!compact && <Slider label={t("Tempo", "速度")} param={e.machine.bpm} min={70} max={160} unit=" BPM" />}
      <Slider label={t("Output", "輸出")} param={e.master.params.gain} min={0} max={0.7} step={0.01} />
      {error && (
        <p className="demo-error" role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}

function Track({ track, full, heardStep }: { track: DrumTrack; full: boolean; heardStep: number | null }) {
  const t = useText();
  const pattern = useValue(track.pattern);
  const muted = useValue(track.muted);
  const { machine } = useEngine();
  return (
    <div className={`beat-track${muted ? " beat-track--muted" : ""}`}>
      <button
        className="track-label"
        aria-label={`${muted ? t("Unmute", "取消靜音") : t("Mute", "靜音")} ${t(track.label)}`}
        aria-pressed={muted}
        onClick={() => {
          track.muted.value = !muted;
        }}
      >
        {t(track.label)}
        <span>{muted ? t("OFF", "關") : t("ON", "開")}</span>
      </button>
      <div className={full ? "beat-steps" : "beat-summary"}>
        {pattern.map((on, index) => (
          <button
            key={index}
            className={`beat-step${heardStep === index ? " beat-step--current" : ""}`}
            aria-label={t(`${track.label} step ${index + 1}`, `${t(track.label)}第 ${index + 1} 步`)}
            aria-pressed={on}
            onClick={() => machine.toggleStep(track.id, index)}
          >
            {full && <span>{index + 1}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}

function Pattern({ full = false }: { full?: boolean }) {
  const t = useText();
  const { machine, core } = useEngine();
  const state = useValue(machine.state);
  useValue(machine.currentPattern);
  const point = state === "playing" ? machine.patternAt(core.time.heard) : null;
  const heardStep = point ? stepFromPattern(point, machine.patternLength) : null;
  return (
    <div className="console-pattern">
      <div className="console-panel-header">
        <span>{full ? t("Pattern editor", "節奏編輯器") : t("Session 01 / four voices", "鼓機 / 四軌")}</span>
        <span className="tool-label">React</span>
      </div>
      {machine.tracks.map((track) => (
        <Track key={track.id} track={track} full={full} heardStep={heardStep} />
      ))}
      <div className="console-readout">
        <span>{state === "playing" ? t("PLAYING", "播放中") : state === "paused" ? t("PAUSED", "已暫停") : t("READY", "就緒")}</span>
        <span>{t("4/4 · 16 STEPS", "4/4 · 16 步")}</span>
      </div>
    </div>
  );
}

function Pad() {
  const t = useText();
  const host = useRef<HTMLDivElement>(null);
  const e = useEngine();
  const [status, setStatus] = useState("Loading interactive canvas…");
  useEffect(() => {
    const target = host.current!;
    let cancelled = false;
    let dispose: (() => void) | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        void import("./audio/pixiPad")
          .then(({ mountPad }) => {
            if (cancelled) return;
            return mountPad(target, e);
          })
          .then((cleanup) => {
            if (cancelled) cleanup?.();
            else {
              dispose = cleanup;
              setStatus("");
            }
          })
          .catch(() => {
            if (!cancelled) setStatus("Canvas unavailable. The sliders control the same sound.");
          });
      },
      { rootMargin: "200px" },
    );
    observer.observe(target);
    return () => {
      cancelled = true;
      observer.disconnect();
      dispose?.();
    };
  }, [e]);
  return (
    <div className="pad-panel">
      <div className="console-panel-header">
        <span>{t("Sound field", "音色控制")}</span>
        <span className="tool-label">PixiJS</span>
      </div>
      <div
        className="xy-pad"
        role="group"
        aria-label={t("Filter and echo XY pad. Use the adjacent sliders for keyboard control.", "濾波和回音 XY 控制板。可用鍵盤操作旁邊的滑桿。")}
      >
        <div className="pad-canvas" ref={host} />
        {status && <p className="pad-status">{t(status)}</p>}
      </div>
      <div className="console-readout">
        <span>{t("← FILTER →", "← 濾波 →")}</span>
        <span>{t("↑ ECHO", "↑ 回音")}</span>
      </div>
    </div>
  );
}

function SoundControls() {
  const t = useText();
  const { filter, delay } = useEngine();
  return (
    <div className="sound-controls">
      <div className="console-panel-header">
        <span>{t("Same parameters", "共用參數")}</span>
        <span className="tool-label">React</span>
      </div>
      <Slider label={t("Filter", "濾波")} param={filter.params.frequency} min={MIN_CUTOFF} max={MAX_CUTOFF} unit=" Hz" />
      <Slider label={t("Echo", "回音")} param={delay.params.wet} min={0} max={MAX_WET} step={0.01} />
      <p className="console-note">
        {t("Drag the point or move a slider.", "拖曳圓點，或拉動滑桿。")}
        <br />
        {t("Both views follow the same values.", "調一邊，另一邊也會跟著動。")}
      </p>
    </div>
  );
}

function Effects() {
  const t = useText();
  const { filter, delay } = useEngine();
  const wet = useValue(filter.params.wet);
  return (
    <div className="effects-console">
      <div className="signal-path" aria-label={t("Audio path", "音訊路徑")}>
        <span>{t("Sampler × 4", "取樣器 × 4")}</span>
        <b>→</b>
        <span className={wet ? "path-active" : ""}>{wet ? t("Filter", "濾波") : t("Dry", "原音")}</span>
        <b>→</b>
        <span>{t("Delay", "延遲")}</span>
        <b>→</b>
        <span>{t("Output", "輸出")}</span>
      </div>
      <div className="effect-controls">
        <button
          className="console-button"
          aria-pressed={!wet}
          onClick={() => {
            filter.params.wet.value = wet ? 0 : 1;
          }}
        >
          {wet ? t("Bypass filter", "關閉濾波器") : t("Enable filter", "開啟濾波器")}
        </button>
        <Slider label={t("Delay time", "延遲時間")} param={delay.params.delayTime} min={0.08} max={0.6} step={0.01} unit=" s" />
        <Slider label={t("Feedback", "回授")} param={delay.params.feedback} min={0} max={0.65} step={0.01} />
      </div>
      <p className="console-note">{t("Filter and echo settings carry over from the sound field above.", "上面調好的濾波和回音，在這裡也聽得到。")}</p>
    </div>
  );
}

function Panels() {
  const t = useText();
  const [hosts, setHosts] = useState<HTMLElement[]>([]);
  const [showTransport, setShowTransport] = useState(false);
  const state = useValue(engine.machine.state);
  useEffect(() => {
    const ids = [
      "hero-console",
      "shared-console",
      "pattern-console",
      "effects-console",
      "measure-console",
      "bounce-console",
      "daw-console",
      "notation-console",
    ];
    setHosts(ids.map((id) => document.getElementById(id)!));
    const observer = new IntersectionObserver(([entry]) => setShowTransport(!entry.isIntersecting));
    observer.observe(document.getElementById("hero-console")!);
    const pause = () => {
      void engine.pause().catch(() => {});
    };
    window.addEventListener("pagehide", pause);
    return () => {
      observer.disconnect();
      window.removeEventListener("pagehide", pause);
      void engine.stop().catch(() => {});
    };
  }, []);
  if (!hosts.length) return null;
  return (
    <>
      {createPortal(
        <>
          <Pattern />
          <Transport />
          <p className="console-note">
            {t(
              "Sound starts with Play. Tap blocks to edit; voice names to mute.",
              "按「播放節奏」試聽。點格子改鼓點，點左邊的名稱就能讓那一軌靜音。",
            )}
          </p>
        </>,
        hosts[0],
      )}
      {createPortal(
        <div className="shared-controls">
          <Pad />
          <SoundControls />
        </div>,
        hosts[1],
      )}
      {createPortal(
        <>
          <Pattern full />
          <Transport />
        </>,
        hosts[2],
      )}
      {createPortal(<Effects />, hosts[3])}
      {createPortal(<Measure />, hosts[4])}
      {createPortal(<BounceIt />, hosts[5])}
      {createPortal(<OpenInDaw />, hosts[6])}
      {createPortal(<Notation />, hosts[7])}
      {showTransport && state !== "stopped" && (
        <aside className="floating-transport" aria-label={t("Demo playback", "示範播放")}>
          <span className="tool-label">{t("YOUR SESSION", "播放控制")}</span>
          <Transport compact />
        </aside>
      )}
    </>
  );
}

export default function LandingDemo() {
  return (
    <EngineProvider autoStart={false}>
      <Panels />
    </EngineProvider>
  );
}
