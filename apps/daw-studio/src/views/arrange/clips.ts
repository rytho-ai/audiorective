import { translate } from "../../i18n";
import { cell, effect, untracked } from "@audiorective/core";
import { selectionFor } from "@audiorective/daw/selection";
import type { AudioClip, MidiClip, ProjectClip, ProjectTrack } from "@audiorective/daw/project";
import { h, disposer } from "../../dom";
import { trackColor } from "../../colors";
import { themeEpoch, token } from "../../theme";
import { clipSpanBeats } from "../../layout";
import { isDrumTrack } from "../../music";
import type { ArrangeView } from "./arrange-ctx";
import { attachClipEditing } from "./clip-gestures";
import { attachClipAudio } from "./clip-audio";
import { attachZoomThumb } from "../wave/clip-thumb";
import { t } from "../../i18n";

/**
 * Render one track's clips into its lane. Each clip element carries data-clip-id / data-track-id so
 * gesture code (move, trim, split...) can find it. Returns dispose.
 */
/** Recorded takes are named "Recording …" in whichever language they were made in. */
const isTakeName = (name: string) => (["zh-Hant", "en"] as const).some((l) => name.startsWith(translate(l, "record.edit.record")));

export function renderClips(lane: HTMLElement, track: ProjectTrack, view: ArrangeView): () => void {
  const { app, pxPerBeat } = view;
  const project = app.project;
  const sel = selectionFor(project);
  const d = disposer();
  const color = trackColor(project, track.id);
  const els = new Map<string, HTMLElement>();

  for (const clip of track.clips) {
    const { start, end } = clipSpanBeats(project, clip);
    const el = h(
      "div",
      {
        class: `arr-clip ${clip.kind}${track.muted ? " muted" : ""}`,
        "data-clip-id": clip.id,
        "data-track-id": track.id,
        "data-kind": clip.kind,
        style: { left: `${start * pxPerBeat}px`, width: `${Math.max(3, (end - start) * pxPerBeat - 1)}px` },
      },
      h("span", { class: "title" }, project.clipName(clip.id) ?? ""),
    );
    // a recorded take (named 錄音…) gets a border so it stands apart from the clips it overwrote
    if (clip.kind === "audio" && isTakeName(project.clipName(clip.id) ?? "")) el.classList.add("take");
    el.style.setProperty("--clip-tone", color);
    els.set(clip.id, el);
    lane.append(el);
    if (clip.kind === "audio") {
      d.add(audioThumb(el, clip, project, track.id, view.scroll));
      d.add(attachClipAudio(el, clip, track, view));
    } else d.add(midiThumb(el, clip));

    view.clipEls.set(clip.id, el);
    d.add(attachClipEditing(el, clip, track, view));
    if (clip.kind === "audio" && clip.warp) {
      // audio that follows the beat grid: a badge says so, and the mode is there for scripts and tests
      el.classList.add("warped");
      el.dataset.warp = clip.warp.mode;
      el.append(
        h(
          "span",
          { class: "warp-badge", title: t(clip.warp.mode === "stretch" ? "arrange.clip.warpBadge.stretch" : "arrange.clip.warpBadge.repitch") },
          "≋",
        ),
      );
    }
    if (project.linkedClips(clip.id).length > 0) {
      el.classList.add("linked");
      el.append(h("span", { class: "link-badge", title: t("arrange.clip.linkBadge") }, linkIcon()));
    }
    el.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      sel.openClip(clip.id);
      app.ui.dock.value = clip.kind === "audio" ? "wave" : isDrumTrack(track) ? "steps" : "piano";
    });
  }

  // selection highlight, independent of rebuilds (this effect lives and dies with the lane's clips)
  d.add(
    effect(() => {
      const ids = new Set(sel.state.value.clipIds);
      for (const [id, el] of els) el.classList.toggle("selected", ids.has(id));
    }),
  );
  // an open editor dock follows a single selected MIDI clip (no double-click needed)
  d.add(
    effect(() => {
      const { clipIds, openClipId } = sel.state.value;
      const dock = app.ui.dock.value;
      if (dock !== "steps" && dock !== "piano") return;
      const id = clipIds.length === 1 ? clipIds[0]! : null;
      if (!id || id === openClipId || !track.clips.some((c) => c.id === id && c.kind === "midi")) return;
      untracked(() => sel.openClip(id));
    }),
  );
  return () => {
    d.run();
    for (const [id, el] of els) {
      el.remove();
      if (view.clipEls.get(id) === el) view.clipEls.delete(id);
    }
  };
}

function linkIcon(): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "11");
  svg.setAttribute("height", "11");
  svg.innerHTML =
    '<path d="M6.5 9.5l3-3M5 7.5L3.6 8.9a2.3 2.3 0 003.2 3.2L8.2 10.7M11 8.5l1.4-1.4a2.3 2.3 0 00-3.2-3.2L7.8 5.3" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>';
  return svg;
}

/** Real waveform from the clip's PCM (in-memory) or its media peaks (file-backed). */
function audioThumb(el: HTMLElement, clip: AudioClip, project: ArrangeView["app"]["project"], trackId: string, scroll: HTMLElement): () => void {
  const box = h("div", { class: "thumb" });
  el.append(box);
  const current = (): AudioClip | undefined => {
    project.cells.revision.value;
    const c = project.tracks.find((t) => t.id === trackId)?.clips.find((x) => x.id === clip.id);
    return c?.kind === "audio" ? c : undefined;
  };
  // peaks are tagged with the window they were read for: a trim never draws the old window's peaks over the new length
  const peaks = cell<{ key: string; min: Float32Array; max: Float32Array; duration: number } | undefined>(undefined);
  const windowKey = (c: AudioClip) => (c.media ? `${c.startFrame}:${c.frameCount}` : "");
  const stopPeaks = effect(() => {
    const c = current();
    if (!c?.media) return;
    const { media, startFrame, frameCount } = c;
    void media.peaks(startFrame, frameCount).then((summary) => {
      const now = untracked(current);
      if (now?.media === media && now.startFrame === startFrame && now.frameCount === frameCount)
        peaks.value = { ...summary, key: `${startFrame}:${frameCount}` };
    });
  });
  // paints only the visible part of the clip, so deep zoom stays sharp (file-backed clips read finer peaks for the visible window)
  const wave = attachZoomThumb({
    box,
    scroll,
    clip: current,
    overview: () => {
      const c = current();
      return c?.media && peaks.value?.key === windowKey(c) ? peaks.value : undefined;
    },
  });
  const stopRepaint = effect(() => {
    peaks.value;
    current();
    themeEpoch.value; // tracked: a theme switch repaints the waveform canvas
    untracked(() => wave.schedule());
  });
  return () => {
    stopRepaint();
    wave.dispose();
    stopPeaks();
  };
}

/** Note thumbnail: one rectangle per note inside the clip window, pitch-scaled to the clip's own range. */
function midiThumb(el: HTMLElement, clip: MidiClip): () => void {
  const canvas = h("canvas", { class: "thumb" }) as HTMLCanvasElement;
  el.append(canvas);
  const draw = () => {
    const notes = clip.midi.notes.value;
    const w = el.clientWidth || parseFloat(el.style.width);
    const hgt = Math.max(8, el.clientHeight - 20);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.round(hgt * dpr);
    const g = canvas.getContext("2d")!;
    g.clearRect(0, 0, canvas.width, canvas.height);
    const win0 = clip.sourceOffset;
    const span = clip.duration;
    // what plays: the window from sourceOffset, and for a looped clip the loop's notes repeated to the clip's end
    type Placed = { start: number; duration: number; pitch: number };
    let inWin: Placed[] = notes.filter((n) => n.start + n.duration > win0 && n.start < win0 + span);
    const loop = clip.loop;
    if (loop && "startBeat" in loop && loop.endBeat > loop.startBeat) {
      const len = loop.endBeat - loop.startBeat;
      const placed: Placed[] = [];
      for (const n of notes)
        if (n.start >= win0 && n.start < Math.min(loop.endBeat, win0 + span))
          placed.push({ start: n.start - win0, duration: Math.min(n.duration, loop.endBeat - n.start), pitch: n.pitch });
      const firstLen = Math.max(0, loop.endBeat - win0);
      for (let t = firstLen; t < span; t += len)
        for (const n of notes)
          if (n.start >= loop.startBeat && n.start < loop.endBeat)
            placed.push({ start: t + n.start - loop.startBeat, duration: Math.min(n.duration, loop.endBeat - n.start), pitch: n.pitch });
      inWin = placed.map((n) => ({ ...n, start: n.start + win0 })).filter((n) => n.start < win0 + span);
    }
    if (!inWin.length) return;
    let lo = Infinity;
    let hi = -Infinity;
    for (const n of inWin) {
      lo = Math.min(lo, n.pitch);
      hi = Math.max(hi, n.pitch);
    }
    const rows = Math.max(hi - lo + 1, 6);
    const rowH = Math.min(canvas.height / rows, Math.max(4, hgt / 8) * dpr); // taller rows get taller notes
    const offY = (canvas.height - rowH * rows) / 2;
    g.fillStyle = getComputedStyle(el).getPropertyValue("--clip-signal").trim() || `color-mix(in srgb, ${token("--clip-ink")} 60%, transparent)`;
    for (const n of inWin) {
      const x = ((n.start - win0) / span) * canvas.width;
      const wd = Math.max(1.5 * dpr, (n.duration / span) * canvas.width - dpr);
      const y = offY + (hi - n.pitch) * rowH;
      g.fillRect(x, y, wd, Math.max(1.5 * dpr, rowH - dpr * 0.5));
    }
  };
  const stop = effect(() => {
    themeEpoch.value; // tracked: a theme switch repaints the canvas
    clip.midi.notes.value; // tracked: note edits redraw without a rebuild (a trim/move rebuilds the lane with the new window)
    untracked(draw);
  });
  return () => stop();
}

export type { ProjectClip };
