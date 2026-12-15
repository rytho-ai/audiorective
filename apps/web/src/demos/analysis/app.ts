import { effect, pcmFromAudioBuffer } from "@audiorective/core";
import { WavePlayer } from "@audiorective/player";
import { catalog, defaultAnalyzerId, isGenericTag, type AnalysisKind, type AnalysisResults, type AnalyzerInfo } from "@audiorective/analysis";
import { chordLabel } from "@audiorective/analysis/chords";
import { PIECE, renderPiece } from "./piece";
import type { AnalysisMessage, AnalysisRequest } from "./analysis-worker";

const KINDS = ["onsets", "beats", "key", "chords", "tags", "loudness"] as const satisfies readonly AnalysisKind[];
type Kind = (typeof KINDS)[number];
const TITLES: Record<Kind, string> = { onsets: "Onsets", beats: "Beats", key: "Key", chords: "Chords", tags: "Tags", loudness: "Loudness" };
/** A dropped file longer than this is cut: the demo runs six models in your browser. */
const MAX_SECONDS = 60;

interface Row {
  kind: Kind;
  select: HTMLSelectElement;
  size: HTMLElement;
  bar: HTMLProgressElement;
  status: HTMLElement;
  worker?: Worker;
  run: number;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const mb = (bytes: number) => (bytes ? `${(bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0)} MB` : "no download");
const pct = (t: number, d: number) => `${((t / d) * 100).toFixed(3)}%`;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export function mountAnalysisDemo() {
  const context = new AudioContext();
  const player = new WavePlayer(context);
  player.output.connect(context.destination);
  const rows = new Map<Kind, Row>();
  const results: { [K in Kind]?: AnalysisResults[K] } = {};
  let pcm: ReturnType<typeof pcmFromAudioBuffer> | undefined;
  let duration = PIECE.seconds as number;

  // The select of each category lists the catalog, minus what a company site must not offer (the non-commercial madmom entries).
  const controls = $("controls");
  for (const kind of KINDS) {
    const choices: readonly AnalyzerInfo[] = catalog(kind).filter((info) => info.commercialUse && !info.copyleft);
    const row = el("div", "control");
    row.dataset.kind = kind;
    const label = el("label", "control-name", TITLES[kind]);
    const select = el("select");
    select.id = `pick-${kind}`;
    label.htmlFor = select.id;
    for (const info of choices) select.add(new Option(info.name, info.id));
    select.value = defaultAnalyzerId(kind);
    select.disabled = choices.length < 2;
    const size = el("span", "control-size");
    const bar = el("progress");
    bar.max = 1;
    bar.value = 0;
    bar.setAttribute("aria-label", `${TITLES[kind]} progress`);
    const status = el("span", "control-status", "idle");
    status.setAttribute("role", "status");
    row.append(label, select, size, bar, status);
    controls.append(row);
    const entry: Row = { kind, select, size, bar, status, run: 0 };
    rows.set(kind, entry);
    const showSize = () => {
      const info = choices.find((c) => c.id === select.value)!;
      size.textContent = mb(info.downloadBytes);
      size.title = `${info.license}${info.notes ? ` · ${info.notes}` : ""}`;
    };
    showSize();
    select.addEventListener("change", () => {
      showSize();
      if (pcm) void analyze(kind);
    });
  }

  function setStatus(row: Row, state: "idle" | "working" | "done" | "error", text: string) {
    row.status.textContent = text;
    row.status.parentElement!.dataset.state = state;
    if (state === "done") row.bar.value = 1;
    if (state === "idle") row.bar.value = 0;
    overall();
  }

  /** One status line for the readout, so a closed models panel still shows that analysis is running. */
  function overall() {
    const all = [...rows.values()];
    const states = all.map((r) => r.status.parentElement!.dataset.state);
    const working = states.filter((s) => s === "working").length;
    const done = states.filter((s) => s === "done").length;
    const failed = all.find((r) => r.status.parentElement!.dataset.state === "error");
    $("status").textContent = working
      ? `Analysing ${done}/${all.length} done · ${Math.round((all.reduce((n, r) => n + (r.status.parentElement!.dataset.state === "done" ? 1 : r.bar.hasAttribute("value") ? r.bar.value : 0), 0) / all.length) * 100)}%`
      : failed
        ? `${TITLES[failed.kind]} failed: ${failed.status.textContent}`
        : done === all.length
          ? "Analysis done"
          : done
            ? `${done}/${all.length} analysed`
            : pcm
              ? "Ready: press Analyze"
              : "Rendering the built-in piece…";
  }

  function analyze(kind: Kind): Promise<void> {
    const row = rows.get(kind)!;
    if (!pcm) return Promise.resolve();
    row.worker?.terminate(); // cancel: a network run cannot be interrupted
    const worker = (row.worker = new Worker(new URL("./analysis-worker.ts", import.meta.url), { type: "module" }));
    const id = ++row.run;
    const analyzerId = row.select.value as AnalysisRequest["analyzerId"];
    const info = catalog(kind).find((c) => c.id === analyzerId)!;
    setStatus(row, "working", info.downloadBytes ? `downloading ${mb(info.downloadBytes)}…` : "analysing…");
    row.bar.removeAttribute("value"); // indeterminate until the first progress event
    results[kind] = undefined;
    render();
    return new Promise((resolve) => {
      worker.onmessage = (event: MessageEvent<AnalysisMessage>) => {
        const m = event.data;
        if (m.id !== id) return;
        if (m.type === "progress") {
          row.bar.value = m.fraction;
          setStatus(
            row,
            "working",
            m.stage === "model"
              ? `downloading ${Math.round(m.fraction * 100)}% of ${mb(info.downloadBytes)}`
              : `${m.stage || "analysing"} ${Math.round(m.fraction * 100)}%`,
          );
        } else {
          worker.terminate();
          row.worker = undefined;
          if (m.type === "done") {
            (results as Record<Kind, unknown>)[kind] = m.result;
            setStatus(row, "done", `done in ${m.seconds.toFixed(1)} s`);
            render();
          } else setStatus(row, "error", m.message);
          resolve();
        }
      };
      worker.onerror = (e) => {
        setStatus(row, "error", e.message || "worker failed");
        resolve();
      };
      const channels = pcm!.channels.map((c) => c.slice()); // copies: the playback buffer keeps its own memory, the worker gets these
      worker.postMessage(
        { id, kind, analyzerId, channels, sampleRate: pcm!.sampleRate } satisfies AnalysisRequest,
        channels.map((c) => c.buffer),
      );
    });
  }

  const analyzeAll = () => Promise.all(KINDS.map(analyze)).then(() => void 0);

  // ---- the timeline: lanes share one time axis, one playhead
  const lanes = $("lanes");
  const laneBody = (name: string) => lanes.querySelector<HTMLElement>(`[data-lane="${name}"]`)!;

  function render() {
    const d = duration;
    // waveform is drawn separately; ticks and boxes are positioned by percent so the lanes resize with the page
    const onsets = laneBody("onsets");
    onsets.replaceChildren(...(results.onsets?.times ?? []).map((t) => Object.assign(el("i", "tick"), { style: `left:${pct(t, d)}` })));
    const beats = laneBody("beats");
    const downs = new Set((results.beats?.downbeats ?? []).map((t) => t.toFixed(3)));
    const nodes: HTMLElement[] = [];
    let bar = 0;
    for (const t of results.beats?.beats ?? []) {
      const down = downs.has(t.toFixed(3));
      const tick = el("i", down ? "tick down" : "tick");
      tick.style.left = pct(t, d);
      nodes.push(tick);
      if (down) {
        const n = el("b", "bar-no", String(++bar));
        n.style.left = pct(t, d);
        nodes.push(n);
      }
    }
    beats.replaceChildren(...nodes);
    const key = results.key;
    laneBody("key").replaceChildren(
      ...(key ? [Object.assign(el("span", "span key-span", `${key.tonic} ${key.mode}`), { title: `confidence ${key.confidence.toFixed(2)}` })] : []),
    );
    laneBody("chords").replaceChildren(
      ...(results.chords?.segments ?? []).map((s) => {
        const box = el("span", "span chord", chordLabel(s.label));
        box.style.left = pct(s.start, d);
        box.style.width = pct(s.end - s.start, d);
        box.title = `${s.label} · ${s.start.toFixed(1)}–${s.end.toFixed(1)} s`;
        return box;
      }),
    );
    // numbers and chips
    const b = results.beats;
    const l = results.loudness;
    const tags = (results.tags?.tags ?? []).filter((t) => !isGenericTag(t)).slice(0, 8);
    $("summary").replaceChildren(
      ...[
        ["Tempo", b?.bpm ? `${b.bpm.toFixed(1)} BPM` : "–"],
        ["Key", key ? `${key.tonic} ${key.mode}` : "–"],
        ["Onsets", results.onsets ? String(results.onsets.times.length) : "–"],
        ["Integrated", l?.integratedLUFS != null ? `${l.integratedLUFS.toFixed(1)} LUFS` : "–"],
        ["True peak", l?.truePeakDbTP != null ? `${l.truePeakDbTP.toFixed(1)} dBTP` : "–"],
        ["Sample peak", l?.samplePeakDbFS != null ? `${l.samplePeakDbFS.toFixed(1)} dBFS` : "–"],
      ].map(([k, v]) => {
        const item = el("div", "stat");
        item.append(el("dt", undefined, k), el("dd", undefined, v));
        return item;
      }),
    );
    $("tags").replaceChildren(...tags.map((t) => Object.assign(el("li", "chip", t.label), { title: `score ${t.score.toFixed(2)}` })));
    $("tags-empty").hidden = tags.length > 0;
  }

  function drawWave(buffer: AudioBuffer) {
    const canvas = $<HTMLCanvasElement>("wave");
    const width = canvas.clientWidth * devicePixelRatio;
    const height = canvas.clientHeight * devicePixelRatio;
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d")!;
    const data = buffer.getChannelData(0);
    const per = data.length / width;
    g.fillStyle = getComputedStyle(canvas).getPropertyValue("--wave") || "#8dbda8";
    for (let x = 0; x < width; x++) {
      let peak = 0;
      for (let i = Math.floor(x * per); i < Math.floor((x + 1) * per); i++) peak = Math.max(peak, Math.abs(data[i]!));
      const h = Math.max(1, peak * height * 0.9);
      g.fillRect(x, (height - h) / 2, 1, h);
    }
  }

  // ---- loading audio
  let loadToken = 0;
  async function use(buffer: AudioBuffer, name: string, builtIn = false) {
    const token = ++loadToken;
    const limit = Math.min(buffer.length, Math.floor(MAX_SECONDS * buffer.sampleRate));
    let source = buffer;
    if (limit < buffer.length) {
      source = context.createBuffer(buffer.numberOfChannels, limit, buffer.sampleRate);
      for (let c = 0; c < buffer.numberOfChannels; c++) source.getChannelData(c).set(buffer.getChannelData(c).subarray(0, limit));
    }
    for (const row of rows.values()) {
      row.worker?.terminate();
      row.worker = undefined;
      setStatus(row, "idle", "idle");
      delete results[row.kind];
    }
    await player.load(source);
    if (token !== loadToken) return;
    duration = source.duration;
    pcm = pcmFromAudioBuffer(source);
    $("source-name").textContent =
      `${name} · ${source.duration.toFixed(1)} s${limit < buffer.length ? ` (first ${MAX_SECONDS} s of ${buffer.duration.toFixed(0)} s)` : ""}`;
    $("reset").hidden = builtIn;
    overall();
    $<HTMLButtonElement>("analyze").disabled = false;
    $<HTMLButtonElement>("play").disabled = false;
    drawWave(source);
    render();
  }

  $("analyze").addEventListener("click", () => void analyzeAll());
  $("play").addEventListener("click", () => void (player.cells.isPlaying.value ? player.pause() : player.play()));
  const toggle = $<HTMLButtonElement>("models-toggle");
  toggle.addEventListener("click", () => {
    const open = $("models").hidden;
    $("models").hidden = !open;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.setAttribute("aria-pressed", String(open));
  });
  const builtIn = () => void renderPiece().then((b) => use(b, "Built-in piece: C Am F G, 120 BPM", true));
  $("reset").addEventListener("click", builtIn);
  const file = $<HTMLInputElement>("file");
  const loadFile = async (f: File) => {
    try {
      await use(await context.decodeAudioData(await f.arrayBuffer()), f.name);
    } catch (e) {
      $("status").textContent = `Could not decode ${f.name}: ${e instanceof Error ? e.message : e}`;
    }
  };
  file.addEventListener("change", () => file.files?.[0] && void loadFile(file.files[0]));
  const drop = $("lanes-frame");
  drop.addEventListener("dragover", (e) => e.preventDefault());
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    const f = e.dataTransfer?.files[0];
    if (f) void loadFile(f);
  });
  lanes.addEventListener("pointerdown", (e) => {
    const rect = lanes.getBoundingClientRect();
    player.seek(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)) * duration);
  });

  // ---- playhead
  const head = $("playhead");
  const clock = $("clock");
  let frame = 0;
  const tick = () => {
    const t = player.position;
    head.style.left = pct(t, duration);
    clock.textContent = `${t.toFixed(1)} / ${duration.toFixed(1)} s`;
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  const stopPlayLabel = effect(() => void ($("play").textContent = player.cells.isPlaying.value ? "Pause" : "Play"));
  window.addEventListener("resize", () => player.buffer && drawWave(player.buffer));

  builtIn();

  return () => {
    cancelAnimationFrame(frame);
    stopPlayLabel();
    for (const row of rows.values()) row.worker?.terminate();
    player.dispose();
    void context.close();
  };
}
