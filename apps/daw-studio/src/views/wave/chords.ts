/**
 * Chords in the Waveform tab: Find chords (LV-Chordia in a Worker), a lane above the waveform that names the chord of each stretch with faint lines through the
 * waveform where it changes, and a toggle to show or hide them. The lane is a suggestion layer: finding chords writes nothing to the song and nothing in it is
 * editable. The labels are the display form of the Harte labels (`chordLabel`); the tooltip of a block has the Harte label.
 */
import { cell, effect, untracked } from "@audiorective/core";
import { chordLabel } from "@audiorective/analysis/chords";
import { audioClipTimeMap, type AudioClip } from "@audiorective/daw/project";
import type { WaveformHandle } from "@audiorective/widgets/waveform";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { hashAudio } from "./beat-analysis";
import { readClipMono } from "./clip-beats";
import { chordCacheGet, chordCachePut, chordKey, recalledChords, rememberChords, runChords, type ChordRun, type ChordSpan } from "./chord-analysis";

export interface ChordsOptions {
  app: App;
  /** The clip as it is now (the tab is rebuilt when it changes, so this is the clip the tab was built for). */
  clip: AudioClip;
  wave: WaveformHandle;
  /** The empty strip above the waveform the lane draws into, and the row the controls go in. */
  strip: HTMLElement;
  row: HTMLElement;
  fail(e: unknown): void;
}

/** A block narrower than this (px) has no room for its name. */
const MIN_LABEL_PX = 22;

export function buildChords(o: ChordsOptions): () => void {
  const { clip, wave, strip, row, app } = o;
  const { settings } = app;
  const d = disposer();
  const map = audioClipTimeMap(clip);
  /** Stretches in seconds from the start of the clip's source: what the analysis reports; `undefined` until found. */
  const found = cell<ChordSpan[] | undefined>(recalledChords(clip));
  const busy = cell(false);

  // ---------------------------------------------------------------- controls
  const status = h("span", { class: "wv-mode", "data-role": "chord-status", "aria-live": "polite" });
  const setStatus = (text: string, tone: "info" | "error" = "info") => {
    status.textContent = text;
    status.dataset.tone = tone;
  };
  const analyzeBtn = h("button", { class: "pill sm", "data-role": "chord-analyze", title: t("wave.chords.analyze.title") }) as HTMLButtonElement;
  const cancelBtn = h("button", { class: "pill sm", "data-role": "chord-cancel", text: t("wave.chords.cancel"), hidden: true }) as HTMLButtonElement;
  const bar = h("span", { class: "wv-bar", hidden: true }, h("i", {}));
  const showBtn = h("button", {
    class: "pill sm",
    "data-role": "chord-show",
    text: t("wave.chords.show"),
    title: t("wave.chords.show.title"),
    onclick: () => (settings.showChords.value = !settings.showChords.value),
  }) as HTMLButtonElement;
  const count = h("span", { class: "wv-meta", "data-role": "chord-count" });
  row.append(analyzeBtn, bar, cancelBtn, status, h("span", { class: "spacer" }), count, showBtn);
  d.add(() => row.replaceChildren());

  const setProgress = (fraction: number | null) => {
    bar.hidden = fraction === null;
    if (fraction !== null) (bar.firstElementChild as HTMLElement).style.width = `${Math.round(fraction * 100)}%`;
  };

  // ---------------------------------------------------------------- analysis
  let run: ChordRun | undefined;
  async function analyze() {
    if (busy.value) return;
    busy.value = true;
    setProgress(0);
    setStatus(t("wave.chords.stage.read"));
    try {
      const mono = await readClipMono(clip);
      const key = chordKey(await hashAudio(mono, clip.sampleRate));
      let segments = await chordCacheGet(key);
      const cached = !!segments;
      if (!segments) {
        run = runChords(mono.slice(), clip.sampleRate, (stage, fraction) => {
          setProgress(fraction);
          setStatus(t(`wave.chords.stage.${stage}`, { pct: Math.round(fraction * 100) }));
        });
        cancelBtn.hidden = false;
        segments = await run.result;
        await chordCachePut(key, segments);
      }
      rememberChords(clip, segments);
      found.value = segments;
      if (!settings.showChords.value) settings.showChords.value = true; // the person asked for them: show what was found
      setStatus(cached ? t("wave.chords.cached") : "");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") setStatus("");
      else {
        o.fail(e);
        setStatus(t("wave.chords.failed", { message: e instanceof Error ? e.message : String(e) }), "error");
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

  // ---------------------------------------------------------------- lane + lines over the waveform
  /** The stretches inside the clip as output seconds (what the waveform's time axis shows): `[start, end, label]`, no-chord stretches included. */
  const outputSpans = (): ChordSpan[] => {
    const limit = map.sourceDuration;
    return (found.value ?? [])
      .filter(([s, e]) => e > 0 && s < limit)
      .map(([s, e, label]): ChordSpan => [map.sourceToOutput(Math.max(0, s)), map.sourceToOutput(Math.min(limit, e)), label]);
  };
  let redraw = () => {};
  const blocks = h("div", { class: "wv-chord-blocks" });
  strip.append(blocks);
  strip.setAttribute("aria-label", t("wave.chords.strip"));
  d.add(() => (strip.replaceChildren(), (strip.hidden = true)));
  const attachment = wave.attach({
    attach(ctx) {
      const lines = h("div", { class: "wv-chord-lines" });
      ctx.mountOverlay(lines);
      redraw = () => {
        const list = found.value;
        const visible = !!list && settings.showChords.value;
        strip.hidden = !visible;
        if (!visible) {
          blocks.replaceChildren();
          lines.replaceChildren();
          return;
        }
        const vp = ctx.getViewport();
        // the lane sits over exactly the waveform's viewport (the strip is inset from the tab's edges)
        const box = ctx.getViewportRect();
        const edge = strip.getBoundingClientRect().left;
        blocks.style.left = `${box.left - edge}px`;
        blocks.style.width = `${box.width}px`;
        const left = vp.scrollLeft;
        const right = left + vp.width;
        const blockFrag = document.createDocumentFragment();
        const lineFrag = document.createDocumentFragment();
        for (const [start, end, label] of outputSpans()) {
          const x0 = ctx.timeToX(start);
          const x1 = ctx.timeToX(end);
          if (x1 < left - 2 || x0 > right + 2) continue;
          const none = label === "N" || label === "X";
          const shown = chordLabel(label);
          const width = x1 - x0;
          const block = h(
            "i",
            { class: `wv-chord${none ? " none" : ""}`, title: `${shown} (${label})`, "data-chord": label },
            width >= MIN_LABEL_PX ? shown : null,
          );
          block.style.left = `${x0 - left}px`;
          block.style.width = `${Math.max(1, width)}px`;
          blockFrag.append(block);
          if (x0 > 0.5) {
            const line = h("i", { class: "wv-chord-line" });
            line.style.left = `${x0}px`;
            lineFrag.append(line);
          }
        }
        blocks.replaceChildren(blockFrag);
        lines.replaceChildren(lineFrag);
      };
      const stops = [ctx.onViewportChange(() => redraw()), ctx.onDataChange(() => redraw())];
      redraw();
      return () => {
        stops.forEach((s) => s());
        lines.remove();
        redraw = () => {};
      };
    },
  });
  d.add(() => attachment.dispose());
  strip.title = t("wave.chords.strip.title");

  // ---------------------------------------------------------------- state -> controls
  d.add(
    effect(() => {
      const list = found.value;
      busy.value;
      settings.showChords.value;
      settings.language.value;
      untracked(() => {
        const on = !!list;
        analyzeBtn.textContent = on ? t("wave.chords.reanalyze") : t("wave.chords.analyze");
        analyzeBtn.classList.toggle("primary", !on);
        analyzeBtn.disabled = busy.value;
        showBtn.hidden = count.hidden = !on;
        showBtn.setAttribute("aria-pressed", String(settings.showChords.value));
        const n = outputSpans().length;
        count.textContent = on ? t("wave.chords.count", { n }) : "";
        redraw();
      });
    }),
  );
  return () => d.run();
}
