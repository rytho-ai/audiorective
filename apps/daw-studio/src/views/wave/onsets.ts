/**
 * Transients in the Waveform tab: Find transients (DDC in a Worker), a strip above the waveform and faint lines through it that mark where sounds start,
 * a toggle to show or hide them, and Split at the selected marker. The markers are a suggestion layer: finding them writes nothing to the song, and
 * the only edit is the split the person asks for (one undo step, the arrangement's own split).
 */
import { cell, effect, untracked } from "@audiorective/core";
import { audioClipTimeMap, type AudioClip } from "@audiorective/daw/project";
import type { WaveformHandle } from "@audiorective/widgets/waveform";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { splitAt } from "../arrange/edit";
import { hashAudio } from "./beat-analysis";
import { readClipMono } from "./clip-beats";
import {
  onsetCacheGet,
  onsetCachePut,
  onsetKey,
  carryOnsets,
  recalledOnsets,
  rememberOnsets,
  runOnsets,
  sourceStart,
  type OnsetRun,
} from "./onset-analysis";

export interface OnsetsOptions {
  app: App;
  /** The clip as it is now (the tab is rebuilt when it changes, so this is the clip the tab was built for). */
  clip: AudioClip;
  wave: WaveformHandle;
  /** The empty strip above the waveform the markers' handles draw into, and the row the controls go in. */
  strip: HTMLElement;
  row: HTMLElement;
  fail(e: unknown): void;
}

export function buildOnsets(o: OnsetsOptions): () => void {
  const { app, clip, wave, strip, row } = o;
  const { project, settings } = app;
  const d = disposer();
  const map = audioClipTimeMap(clip);
  const threshold = () => settings.onsetThreshold.value;
  /** Seconds from the start of the clip's source: what the analysis reports; `undefined` until found. */
  const found = cell<number[] | undefined>(recalledOnsets(clip, threshold()));
  const selected = cell<number | null>(null);
  const busy = cell(false);

  // ---------------------------------------------------------------- controls
  const status = h("span", { class: "wv-mode", "data-role": "onset-status", "aria-live": "polite" });
  const setStatus = (text: string, tone: "info" | "error" = "info") => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const analyzeBtn = h("button", { class: "pill sm", "data-role": "onset-analyze", title: t("wave.onsets.analyze.title") }) as HTMLButtonElement;
  const cancelBtn = h("button", { class: "pill sm", "data-role": "onset-cancel", text: t("wave.onsets.cancel"), hidden: true }) as HTMLButtonElement;
  const bar = h("span", { class: "wv-bar", hidden: true }, h("i", {}));
  const showBtn = h("button", {
    class: "pill sm",
    "data-role": "onset-show",
    text: t("wave.onsets.show"),
    title: t("wave.onsets.show.title"),
    onclick: () => (settings.showOnsets.value = !settings.showOnsets.value),
  }) as HTMLButtonElement;
  const count = h("span", { class: "wv-meta", "data-role": "onset-count" });
  const splitBtn = h("button", {
    class: "pill sm",
    "data-role": "onset-split",
    text: t("wave.onsets.split"),
    title: t("wave.onsets.split.title"),
  }) as HTMLButtonElement;
  row.append(analyzeBtn, bar, cancelBtn, status, h("span", { class: "spacer" }), count, showBtn, splitBtn);
  d.add(() => row.replaceChildren());

  const setProgress = (fraction: number | null) => {
    bar.hidden = fraction === null;
    if (fraction !== null) (bar.firstElementChild as HTMLElement).style.width = `${Math.round(fraction * 100)}%`;
  };

  // ---------------------------------------------------------------- analysis
  let run: OnsetRun | undefined;
  async function analyze() {
    if (busy.value) return;
    const level = threshold();
    busy.value = true;
    setProgress(0);
    setStatus(t("wave.onsets.stage.read"));
    try {
      const mono = await readClipMono(clip);
      const key = onsetKey(await hashAudio(mono, clip.sampleRate), level);
      let times = await onsetCacheGet(key);
      const cached = !!times;
      if (!times) {
        run = runOnsets(mono.slice(), clip.sampleRate, level, (stage, fraction) => {
          setProgress(fraction);
          setStatus(t(`wave.onsets.stage.${stage}`, { pct: Math.round(fraction * 100) }));
        });
        cancelBtn.hidden = false;
        times = await run.result;
        await onsetCachePut(key, times);
      }
      rememberOnsets(clip, level, times);
      selected.value = null;
      found.value = times;
      if (!settings.showOnsets.value) settings.showOnsets.value = true; // the person asked for them: show what was found
      setStatus(cached ? t("wave.onsets.cached") : "");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") setStatus("");
      else {
        o.fail(e);
        setStatus(t("wave.onsets.failed", { message: e instanceof Error ? e.message : String(e) }), "error");
      }
    } finally {
      run = undefined;
      busy.value = false;
      cancelBtn.hidden = true;
      setProgress(null);
    }
  }
  analyzeBtn.onclick = () => void analyze();
  cancelBtn.onclick = () => run?.cancel();
  d.add(() => run?.cancel());

  // ---------------------------------------------------------------- split
  /** The transients inside the clip, as output seconds (what the waveform's time axis shows). */
  const outputTimes = (): number[] => {
    const times = found.value ?? [];
    return times.filter((s) => s >= 0 && s <= map.sourceDuration).map((s) => map.sourceToOutput(s));
  };
  splitBtn.onclick = () => {
    const at = selected.value;
    if (at === null) return;
    // the arrangement's own split, at the beat the marker falls on: one undo step, and the tab rebuilds for the pieces
    const level = threshold();
    const times = found.value;
    // the markers go with the audio: each piece keeps the ones inside it, so the tab shows them without a new run
    splitAt(app, [clip.id], project.tempoMap.secondsToBeat(clip.time + at), (before, pieces) => {
      if (times && before.kind === "audio") carryOnsets(pieces as readonly AudioClip[], sourceStart(before), level, times);
    });
  };

  // ---------------------------------------------------------------- strip + lines over the waveform
  let redraw = () => {};
  let clientXToTime: ((x: number) => number) | undefined;
  const ticks = h("div", { class: "wv-onset-ticks" });
  strip.append(ticks);
  strip.setAttribute("aria-label", t("wave.onsets.strip"));
  d.add(() => (strip.replaceChildren(), (strip.hidden = true)));
  const attachment = wave.attach({
    attach(ctx) {
      const lines = h("div", { class: "wv-onset-lines" });
      ctx.mountOverlay(lines);
      clientXToTime = (x) => ctx.clientXToTime(x);
      redraw = () => {
        const list = found.value;
        const visible = !!list && settings.showOnsets.value;
        strip.hidden = !visible;
        if (!visible) {
          ticks.replaceChildren();
          lines.replaceChildren();
          return;
        }
        const vp = ctx.getViewport();
        // the strip sits over exactly the waveform's viewport (it is inset from the tab's edges)
        const box = ctx.getViewportRect();
        const edge = strip.getBoundingClientRect().left;
        ticks.style.left = `${box.left - edge}px`;
        ticks.style.width = `${box.width}px`;
        const left = vp.scrollLeft;
        const right = left + vp.width;
        const tickFrag = document.createDocumentFragment();
        const lineFrag = document.createDocumentFragment();
        let last = -1e9;
        for (const at of outputTimes()) {
          const x = ctx.timeToX(at);
          if (x < left - 8 || x > right + 8) continue;
          const sel = selected.value !== null && Math.abs(selected.value - at) < 1e-6;
          if (!sel && x - last < 3) continue; // a zoomed-out view: one mark per 3 px keeps the strip legible
          last = x;
          const tick = h("i", { class: `wv-onset-tick${sel ? " sel" : ""}` });
          tick.style.left = `${x - left}px`;
          tickFrag.append(tick);
          const line = h("i", { class: `wv-onset-line${sel ? " sel" : ""}` });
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

  // clicking the strip picks the nearest marker (within 8 px); the arrow keys step through them
  strip.addEventListener("click", (e) => {
    if (!clientXToTime) return;
    const at = clientXToTime(e.clientX);
    const px = wave.getViewport().pixelsPerSecond;
    let best: number | null = null;
    for (const time of outputTimes()) if (best === null || Math.abs(time - at) < Math.abs(best - at)) best = time;
    selected.value = best !== null && Math.abs(best - at) * px <= 8 ? best : null;
  });
  strip.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const times = outputTimes();
    if (!times.length) return;
    e.preventDefault();
    e.stopPropagation();
    const now = selected.value;
    const next =
      e.key === "ArrowRight"
        ? (times.find((s) => now === null || s > now + 1e-6) ?? times.at(-1)!)
        : (times.findLast((s) => now === null || s < now - 1e-6) ?? times[0]!);
    selected.value = next;
    // keep the marker on screen
    const vp = wave.getViewport();
    const x = next * vp.pixelsPerSecond;
    if (x < vp.scrollLeft || x > vp.scrollLeft + vp.width) wave.scrollTo(Math.max(0, next - vp.width / vp.pixelsPerSecond / 2));
  });
  strip.title = t("wave.onsets.strip.title");

  // ---------------------------------------------------------------- state -> controls
  let seen = threshold();
  d.add(
    effect(() => {
      const level = threshold(); // tracked: a new threshold means the markers on screen are not for it
      untracked(() => {
        if (level === seen) return;
        seen = level;
        selected.value = null;
        found.value = recalledOnsets(clip, level);
      });
    }),
  );
  d.add(
    effect(() => {
      const list = found.value;
      selected.value;
      busy.value;
      settings.showOnsets.value;
      settings.onsetThreshold.value;
      settings.language.value;
      untracked(() => {
        const on = !!list;
        analyzeBtn.textContent = on ? t("wave.onsets.reanalyze") : t("wave.onsets.analyze");
        analyzeBtn.classList.toggle("primary", !on);
        analyzeBtn.disabled = busy.value;
        showBtn.hidden = count.hidden = splitBtn.hidden = !on;
        showBtn.setAttribute("aria-pressed", String(settings.showOnsets.value));
        const n = outputTimes().length;
        count.textContent = on ? t("wave.onsets.count", { n }) : "";
        if (on && n === 0 && !busy.value) setStatus(t("wave.onsets.none"));
        else if (on && status.textContent === t("wave.onsets.none")) setStatus("");
        splitBtn.disabled = selected.value === null || busy.value;
        redraw();
      });
    }),
  );
  return () => d.run();
}
