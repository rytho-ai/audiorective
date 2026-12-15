import { effect, pcmFromAudioBuffer } from "@audiorective/core";
import { LiveLoudness } from "@audiorective/analysis/live";
import { noteName } from "@audiorective/analysis/pitch";
import { WavePlayer } from "@audiorective/player";
import { catalog, defaultAnalyzerId, isGenericTag, type AnalysisKind, type AnalysisResults, type AnalyzerInfo } from "@audiorective/analysis";
import { chordLabel } from "@audiorective/analysis/chords";
import { PIECE, renderPiece } from "./piece";
import { beatAt, chordAt, noteAt, pitchNotes, type NoteSpan } from "./follow";
import type { MelImage } from "./spectro";
import type { AnalysisMessage, AnalysisRequest } from "./analysis-worker";

const KINDS = ["onsets", "beats", "key", "chords", "pitch", "tags", "loudness", "spectrogram"] as const;
type Kind = (typeof KINDS)[number];
const TITLES: Record<Kind, string> = {
  onsets: "Onsets",
  beats: "Beats",
  key: "Key",
  chords: "Chords",
  pitch: "Melody",
  tags: "Tags",
  loudness: "Loudness",
  spectrogram: "Spectrogram",
};
/** One entry of a category's select; the spectrogram is not a catalog analyzer, so it has the one built-in entry below. */
interface Choice {
  id: string;
  name: string;
  downloadBytes: number;
  license: string;
  notes?: string | undefined;
}
const SPECTROGRAM: Choice = {
  id: "spectrogram/mel",
  name: "Mel spectrogram",
  downloadBytes: 0,
  license: "built in",
  notes: "STFT and mel bands from the package's spectral helpers",
};
// The selects list the catalog, minus what a company site must not offer (the non-commercial madmom entries).
const choicesOf = (kind: Kind): readonly Choice[] =>
  kind === "spectrogram" ? [SPECTROGRAM] : catalog(kind).filter((info: AnalyzerInfo) => info.commercialUse && !info.copyleft);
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
  // A pass-through tap on the playback output feeds the live loudness meter; until its worklet is ready the audio passes unmetered.
  const meter = new LiveLoudness(context);
  meter.ready.catch(() => undefined);
  player.output.connect(meter.input);
  meter.output.connect(context.destination);
  const rows = new Map<Kind, Row>();
  const results: { [K in AnalysisKind]?: AnalysisResults[K] } & { spectrogram?: MelImage } = {};
  let notes: NoteSpan[] = [];
  let pcm: ReturnType<typeof pcmFromAudioBuffer> | undefined;
  let duration = PIECE.seconds as number;
  let started = false; // analysis of the current source has been launched (by Analyze or the first Play)

  // The select of each category lists the catalog, minus what a company site must not offer (the non-commercial madmom entries).
  const controls = $("controls");
  for (const kind of KINDS) {
    const choices = choicesOf(kind);
    const row = el("div", "control");
    row.dataset.kind = kind;
    const label = el("label", "control-name", TITLES[kind]);
    const select = el("select");
    select.id = `pick-${kind}`;
    label.htmlFor = select.id;
    for (const info of choices) select.add(new Option(info.name, info.id));
    select.value = kind === "spectrogram" ? SPECTROGRAM.id : defaultAnalyzerId(kind);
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
    const info = choicesOf(kind).find((c) => c.id === analyzerId)!;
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
            arrive(kind);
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

  const analyzeAll = () => {
    started = true;
    return Promise.all(KINDS.map(analyze)).then(() => void 0);
  };

  /** A lane animates in when its analyzer finishes. */
  const LANE_OF: Partial<Record<Kind, string>> = {
    spectrogram: "spec",
    onsets: "onsets",
    beats: "beats",
    key: "key",
    chords: "chords",
    pitch: "pitch",
  };
  function arrive(kind: Kind) {
    const name = LANE_OF[kind];
    if (!name) return;
    const lane = laneBody(name);
    lane.classList.remove("arrive");
    void lane.offsetWidth;
    lane.classList.add("arrive");
    lane.addEventListener("animationend", () => lane.classList.remove("arrive"), { once: true });
  }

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
    // melody: notes as short bars at their pitch height
    notes = pitchNotes(results.pitch?.frames ?? [], results.pitch?.hop ?? 0.01);
    const lo = Math.min(...notes.map((n) => n.midi)) - 1;
    const span = Math.max(12, Math.max(...notes.map((n) => n.midi)) + 1 - lo);
    laneBody("pitch").replaceChildren(
      ...notes.map((n) => {
        const bar = el("i", "note");
        bar.style.left = pct(n.start, d);
        bar.style.width = pct(n.end - n.start, d);
        bar.style.top = `calc(${((1 - (n.midi - lo) / span) * 84 + 8).toFixed(1)}% - 2px)`;
        bar.title = `${noteName(n.midi)} · ${n.start.toFixed(1)}–${n.end.toFixed(1)} s`;
        return bar;
      }),
    );
    drawSpectrogram(results.spectrogram);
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

  /** The mel image as a canvas of one pixel per column and row, stretched by CSS; the ramp runs from the page background to the accent. */
  function drawSpectrogram(image?: MelImage) {
    const canvas = $<HTMLCanvasElement>("spec");
    const g = canvas.getContext("2d")!;
    if (!image || !image.columns) return void g.clearRect(0, 0, canvas.width, canvas.height);
    const rgb = (name: string) => {
      const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      probe.fillStyle = getComputedStyle(canvas).getPropertyValue(name).trim() || "#000";
      probe.fillRect(0, 0, 1, 1);
      return [...probe.getImageData(0, 0, 1, 1).data];
    };
    const from = rgb("--bg");
    const to = rgb("--accent");
    canvas.width = image.columns;
    canvas.height = image.bins;
    const pixels = g.createImageData(image.columns, image.bins);
    for (let x = 0; x < image.columns; x++)
      for (let b = 0; b < image.bins; b++) {
        const t = (image.data[x * image.bins + b]! / 255) ** 1.4;
        const at = ((image.bins - 1 - b) * image.columns + x) * 4; // low frequencies at the bottom
        for (let c = 0; c < 3; c++) pixels.data[at + c] = from[c]! + (to[c]! - from[c]!) * t;
        pixels.data[at + 3] = 255;
      }
    g.putImageData(pixels, 0, 0);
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
    started = false;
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
  $("play").addEventListener("click", () => {
    if (player.cells.isPlaying.value) return void player.pause();
    void player.play();
    // One click does everything: the first Play of a source starts its analysis (models download, shown in the readout and under Choose models).
    if (!started && pcm) void analyzeAll();
  });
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

  // ---- the "now" display: the song as the analysis reads it at the playhead
  const now = $("now");
  const pips = [...now.querySelectorAll<HTMLElement>(".an-pip")];
  const text = (id: string, value: string) => {
    const node = $(id);
    if (node.textContent !== value) node.textContent = value;
  };
  const meterRows = ["momentary", "short"].map((id) => ({
    fill: $(`meter-${id}`).querySelector<HTMLElement>(".an-meter-fill")!,
    value: $(`meter-${id}`).querySelector<HTMLElement>(".an-meter-value")!,
  }));
  /** Momentary (400 ms) and short-term (3 s) LUFS as two bars from -60 to 0. */
  function meters() {
    const levels = meter.cells.levels.value;
    [levels.momentaryLUFS, levels.shortTermLUFS].forEach((lufs, i) => {
      const row = meterRows[i]!;
      const on = player.cells.isPlaying.value && lufs !== null && Number.isFinite(lufs);
      row.fill.style.transform = `scaleX(${on ? Math.min(1, Math.max(0, (lufs + 60) / 60)).toFixed(3) : 0})`;
      text2(row.value, on ? `${lufs.toFixed(1)} LUFS` : "–");
    });
  }
  const text2 = (node: HTMLElement, value: string) => {
    if (node.textContent !== value) node.textContent = value;
  };
  function follow(t: number) {
    const chords = results.chords?.segments;
    const beats = results.beats;
    const live = Boolean(chords || beats || results.key);
    now.dataset.state = live ? "live" : "idle";
    if (!live) {
      const busy = started && [...rows.values()].some((r) => r.status.parentElement!.dataset.state === "working");
      text("now-chord", busy ? "Reading…" : "Ready");
      text("now-next", "–");
      text(
        "now-note",
        busy
          ? "Analysing. The song appears here as each analyzer finishes."
          : "Press Play. The analysis runs first, then the song is read as it goes.",
      );
    } else {
      const c = chords ? chordAt(chords, t) : undefined;
      const label = c?.current ? chordLabel(c.current.label) : chords ? "–" : "…";
      text("now-chord", label);
      text("now-next", c?.next ? chordLabel(c.next.label) : "–");
    }
    const n = noteAt(notes, t);
    text("now-melody", n ? noteName(n.midi) : "–");
    meters();
    text("now-key", results.key ? `${results.key.tonic} ${results.key.mode}` : "–");
    text("now-tempo", beats?.bpm ? `${Math.round(beats.bpm)} BPM` : "–");
    // beat pulse: bright on the beat, decaying over about a third of a second; the downbeat is outlined
    const b = beats ? beatAt(beats.beats, beats.downbeats, t) : undefined;
    const pulse = b && b.index >= 0 && player.cells.isPlaying.value ? Math.exp(-b.phase * 9) : 0;
    now.style.setProperty("--pulse", pulse.toFixed(3));
    pips.forEach((pip, i) => {
      const slot = b && b.index >= 0 ? (b.inBar ?? b.index) % pips.length : -1;
      pip.classList.toggle("on", slot === i && pulse > 0.02);
      pip.classList.toggle("down", i === 0 && b?.inBar !== undefined);
    });
  }

  // ---- playhead
  const head = $("playhead");
  const clock = $("clock");
  let frame = 0;
  const tick = () => {
    const t = player.position;
    head.style.left = pct(t, duration);
    clock.textContent = `${t.toFixed(1)} / ${duration.toFixed(1)} s`;
    follow(t);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  const stopPlayLabel = effect(() => void ($("play").textContent = player.cells.isPlaying.value ? "Pause" : "Play"));
  window.addEventListener("resize", () => player.buffer && drawWave(player.buffer));

  builtIn();

  return () => {
    cancelAnimationFrame(frame);
    stopPlayLabel();
    meter.dispose();
    for (const row of rows.values()) row.worker?.terminate();
    player.dispose();
    void context.close();
  };
}
