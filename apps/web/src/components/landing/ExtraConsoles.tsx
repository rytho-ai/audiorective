import { useText } from "./useText";
import { useEffect, useRef, useState } from "react";
import { useValue } from "@audiorective/react";
import { encodeWav, pcmFromAudioBuffer, type PCMData } from "@audiorective/core";
import { summarizePeaks } from "@audiorective/core/peaks";
import { LiveLoudness } from "@audiorective/analysis/live";
import { renderTimeline } from "@audiorective/clock";
import { Channel, Filter, PingPongDelay } from "@audiorective/effects";
import { Project } from "@audiorective/daw/project";
import { saveDawProject } from "@audiorective/daw/dawproject";
import { useEngine } from "./audio/engine";
import { DrumMachine } from "../../demos/sequencer/audio/DrumMachine";
import { createDrumKit } from "../../demos/sequencer/audio/drumKit";
import { STEPS_PER_BAR } from "../../demos/sequencer/audio/stepFromPattern";
import { DRUM_NOTES } from "./notationSource";

const BARS = 4;
const BEATS_PER_BAR = 4;
/** The clock schedules this far ahead of the audio clock (its default `lookAhead`). */
const LOOK_AHEAD = 0.1;

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/* ---------- 04 / Measure it ---------- */

const METER_FLOOR = -50;
const METER_CEIL = 0;

function Bar({ label, lufs }: { label: string; lufs: number | null }) {
  const fill = lufs === null ? 0 : Math.max(0, Math.min(1, (lufs - METER_FLOOR) / (METER_CEIL - METER_FLOOR)));
  return (
    <div className="meter-row">
      <span className="meter-label">{label}</span>
      <div
        className="meter-track"
        role="meter"
        aria-label={label}
        aria-valuemin={METER_FLOOR}
        aria-valuemax={METER_CEIL}
        aria-valuenow={lufs ?? METER_FLOOR}
      >
        <div className="meter-fill" style={{ transform: `scaleX(${fill})` }} />
      </div>
      <output className="meter-value">{lufs === null ? "—" : lufs.toFixed(1)}</output>
    </div>
  );
}

function MeterReadout({ meter }: { meter: LiveLoudness }) {
  const t = useText();
  const levels = useValue(meter.cells.levels);
  return (
    <>
      <Bar label={t("Momentary", "瞬時")} lufs={levels.momentaryLUFS} />
      <Bar label={t("Short-term", "短期")} lufs={levels.shortTermLUFS} />
    </>
  );
}

export function Measure() {
  const t = useText();
  const { master, core, machine } = useEngine();
  const state = useValue(machine.state);
  const [meter, setMeter] = useState<LiveLoudness | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // A dead-end tap on the master: the live chain is not rewired.
    const tap = new LiveLoudness(core.context);
    let cancelled = false;
    tap.ready.then(
      () => {
        if (cancelled) return;
        master.connect(tap.input);
        setMeter(tap);
      },
      () => {
        if (!cancelled) setFailed(true);
      },
    );
    return () => {
      cancelled = true;
      master.disconnect(tap.input);
      tap.dispose();
      setMeter(null);
    };
  }, [core, master]);
  return (
    <div className="effects-console meter-console">
      <div className="console-panel-header">
        <span>{t("Master loudness", "主輸出響度")}</span>
        <span className="tool-label">LiveLoudness</span>
      </div>
      {meter ? (
        <MeterReadout meter={meter} />
      ) : (
        <>
          <Bar label={t("Momentary", "瞬時")} lufs={null} />
          <Bar label={t("Short-term", "短期")} lufs={null} />
        </>
      )}
      <div className="console-readout">
        <span>{state === "playing" ? t("METERING", "量測中") : t("PRESS PLAY", "請按播放")}</span>
        <span>{failed ? t("WORKLET UNAVAILABLE", "無法載入音訊處理模組") : "LUFS · BS.1770-4"}</span>
      </div>
    </div>
  );
}

/* ---------- 05 / Bounce it ---------- */

interface Bounce {
  pcm: PCMData;
  blob: Blob;
  seconds: number;
  bpm: number;
}

function Waveform({ pcm }: { pcm: PCMData }) {
  const t = useText();
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current!;
    const draw = () => {
      const ratio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(el.clientWidth * ratio));
      const height = Math.max(1, Math.round(el.clientHeight * ratio));
      el.width = width;
      el.height = height;
      const ctx = el.getContext("2d");
      if (!ctx) return;
      const style = getComputedStyle(el);
      const frames = pcm.channels[0]?.length ?? 0;
      const peaks = summarizePeaks(pcm, { framesPerPeak: Math.max(1, Math.floor(frames / width)) });
      const mid = height / 2;
      const y = (v: number) => mid - Math.max(-1, Math.min(1, v)) * mid * 0.92;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = style.getPropertyValue("--line").trim() || "#444";
      ctx.fillRect(0, Math.floor(mid), width, 1);
      const accent = style.getPropertyValue("--accent").trim() || "#c8f";
      for (let i = 0; i < peaks.min.length; i++) {
        const x = Math.floor((i / peaks.min.length) * width);
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = accent;
        ctx.fillRect(x, y(peaks.max[i]!), 1, Math.max(1, y(peaks.min[i]!) - y(peaks.max[i]!)));
        ctx.globalAlpha = 1;
        const rms = peaks.rms[i]!;
        ctx.fillRect(x, y(rms), 1, Math.max(1, y(-rms) - y(rms)));
      }
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    return () => observer.disconnect();
  }, [pcm]);
  return <canvas ref={canvas} className="bounce-wave" aria-label={t("Rendered waveform", "算繪完成的波形")} role="img" />;
}

export function BounceIt() {
  const t = useText();
  const { machine, filter, delay, master } = useEngine();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [bounce, setBounce] = useState<Bounce | null>(null);
  // The offline machine is created inside `setup`; the action reaches it through this holder.
  const [offline] = useState<{ machine: DrumMachine | null }>({ machine: null });

  const render = async () => {
    setBusy(true);
    setError("");
    try {
      // Snapshot the live settings, then rebuild the same chain on an offline context.
      const bpm = machine.bpm.value;
      const patterns = new Map(machine.tracks.map((t) => [t.id, { steps: [...t.pattern.value], muted: t.muted.value }]));
      const settings = {
        frequency: filter.params.frequency.value,
        Q: filter.params.Q.value,
        filterWet: filter.params.wet.value,
        delayTime: delay.params.delayTime.value,
        feedback: delay.params.feedback.value,
        delayWet: delay.params.wet.value,
        gain: master.params.gain.value,
      };
      const barsSeconds = (BARS * BEATS_PER_BAR * 60) / bpm;
      const tail = settings.delayWet > 0 ? Math.min(3, settings.delayTime * 5 + 0.3) : 0.4;
      const buffer = await renderTimeline(
        {
          seconds: barsSeconds + tail,
          channels: 2,
          sampleRate: 44100,
          // The pattern loops, so silence the voices just before bar 5 would start.
          actions: [
            {
              at: barsSeconds - LOOK_AHEAD - 0.01,
              run: () => {
                for (const track of offline.machine!.tracks) track.muted.value = true;
              },
            },
          ],
        },
        (ctx, tickSource) => {
          const drums = new DrumMachine({ audioContext: ctx as unknown as AudioContext, kit: createDrumKit(ctx), bpm, tickSource });
          const f = new Filter(ctx, { frequency: settings.frequency, Q: settings.Q });
          f.params.wet.value = settings.filterWet;
          const d = new PingPongDelay(ctx, { delayTime: settings.delayTime, feedback: settings.feedback, wet: settings.delayWet });
          const out = new Channel(ctx, { gain: settings.gain });
          drums.connect(f).connect(d).connect(out).connect(ctx.destination);
          for (const track of drums.tracks) {
            const copy = patterns.get(track.id)!;
            track.pattern.value = copy.steps;
            track.muted.value = copy.muted;
          }
          offline.machine = drums;
          drums.play();
        },
      );
      offline.machine = null;
      const pcm = pcmFromAudioBuffer(buffer);
      setBounce({ pcm, blob: encodeWav(pcm, { bitDepth: 16 }), seconds: buffer.duration, bpm });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The render failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="effects-console bounce-console">
      <div className="console-panel-header">
        <span>{t("Offline render", "離線算繪")}</span>
        <span className="tool-label">renderTimeline</span>
      </div>
      <div className="effect-controls">
        <button className="console-button console-button--primary" disabled={busy} onClick={() => void render()}>
          {busy ? t("Rendering…", "算繪中…") : t(`Bounce ${BARS} bars`, `算繪 ${BARS} 小節`)}
          <span aria-hidden="true">●</span>
        </button>
        {bounce && (
          <button className="console-button" onClick={() => download(bounce.blob, `audiorective-beat-${Math.round(bounce.bpm)}bpm.wav`)}>
            {t("Download WAV", "下載 WAV")}
            <span aria-hidden="true">↓</span>
          </button>
        )}
      </div>
      {bounce ? (
        <Waveform pcm={bounce.pcm} />
      ) : (
        <div className="bounce-wave bounce-wave--empty">{t("Your bounce appears here.", "算繪完成後，波形會顯示在這裡。")}</div>
      )}
      <div className="console-readout">
        <span>{busy ? t("RENDERING", "算繪中") : bounce ? t("READY", "就緒") : t("IDLE", "待命")}</span>
        <span>
          {bounce
            ? `${bounce.seconds.toFixed(1)} S · ${Math.round(bounce.bpm)} BPM · ${(bounce.blob.size / 1024).toFixed(0)} KB`
            : t(`${BARS} BARS · CURRENT TEMPO AND FX`, `${BARS} 小節 · 目前速度與效果`)}
        </span>
      </div>
      {error && (
        <p className="demo-error" role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}

/* ---------- 06 / Open it in a DAW ---------- */

const GM_DRUM_CHANNEL = 9;

export function OpenInDaw() {
  const t = useText();
  const { machine } = useEngine();
  const [saved, setSaved] = useState<{ notes: number; bpm: number } | null>(null);
  const [error, setError] = useState("");

  const exportProject = () => {
    setError("");
    const bpm = machine.bpm.value;
    const project = new Project({ title: "Audiorective beat", bpm, signature: [4, 4] });
    try {
      let notes = 0;
      for (const track of machine.tracks) {
        const pattern = track.pattern.value;
        const events: { pitch: number; velocity: number; start: number; duration: number; channel: number }[] = [];
        for (let bar = 0; bar < BARS; bar++) {
          pattern.forEach((on, step) => {
            if (!on) return;
            // A step is a sixteenth: 0.25 beat from the clip start.
            events.push({
              pitch: DRUM_NOTES[track.id],
              velocity: 0.85,
              start: (bar * STEPS_PER_BAR + step) * 0.25,
              duration: 0.25,
              channel: GM_DRUM_CHANNEL,
            });
          });
        }
        notes += events.length;
        const lane = project.addTrack(track.label, "midi", { muted: track.muted.value });
        project.addMidiClip(lane.id, { notes: events, duration: BARS * BEATS_PER_BAR }, 0, { name: `${track.label} pattern` });
      }
      const bytes = saveDawProject(project);
      download(new Blob([bytes], { type: "application/octet-stream" }), `audiorective-beat-${Math.round(bpm)}bpm.dawproject`);
      setSaved({ notes, bpm: Math.round(bpm) });
    } catch (e) {
      setError(e instanceof Error ? e.message : "The export failed. Please try again.");
    } finally {
      project.dispose();
    }
  };

  return (
    <div className="effects-console daw-console">
      <div className="signal-path" aria-label={t("Export path", "匯出流程")}>
        <span>{t("Pattern", "節奏")}</span>
        <b>→</b>
        <span>{t("Project", "專案")}</span>
        <b>→</b>
        <span className="path-active">.dawproject</span>
      </div>
      <div className="effect-controls">
        <button className="console-button console-button--primary" onClick={exportProject}>
          {t("Download .dawproject", "下載 .dawproject")}
          <span aria-hidden="true">↓</span>
        </button>
        <p className="console-note daw-note">
          {t("Opens in Bitwig and other DAWs as four MIDI tracks, one per drum voice.", "用 Bitwig 等 DAW 開啟時，每種鼓聲各佔一軌，共四軌 MIDI。")}
        </p>
      </div>
      <div className="console-readout">
        <span>{saved ? t("SAVED", "已儲存") : t("READY", "就緒")}</span>
        <span>
          {saved
            ? t(
                `${machine.tracks.length} TRACKS · ${saved.notes} NOTES · ${saved.bpm} BPM`,
                `${machine.tracks.length} 軌 · ${saved.notes} 個音符 · ${saved.bpm} BPM`,
              )
            : t(`${BARS} BARS · 1 CLIP PER VOICE`, `${BARS} 小節 · 每種鼓聲一個片段`)}
        </span>
      </div>
      {error && (
        <p className="demo-error" role="alert">
          {t(error)}
        </p>
      )}
    </div>
  );
}
