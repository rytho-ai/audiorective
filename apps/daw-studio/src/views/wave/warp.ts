/**
 * Warp in the Waveform tab: the Warp toggle and its mode (Stretch keeps the pitch, Repitch lets it move), and for a warped clip the warped
 * timeline, a waveform drawn through the clip's markers on the song's beats, where a marker can be dragged in time. Every change is one undo step.
 */
import { cell, effect } from "@audiorective/core";
import { attachClipWaveform, type ClipWaveformSource } from "@audiorective/widgets/clip";
import type { AudioClip, AudioClipWarp, WarpMarker } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { t } from "../../i18n";
import { windowSeconds } from "../../clip-units";
import { beatGridsExtension, gridWeakness } from "./beat-grid";
import { planAutoWarp, putWarp } from "./warp-edit";

export interface WarpOptions {
  app: App;
  /** The clip as the tab was built for it (the tab is rebuilt when it changes). */
  clip: AudioClip;
  trackId: string;
  /** The row the Warp toggle and its mode go in. */
  row: HTMLElement;
  /** The place the warped timeline goes in. */
  strip: HTMLElement;
  fail(e: unknown): void;
}

/** A marker may not sit closer than this to its neighbour, in beats. */
const MIN_GAP = 1 / 32;
/** A segment may play at most this many times faster or slower than the recording's own speed. */
const MAX_SPEED = 4;
/** Keyboard step of a focused marker, in beats, when snapping is off. */
const KEY_STEP = 1 / 16;

export function buildWarp(o: WarpOptions): () => void {
  const { app, clip, trackId, row, strip } = o;
  const { project, ws } = app;
  const d = disposer();
  const author = { author: app.author };
  const grids = project.extension(beatGridsExtension);
  const warp = clip.warp;

  // ---------------------------------------------------------------- toggle and mode
  const toggle = h("button", {
    class: "pill sm",
    "data-role": "warp-toggle",
    "aria-pressed": String(!!warp),
    text: t("wave.bw.toggle"),
    title: t(warp ? "wave.bw.toggle.on" : "wave.bw.toggle.off"),
  }) as HTMLButtonElement;
  const modes = (["stretch", "repitch"] as const).map((m) =>
    h("button", {
      class: "pill sm",
      "data-role": `warp-mode-${m}`,
      "data-value": m,
      "aria-pressed": String(warp?.mode === m),
      text: t(`wave.bw.mode.${m}`),
      title: t(`wave.bw.mode.${m}.title`),
      disabled: !warp,
    }),
  ) as HTMLButtonElement[];
  const modeSeg = h("span", { class: "seg", role: "group", "aria-label": t("wave.bw.mode"), "data-role": "warp-mode" }, ...modes);
  const meta = h("span", { class: "wv-meta", "data-role": "warp-meta", hidden: !warp }, warp ? t("wave.bw.markers", { n: warp.markers.length }) : "");
  row.append(h("small", {}, t("wave.bw.label")), toggle, modeSeg, meta);
  d.add(() => row.replaceChildren());

  const run = (label: string, fn: () => void) => {
    try {
      project.edit(label, fn, author);
      void ws.flush().catch(o.fail);
    } catch (e) {
      o.fail(e);
    }
  };

  toggle.onclick = () => {
    if (warp) return run(t("wave.bw.edit.off"), () => void project.setClipWarp(clip.id, null));
    const grid = grids.value.clips[clip.id];
    const plan = grid && !gridWeakness(grid.beats, windowSeconds(clip)) ? planAutoWarp(project, clip, grid) : null;
    run(t("wave.bw.edit.on"), () => {
      if (plan && !("refused" in plan)) putWarp(project, clip, trackId, plan.warp);
      else project.setClipWarp(clip.id, { mode: "stretch" });
    });
  };
  for (const button of modes)
    button.onclick = () => {
      const mode = button.dataset.value as AudioClipWarp["mode"];
      if (warp && warp.mode !== mode) run(t("wave.bw.edit.mode"), () => void project.setClipWarp(clip.id, { mode }));
    };

  if (!warp) {
    strip.hidden = true;
    return () => d.run();
  }

  // ---------------------------------------------------------------- the warped timeline
  strip.hidden = false;
  strip.setAttribute("aria-label", t("wave.bw.strip"));
  const face = h("div", { class: "wv-warp-face", "data-role": "warp-face" });
  const lines = h("div", { class: "wv-warp-lines" });
  const handles = h("div", { class: "wv-warp-handles" });
  const caption = h("span", { class: "wv-warp-caption" }, t("wave.bw.strip.hint"));
  face.append(lines, handles);
  strip.append(face, caption);
  d.add(() => strip.replaceChildren());

  const start = clip.time;
  const length = clip.duration;
  const seconds = windowSeconds(clip);
  const data = cell<ClipWaveformSource["data"] | undefined>(clip.media ? undefined : { channels: clip.channels, sampleRate: clip.sampleRate });
  if (clip.media) {
    let alive = true;
    d.add(() => void (alive = false));
    void clip.media
      .peaks(clip.startFrame, clip.frameCount)
      .then((peaks) => alive && (data.value = peaks))
      .catch(o.fail);
  }
  const preview = cell<readonly WarpMarker[] | null>(null);
  const markersNow = (): readonly WarpMarker[] => preview.value ?? warp.markers;
  const wave = attachClipWaveform(face, {
    clip: () => {
      const source = data.value;
      if (!source) return undefined;
      return {
        data: source,
        sourceOffset: 0,
        duration: seconds,
        warp: { length, markers: markersNow().map((m) => ({ at: m.beat - start, source: m.source - clip.sourceOffset })) },
      };
    },
  });
  d.add(() => wave.dispose());

  const percent = (beat: number) => `${(((beat - start) / length) * 100).toFixed(4)}%`;
  const buttons: HTMLButtonElement[] = [];
  const visible = (m: WarpMarker) => m.beat >= start - 1e-9 && m.beat <= start + length + 1e-9;

  function drawLines() {
    const px = face.clientWidth / length; // pixels per beat
    const frag = document.createDocumentFragment();
    let lastLabel = -1e9;
    for (let beat = Math.ceil(start - 1e-9); beat <= start + length + 1e-9; beat++) {
      const bar = project.meterMap.beatToBar(beat);
      const onBar = bar.beatInBar < 1e-6;
      if (!onBar && px < 8) continue;
      if (onBar && px < 0.4 && bar.bar % 4 !== 1) continue;
      const line = h("i", { class: `wv-warp-line${onBar ? " bar" : ""}` });
      line.style.left = percent(beat);
      if (onBar && (beat - start) * px - lastLabel >= 30) {
        lastLabel = (beat - start) * px;
        line.append(h("b", {}, String(bar.bar)));
      }
      frag.append(line);
    }
    lines.replaceChildren(frag);
  }
  const resize = new ResizeObserver(drawLines);
  resize.observe(face);
  d.add(() => resize.disconnect());
  d.add(
    effect(() => {
      project.meterMap; // tracked: a meter change moves the bars
      drawLines();
    }),
  );

  /** Room a marker has between its neighbours, in beats: no closer than MIN_GAP, and no segment faster or slower than MAX_SPEED. */
  function limits(index: number): [number, number] {
    const ms = warp!.markers;
    const tempo = project.tempoMap.bpmAtBeat(Math.max(0, ms[index]!.beat));
    const beatsPerSecond = tempo / 60;
    let lo = -Infinity;
    let hi = Infinity;
    const before = ms[index - 1];
    const after = ms[index + 1];
    if (before) {
      const seconds = ms[index]!.source - before.source;
      lo = before.beat + Math.max(MIN_GAP, (seconds * beatsPerSecond) / MAX_SPEED);
      hi = before.beat + seconds * beatsPerSecond * MAX_SPEED;
    }
    if (after) {
      const seconds = after.source - ms[index]!.source;
      lo = Math.max(lo, after.beat - seconds * beatsPerSecond * MAX_SPEED);
      hi = Math.min(hi, after.beat - Math.max(MIN_GAP, (seconds * beatsPerSecond) / MAX_SPEED));
    }
    return [lo, hi];
  }

  function commit(index: number, beat: number) {
    if (Math.abs(beat - warp!.markers[index]!.beat) < 1e-9) return;
    const markers = warp!.markers.map((m, i) => (i === index ? { source: m.source, beat } : m));
    run(t("wave.bw.edit.marker"), () => putWarp(project, clip, trackId, { mode: warp!.mode, markers }));
  }

  function place() {
    warp!.markers.forEach((m, i) => {
      if (!visible(m)) return;
      let button = buttons[i];
      if (!button) {
        button = h("button", {
          type: "button",
          class: "wv-warp-marker",
          role: "slider",
          "data-role": "warp-marker",
          "data-index": String(i),
          "aria-label": t("wave.bw.marker", { n: i + 1 }),
        }) as HTMLButtonElement;
        buttons[i] = button;
        handles.append(button);
        hook(button, i);
      }
      button.style.left = percent(m.beat);
      button.dataset.beat = String(m.beat);
      button.dataset.source = String(m.source);
      const bar = project.meterMap.beatToBar(m.beat);
      button.setAttribute("aria-valuenow", String(m.beat));
      button.setAttribute(
        "aria-valuetext",
        t("wave.bw.marker.at", { bar: bar.bar, beat: (bar.beatInBar + 1).toFixed(2), source: m.source.toFixed(3) }),
      );
      const [lo, hi] = limits(i);
      button.setAttribute("aria-valuemin", String(Number.isFinite(lo) ? lo : start));
      button.setAttribute("aria-valuemax", String(Number.isFinite(hi) ? hi : start + length));
    });
  }

  function hook(button: HTMLButtonElement, index: number) {
    let drag: { id: number; beat: number } | undefined;
    const beatAt = (clientX: number, ev: { altKey: boolean }) => {
      const rect = face.getBoundingClientRect();
      const raw = start + ((clientX - rect.left) / rect.width) * length;
      const snap = ev.altKey ? 0 : app.ui.snap.value;
      const snapped = snap > 0 ? Math.round(raw / snap) * snap : raw;
      const [lo, hi] = limits(index);
      return Math.min(hi, Math.max(lo, snapped));
    };
    const show = (beat: number) => {
      button.style.left = percent(beat);
      preview.value = warp!.markers.map((m, i) => (i === index ? { source: m.source, beat } : m));
    };
    const end = (apply: boolean) => {
      const done = drag;
      drag = undefined;
      button.classList.remove("dragging");
      if (done && button.hasPointerCapture(done.id)) button.releasePointerCapture(done.id);
      preview.value = null;
      button.style.left = percent(warp!.markers[index]!.beat);
      if (done && apply) commit(index, done.beat);
    };
    button.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      button.focus({ preventScroll: true });
      button.setPointerCapture(e.pointerId);
      button.classList.add("dragging");
      drag = { id: e.pointerId, beat: warp!.markers[index]!.beat };
    });
    button.addEventListener("pointermove", (e) => {
      if (drag?.id !== e.pointerId) return;
      drag.beat = beatAt(e.clientX, e);
      show(drag.beat);
    });
    button.addEventListener("pointerup", (e) => {
      if (drag?.id === e.pointerId) end(true);
    });
    button.addEventListener("pointercancel", () => end(false));
    button.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && drag) {
        e.stopPropagation();
        return end(false);
      }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      e.stopPropagation();
      const step = (app.ui.snap.value || KEY_STEP) * (e.shiftKey ? 4 : 1);
      const [lo, hi] = limits(index);
      commit(index, Math.min(hi, Math.max(lo, warp!.markers[index]!.beat + (e.key === "ArrowLeft" ? -step : step))));
    });
  }
  place();
  return () => d.run();
}
