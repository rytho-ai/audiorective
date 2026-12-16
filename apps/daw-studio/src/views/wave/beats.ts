/**
 * Beats in the Waveform tab: Analyze beats (Beat This! in a Worker), the beat ruler above the waveform with its tempo controls,
 * and the auto-warp that follows a trusted analysis: the clip is warped onto the song's bars (`warpFromBeats`) so it follows the tempo, in the same
 * undo step as the analysis. Warp to project tempo does the same again from the saved grid. The grid is saved with the song (the `studio.beats`
 * extension, keyed by clip id, in recording seconds), and every change is one undo step through `project.edit`.
 */
import { cell, effect, untracked } from "@audiorective/core";
import type { AudioClip } from "@audiorective/daw/project";
import type { WaveformHandle } from "@audiorective/widgets/waveform";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import {
  beatGridsExtension,
  bpmOf,
  doubleGrid,
  gridWeakness,
  halveGrid,
  nearest,
  setBarOne,
  setBeatsPerBar,
  tapTempo,
  withTempo,
  type BeatGrid,
} from "./beat-grid";
import type { AnalyzeRun } from "./beat-analysis";
import { detectClipBeats } from "./clip-beats";
import { findClip } from "../arrange/edit";
import { tabMap } from "./tab-map";
import { planAutoWarp, putWarp } from "./warp-edit";

export interface BeatsOptions {
  app: App;
  /** The clip as it is now (the tab is rebuilt when it changes, so this is the clip the tab was built for). */
  clip: AudioClip;
  wave: WaveformHandle;
  /** The empty strip above the waveform the ruler draws into, and the row the controls go in. */
  ruler: HTMLElement;
  row: HTMLElement;
  /** The track the clip is on (a warp moves the clip on its own track). */
  trackId: string;
  fail(e: unknown): void;
}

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
  const map = tabMap(clip);
  const toOutput = (rec: number) => map.sourceToOutput(rec - origin);
  const span: [number, number] = [origin, origin + sourceFrames / sr];
  const gridNow = (): BeatGrid | undefined => grids.value.clips[clip.id];
  const clipSeconds = sourceFrames / sr;
  /** Why the grid should not steer a warp (null: it can). */
  const weakOf = (g: BeatGrid) => gridWeakness(g.beats, clipSeconds);

  /**
   * Save `next` as the clip's grid, one undo step. With `warp` the clip is also warped onto the song from that grid in the same step (a trusted grid
   * only); a grid that is too weak leaves the clip as it is and the status says why. Returns what happened to the warp.
   */
  const edit = (label: string, next: BeatGrid | null, warp = false): "warped" | "refused" | "none" => {
    const now = findClip(project, clip.id);
    const current = now?.clip.kind === "audio" ? now.clip : clip;
    const plan = warp && next ? planAutoWarp(project, current, next, current.warp?.mode ?? "stretch") : null;
    project.edit(
      label,
      () => {
        grids.update((draft) => {
          if (next) draft.clips[clip.id] = next;
          else delete draft.clips[clip.id];
        });
        if (plan && !("refused" in plan)) putWarp(project, current, o.trackId, plan.warp);
      },
      { author: app.author },
    );
    void app.ws.flush().catch(o.fail);
    if (!plan) return "none";
    if ("refused" in plan) {
      setStatus(t(`wave.beats.autowarp.refused.${plan.refused}`), "error");
      return "refused";
    }
    setStatus(
      t("wave.beats.autowarp.done", { bpm: fmtBpm(plan.found.sourceTempo), to: fmtBpm(project.tempoMap.bpmAtBeat(Math.max(0, plan.startBeat))) }),
    );
    return "warped";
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
  const warpBtn = h("button", { class: "pill sm primary", "data-role": "beat-warp", text: t("wave.beats.warp") }) as HTMLButtonElement;
  const clearBtn = h("button", { class: "pill sm", "data-role": "beat-clear", text: t("wave.beats.clear") }) as HTMLButtonElement;
  const grow = h("span", { class: "spacer" });
  row.append(analyzeBtn, goBtn, bar, cancelBtn, status, bpmOut, summary, weakNote, x2, half, tap, bar1, perBarField, chips, grow, warpBtn, clearBtn);
  d.add(() => row.replaceChildren());

  // ---------------------------------------------------------------- analysis
  let run: AnalyzeRun | undefined;
  const busy = cell(false);
  const selected = cell<number | null>(null); // recording seconds of the beat picked on the ruler

  const setProgress = (fraction: number | null) => {
    bar.hidden = fraction === null;
    if (fraction !== null) (bar.firstElementChild as HTMLElement).style.width = `${Math.round(fraction * 100)}%`;
  };

  async function analyze(confirmed = false) {
    if (busy.value) return;
    const modelUrl = app.settings.analysisModelUrl.value;
    busy.value = true;
    goBtn.hidden = true;
    setProgress(0);
    setStatus(t("wave.beats.stage.read"));
    try {
      const found = await detectClipBeats(
        clip,
        modelUrl,
        {
          confirmed,
          onRun: (r) => {
            run = r;
            cancelBtn.hidden = false;
          },
          onProgress: (stage, fraction) => {
            setProgress(fraction);
            setStatus(t(`wave.beats.stage.${stage}`, { pct: Math.round(fraction * 100) }));
          },
        },
        app.settings.analysisModel.value,
      );
      if (found.status === "model-missing") {
        setStatus(t(found.reason === "missing" ? "wave.beats.model.missing" : "wave.beats.model.network", { url: modelUrl }), "error");
        return;
      }
      if (found.status === "needs-approval") {
        setStatus(t("wave.beats.model.big", { mb: Math.round(found.bytes / 1e6) }));
        goBtn.hidden = false;
        return;
      }
      // a trusted grid also warps the clip onto the song; a weak one leaves it alone and says why
      const outcome = edit(t("wave.beats.edit.analyze"), found.grid, true);
      selected.value = null;
      const note = found.seconds < 10 ? t("wave.beats.short", { s: found.seconds.toFixed(1) }) : found.cached ? t("wave.beats.cached") : "";
      if (outcome === "none") setStatus(note);
      else if (note) setStatus(`${status.textContent} · ${note}`, status.dataset.tone === "error" ? "error" : "info");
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
  const fresh = (): AudioClip | undefined => {
    const now = findClip(project, clip.id);
    return now?.clip.kind === "audio" ? now.clip : undefined;
  };
  const apply = (label: string, fn: (g: BeatGrid) => BeatGrid) => {
    const g = gridNow();
    if (!g) return;
    const next = fn(g);
    // a clip that follows the tempo follows its edited grid too
    if (next !== g) edit(label, next, !!fresh()?.warp);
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
    const current = fresh();
    if (!g || !current) return;
    if (weakOf(g)) return setStatus(t("wave.beats.warp.weak"), "error");
    const plan = planAutoWarp(project, current, g, current.warp?.mode ?? "stretch");
    if ("refused" in plan) return setStatus(t(`wave.beats.autowarp.refused.${plan.refused}`), "error");
    project.edit(t("wave.beats.edit.warp"), () => putWarp(project, current, o.trackId, plan.warp), { author: app.author });
    void app.ws.flush().catch(o.fail);
    setStatus(
      t("wave.beats.autowarp.done", { bpm: fmtBpm(plan.found.sourceTempo), to: fmtBpm(project.tempoMap.bpmAtBeat(Math.max(0, plan.startBeat))) }),
    );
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
    for (const el of [bpmOut, summary, weakNote, x2, half, tap, bar1, perBarField, chips, warpBtn, clearBtn]) el.hidden = !on;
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
    warpBtn.title = weak ? t("wave.beats.warp.weak") : t("wave.beats.warp.title", { bpm: fmtBpm(tempo) });
    warpBtn.disabled = busy.value || !!weak;
    x2.disabled = half.disabled = tap.disabled = busy.value;
  }
  d.add(
    effect(() => {
      grids.value; // tracked: edits, undo, redo, open
      selected.value;
      busy.value;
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
