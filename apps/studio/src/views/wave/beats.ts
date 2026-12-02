/**
 * Beats in the Waveform tab: Analyze beats (Beat This! in a Worker), the beat ruler above the waveform with its tempo controls,
 * and Warp to project tempo. The grid is saved with the song (the `studio.beats` extension, keyed by clip id, in recording seconds),
 * and every change is one undo step through `project.edit`.
 */
import { cell, effect, untracked, type ReadonlyCell } from "@audiorective/core";
import { audioClipTimeMap, type AudioClip } from "@audiorective/daw/project";
import type { WaveformHandle } from "@audiorective/widgets/waveform";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import {
  beatGridsExtension,
  bpmOf,
  doubleGrid,
  extendGrid,
  gridWeakness,
  gridFromAnalysis,
  halveGrid,
  nearest,
  planWarp,
  refineBeats,
  setBarOne,
  setBeatsPerBar,
  tapTempo,
  withTempo,
  type BeatGrid,
} from "./beat-grid";
import { absoluteModelUrl, cacheGet, cachePut, checkModel, hashAudio, runAnalysis, DEFAULT_MODEL_URL, type AnalyzeRun } from "./beat-analysis";

export interface BeatsOptions {
  app: App;
  /** The clip as it is now (the tab is rebuilt when it changes, so this is the clip the tab was built for). */
  clip: AudioClip;
  wave: WaveformHandle;
  /** The empty strip above the waveform the ruler draws into, and the row the controls go in. */
  ruler: HTMLElement;
  row: HTMLElement;
  /** Stretch the clip to `ratio` with these anchors as one undo step (the tab's existing warp path). */
  warp(ratio: number, anchors: readonly { sourceFrame: number; outputFrame: number }[], label: string): Promise<void>;
  /** Warp is possible: the engine is loaded and no stretch job runs. */
  canWarp: ReadonlyCell<boolean>;
  /** Show warp markers once a warp has been applied. */
  showMarkers(): void;
  fail(e: unknown): void;
}

/** Sizes above this ask before downloading (the small model is 10.5 MB; the large one 83 MB). */
const BIG_MODEL = 30e6;
const approved = new Set<string>();
let warpEvery: "beat" | "bar" = "beat";

const fmtBpm = (bpm: number): string => (Math.abs(bpm - Math.round(bpm)) < 0.05 ? String(Math.round(bpm)) : bpm.toFixed(1));

export function buildBeats(o: BeatsOptions): () => void {
  const { app, clip, wave, ruler, row } = o;
  const project = app.project;
  const d = disposer();
  const grids = project.extension(beatGridsExtension);
  const src = clip.stretch?.source ?? clip;
  const origin = src.sourceOffset;
  const sr = clip.sampleRate;
  const sourceFrames = src.media ? src.frameCount : src.channels![0]!.length;
  const map = audioClipTimeMap(clip);
  const toOutput = (rec: number) => map.sourceToOutput(rec - origin);
  const span: [number, number] = [origin, origin + sourceFrames / sr];
  const gridNow = (): BeatGrid | undefined => grids.value.clips[clip.id];
  const clipSeconds = sourceFrames / sr;
  /** Why the grid should not steer a warp (null: it can). */
  const weakOf = (g: BeatGrid) => gridWeakness(g.beats, clipSeconds);

  const edit = (label: string, next: BeatGrid | null) => {
    project.edit(
      label,
      () =>
        grids.update((draft) => {
          if (next) draft.clips[clip.id] = next;
          else delete draft.clips[clip.id];
        }),
      { author: app.author },
    );
    void app.ws.flush().catch(o.fail);
  };

  // ---------------------------------------------------------------- controls
  const status = h("span", { class: "wv-mode", "data-role": "beat-status", "aria-live": "polite" });
  const setStatus = (text: string, tone: "info" | "error" = "info") => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const analyzeBtn = h("button", {
    class: "pill sm primary",
    "data-role": "beat-analyze",
    title: t("wave.beats.analyze.title"),
  }) as HTMLButtonElement;
  const goBtn = h("button", { class: "pill sm primary", "data-role": "beat-go", text: t("wave.beats.model.go"), hidden: true }) as HTMLButtonElement;
  const cancelBtn = h("button", { class: "pill sm", "data-role": "beat-cancel", text: t("wave.beats.cancel"), hidden: true }) as HTMLButtonElement;
  const bar = h("span", { class: "wv-bar", hidden: true }, h("i", {}));
  const bpmOut = h("strong", { class: "wv-bpm", "data-role": "beat-bpm" });
  const summary = h("span", { class: "wv-meta", "data-role": "beat-summary" });
  const weakNote = h("span", { class: "wv-mode", "data-role": "beat-weak", "data-tone": "error", role: "status", hidden: true });
  const x2 = h("button", {
    class: "pill sm",
    "data-role": "beat-x2",
    text: t("wave.beats.x2"),
    title: t("wave.beats.x2.title"),
  }) as HTMLButtonElement;
  const half = h("button", {
    class: "pill sm",
    "data-role": "beat-half",
    text: t("wave.beats.half"),
    title: t("wave.beats.half.title"),
  }) as HTMLButtonElement;
  const tap = h("button", {
    class: "pill sm",
    "data-role": "beat-tap",
    title: t("wave.beats.tap.title"),
    text: t("wave.beats.tap"),
  }) as HTMLButtonElement;
  const bar1 = h("button", {
    class: "pill sm",
    "data-role": "beat-bar1",
    text: t("wave.beats.bar1"),
    title: t("wave.beats.bar1.title"),
  }) as HTMLButtonElement;
  const perBar = h("input", {
    type: "number",
    min: "1",
    max: "16",
    step: "1",
    "data-role": "beat-per-bar",
    "aria-label": t("wave.beats.perBar"),
  }) as HTMLInputElement;
  const perBarField = h("label", { class: "wv-field" }, t("wave.beats.perBar"), perBar);
  const chips = h("span", { class: "wv-chips", role: "group", "aria-label": t("wave.beats.candidates") });
  const modeSeg = h(
    "span",
    { class: "seg", "data-role": "beat-warp-mode", role: "group", "aria-label": t("wave.beats.warp.mode") },
    ...(["beat", "bar"] as const).map((m) =>
      h("button", {
        class: "pill sm",
        "data-value": m,
        text: t(m === "beat" ? "wave.beats.warp.beat" : "wave.beats.warp.bar"),
        onclick: () => {
          warpEvery = m;
          syncMode();
        },
      }),
    ),
  );
  const syncMode = () => modeSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === warpEvery)));
  const warpBtn = h("button", { class: "pill sm primary", "data-role": "beat-warp", text: t("wave.beats.warp") }) as HTMLButtonElement;
  const clearBtn = h("button", { class: "pill sm", "data-role": "beat-clear", text: t("wave.beats.clear") }) as HTMLButtonElement;
  const grow = h("span", { class: "spacer" });
  row.append(
    analyzeBtn,
    goBtn,
    bar,
    cancelBtn,
    status,
    bpmOut,
    summary,
    weakNote,
    x2,
    half,
    tap,
    bar1,
    perBarField,
    chips,
    grow,
    modeSeg,
    warpBtn,
    clearBtn,
  );
  d.add(() => row.replaceChildren());
  syncMode();

  // ---------------------------------------------------------------- analysis
  let run: AnalyzeRun | undefined;
  const busy = cell(false);
  const selected = cell<number | null>(null); // recording seconds of the beat picked on the ruler

  const setProgress = (fraction: number | null) => {
    bar.hidden = fraction === null;
    if (fraction !== null) (bar.firstElementChild as HTMLElement).style.width = `${Math.round(fraction * 100)}%`;
  };

  async function readMono(): Promise<Float32Array> {
    const channels = src.media ? await src.media.readFrames(src.startFrame, src.frameCount) : src.channels!;
    const mono = new Float32Array(channels[0]!.length);
    for (const ch of channels) for (let i = 0; i < mono.length; i++) mono[i]! += ch[i]!;
    if (channels.length > 1) for (let i = 0; i < mono.length; i++) mono[i]! /= channels.length;
    return mono;
  }

  async function analyze(confirmed = false) {
    if (busy.value) return;
    const modelUrl = app.settings.analysisModelUrl.value;
    busy.value = true;
    goBtn.hidden = true;
    setProgress(0);
    setStatus(t("wave.beats.stage.read"));
    try {
      const mono = await readMono();
      const hash = `${await hashAudio(mono, sr)}|${absoluteModelUrl(modelUrl)}`;
      let result = await cacheGet(hash);
      let cached = false;
      if (result) cached = true;
      else {
        const model = await checkModel(modelUrl);
        if (!model.ok) {
          setStatus(t(model.reason === "missing" ? "wave.beats.model.missing" : "wave.beats.model.network", { url: modelUrl }), "error");
          return;
        }
        if (modelUrl !== DEFAULT_MODEL_URL && model.bytes > BIG_MODEL && !confirmed && !approved.has(modelUrl)) {
          setStatus(t("wave.beats.model.big", { mb: Math.round(model.bytes / 1e6) }));
          goBtn.hidden = false;
          return;
        }
        approved.add(modelUrl);
        cancelBtn.hidden = false;
        run = runAnalysis(mono.slice(), sr, modelUrl, (stage, fraction) => {
          setProgress(fraction);
          setStatus(t(`wave.beats.stage.${stage}`, { pct: Math.round(fraction * 100) }));
        });
        result = await run.result;
        await cachePut(hash, result);
      }
      // snap the model's 20 ms beats to the hits they belong to; downbeats follow their beat
      // fewer than two beats still saves a (weak, empty) grid, so the weak message shows and a tapped tempo can fill it
      const fine = refineBeats(mono, sr, result.beats);
      const down = result.downbeats.map((b) => fine[nearest(result.beats, b)] ?? b);
      // a trustworthy detection is extended over the whole clip (the model misses the edge beats); a weak one is kept as found
      const found = gridFromAnalysis({ ...result, beats: fine, downbeats: down }, origin, hash);
      edit(t("wave.beats.edit.analyze"), weakOf(found) ? found : extendGrid(found, span[0], span[1]));
      selected.value = null;
      const seconds = sourceFrames / sr;
      setStatus(seconds < 10 ? t("wave.beats.short", { s: seconds.toFixed(1) }) : cached ? t("wave.beats.cached") : "");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") setStatus("");
      else {
        o.fail(e);
        setStatus(t("wave.beats.failed", { message: e instanceof Error ? e.message : String(e) }), "error");
      }
    } finally {
      run = undefined;
      busy.value = false;
      cancelBtn.hidden = true;
      setProgress(null);
    }
  }
  analyzeBtn.onclick = () => void analyze();
  goBtn.onclick = () => void analyze(true);
  cancelBtn.onclick = () => run?.cancel();
  d.add(() => run?.cancel());

  // ---------------------------------------------------------------- edits
  const apply = (label: string, fn: (g: BeatGrid) => BeatGrid) => {
    const g = gridNow();
    if (!g) return;
    const next = fn(g);
    if (next !== g) edit(label, next);
  };
  x2.onclick = () => apply(t("wave.beats.edit.x2"), doubleGrid);
  half.onclick = () => apply(t("wave.beats.edit.half"), halveGrid);
  bar1.onclick = () => {
    apply(t("wave.beats.edit.bar1"), (g) => (selected.value === null ? g : setBarOne(g, nearest(g.beats, selected.value))));
  };
  perBar.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") perBar.blur();
  });
  perBar.addEventListener("change", () => {
    const n = Math.round(perBar.valueAsNumber);
    apply(t("wave.beats.edit.perBar"), (g) => (Number.isFinite(n) && n >= 1 && n <= 16 && n !== g.beatsPerBar ? setBeatsPerBar(g, n) : g));
    syncControls();
  });
  clearBtn.onclick = () => edit(t("wave.beats.edit.clear"), null);

  // tap tempo: the grid changes once, a moment after the last tap
  let taps: number[] = [];
  let tapTimer: ReturnType<typeof setTimeout> | undefined;
  tap.onclick = () => {
    const r = tapTempo([...taps, performance.now()]);
    taps = r.taps;
    clearTimeout(tapTimer);
    tap.textContent = r.bpm ? `${t("wave.beats.tap")} ${fmtBpm(r.bpm)}` : t("wave.beats.tap.count", { n: taps.length });
    tapTimer = setTimeout(() => {
      const bpm = tapTempo(taps).bpm;
      taps = [];
      tap.textContent = t("wave.beats.tap");
      if (bpm) apply(t("wave.beats.edit.tap"), (g) => withTempo(g, bpm, span[0], span[1], !weakOf(g)));
    }, 900);
  };
  d.add(() => clearTimeout(tapTimer));

  // ---------------------------------------------------------------- warp
  warpBtn.onclick = () => {
    const g = gridNow();
    if (!g) return;
    if (weakOf(g)) return setStatus(t("wave.beats.warp.weak"), "error");
    const [num, den] = project.signature;
    const times = (warpEvery === "beat" ? g.beats : g.downbeats).map((b) => b - origin).filter((s) => s >= 0);
    const plan = planWarp({
      times,
      sampleRate: sr,
      sourceFrames,
      outputOf: (s) => map.sourceToOutput(s),
      clipStart: project.clipTimeSeconds(clip),
      tempo: project.tempoMap,
      step: warpEvery === "beat" ? 1 : (num * 4) / den,
    });
    if ("refused" in plan) return setStatus(t(`wave.beats.warp.refused.${plan.refused}`), "error");
    o.showMarkers();
    void o.warp(plan.ratio, plan.anchors, t("wave.beats.edit.warp"));
  };

  // ---------------------------------------------------------------- ruler + lines over the waveform
  let redraw = () => {};
  let clientXToTime: ((x: number) => number) | undefined;
  const ticks = h("div", { class: "wv-ruler-ticks" });
  ruler.append(ticks);
  ruler.setAttribute("aria-label", t("wave.beats.ruler"));
  d.add(() => (ruler.replaceChildren(), (ruler.hidden = true)));
  const attachment = wave.attach({
    attach(ctx) {
      const lines = h("div", { class: "wv-beat-lines" });
      ctx.mountOverlay(lines);
      clientXToTime = (x) => ctx.clientXToTime(x);
      redraw = () => {
        const g = gridNow();
        ruler.hidden = !g;
        if (!g) {
          ticks.replaceChildren();
          lines.replaceChildren();
          return;
        }
        const vp = ctx.getViewport();
        // the strip sits over exactly the waveform's viewport (it is inset from the tab's edges)
        const box = ctx.getViewportRect();
        const edge = ruler.getBoundingClientRect().left;
        ticks.style.left = `${box.left - edge}px`;
        ticks.style.width = `${box.width}px`;
        const left = vp.scrollLeft;
        const right = left + vp.width;
        const downs = new Set(g.downbeats);
        const barOf = new Map(g.downbeats.map((b, i) => [b, i + 1]));
        const mid = Math.max(0, (g.beats.length >> 1) - 1);
        const gap = g.beats.length > 1 ? ctx.timeToX(toOutput(g.beats[mid + 1]!)) - ctx.timeToX(toOutput(g.beats[mid]!)) : 99;
        const showBeats = gap >= 5;
        const tickFrag = document.createDocumentFragment();
        const lineFrag = document.createDocumentFragment();
        let lastLabel = -1e9;
        for (const rec of g.beats) {
          const s = rec - origin;
          if (s < 0 || s > map.sourceDuration) continue;
          const x = ctx.timeToX(map.sourceToOutput(s));
          if (x < left - 40 || x > right + 40) continue;
          const isDown = downs.has(rec);
          if (!isDown && !showBeats) continue;
          const sel = selected.value !== null && Math.abs(selected.value - rec) < 1e-6;
          const tick = h("i", { class: `wv-tick${isDown ? " down" : ""}${sel ? " sel" : ""}` });
          tick.style.left = `${x - left}px`;
          if (isDown && x - lastLabel >= 28) {
            lastLabel = x;
            tick.append(h("b", {}, String(barOf.get(rec))));
          }
          tickFrag.append(tick);
          const line = h("i", { class: `wv-line${isDown ? " down" : ""}` });
          line.style.left = `${x}px`;
          lineFrag.append(line);
        }
        ticks.replaceChildren(tickFrag);
        lines.replaceChildren(lineFrag);
      };
      const stops = [ctx.onViewportChange(() => redraw()), ctx.onDataChange(() => redraw())];
      redraw();
      return () => {
        stops.forEach((s) => s());
        lines.remove();
        redraw = () => {};
        clientXToTime = undefined;
      };
    },
  });
  d.add(() => attachment.dispose());
  ruler.addEventListener("click", (e) => {
    const g = gridNow();
    if (!g || !clientXToTime) return;
    const out = clientXToTime(e.clientX);
    const rec = origin + map.outputToSource(out);
    const i = nearest(g.beats, rec);
    const hit = i >= 0 ? g.beats[i]! : null;
    const px = hit === null ? Infinity : Math.abs(out - toOutput(hit)) * wave.getViewport().pixelsPerSecond;
    selected.value = hit !== null && px <= 14 ? hit : null;
  });
  ruler.title = t("wave.beats.bar1.title");

  // ---------------------------------------------------------------- state -> controls
  function syncControls() {
    const g = gridNow();
    const on = !!g;
    for (const el of [bpmOut, summary, weakNote, x2, half, tap, bar1, perBarField, chips, modeSeg, warpBtn, clearBtn]) el.hidden = !on;
    analyzeBtn.textContent = on ? t("wave.beats.reanalyze") : t("wave.beats.analyze");
    analyzeBtn.classList.toggle("primary", !on);
    analyzeBtn.disabled = busy.value;
    if (!g) return;
    const bpm = bpmOf(g);
    const weak = weakOf(g);
    weakNote.hidden = !weak;
    weakNote.textContent = weak ? t("wave.beats.weak") : "";
    bpmOut.hidden = !!weak; // the tempo of a weak detection is a guess, so it is not shown as a fact
    bpmOut.textContent = t("wave.beats.bpm", { bpm: fmtBpm(bpm) });
    summary.textContent = t("wave.beats.summary", { beats: g.beats.length, bars: g.downbeats.length });
    if (document.activeElement !== perBar) perBar.value = String(g.beatsPerBar);
    const seen: number[] = bpm ? [bpm] : [];
    chips.replaceChildren(
      ...g.candidates
        .filter((c) => !seen.some((s) => Math.abs(s - c.bpm) / c.bpm < 0.03) && (seen.push(c.bpm), true))
        .map((c) =>
          h("button", {
            class: "pill sm",
            "data-role": "beat-candidate",
            "data-bpm": String(c.bpm),
            text: `${fmtBpm(c.bpm)} BPM`,
            title: t("wave.beats.candidate.title", { bpm: fmtBpm(c.bpm) }),
            onclick: () =>
              apply(t("wave.beats.edit.candidate", { bpm: fmtBpm(c.bpm) }), (cur) => withTempo(cur, c.bpm, span[0], span[1], !weakOf(cur))),
          }),
        ),
    );
    chips.hidden = chips.childElementCount === 0;
    bar1.disabled = selected.value === null;
    const tempo = project.tempoMap.initialBpm;
    warpBtn.title = weak
      ? t("wave.beats.warp.weak")
      : o.canWarp.value
        ? t("wave.beats.warp.title", { bpm: fmtBpm(tempo) })
        : t("wave.beats.warp.off");
    warpBtn.disabled = !o.canWarp.value || busy.value || !!weak;
    x2.disabled = half.disabled = tap.disabled = busy.value;
  }
  d.add(
    effect(() => {
      grids.value; // tracked: edits, undo, redo, open
      selected.value;
      busy.value;
      o.canWarp.value;
      project.tempoMap;
      app.settings.language.value;
      untracked(() => {
        syncControls();
        redraw();
      });
    }),
  );
  return () => d.run();
}
