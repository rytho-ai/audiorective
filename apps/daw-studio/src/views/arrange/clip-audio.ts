import { selectionFor } from "@audiorective/daw/selection";
import {
  unityClipEnvelope,
  warpBeatToSource,
  warpSourceToBeat,
  type AudioClip,
  type ClipEnvelope,
  type ProjectTrack,
} from "@audiorective/daw/project";
import type { App } from "../../app";
import { h } from "../../dom";
import type { ArrangeView } from "./arrange-ctx";
import { findClip } from "./edit";
import { audioSeconds } from "../../clip-units";
import { showDialog } from "./menu";
import "./clip-audio.css";
import { t } from "../../i18n";

const DB_MIN = -24; // gain handle range (the dialog accepts a wider one)
const DB_MAX = 12;
const PAD = 4;
const SVG = "http://www.w3.org/2000/svg";

const toDb = (g: number) => (g > 1e-6 ? 20 * Math.log10(g) : -Infinity);
const fromDb = (db: number) => 10 ** (db / 20);
const fmtDb = (g: number) => {
  const db = toDb(g);
  return Number.isFinite(db) ? `${db >= 0 ? "+" : ""}${db.toFixed(1)} dB` : "-∞ dB";
};

/** Fresh envelope of a clip (the clip object captured at build time can be stale after an edit). */
function envelopeOf(app: App, clipId: string): ClipEnvelope {
  const f = findClip(app.project, clipId);
  return f?.clip.kind === "audio" ? (f.clip.envelope ?? unityClipEnvelope) : unityClipEnvelope;
}

/** One Undo step: set (part of) the envelope on audio clips. Fades are clamped so they never overlap. */
export function setEnvelope(app: App, clipIds: string[], patch: Partial<ClipEnvelope>, label: string): void {
  const project = app.project;
  project.edit(
    label,
    () => {
      for (const id of clipIds) {
        const f = findClip(project, id);
        if (!f || f.clip.kind !== "audio") continue;
        const cur = f.clip.envelope ?? unityClipEnvelope;
        const next = { ...cur, ...patch };
        const room = audioSeconds(f.clip);
        if (patch.fadeIn !== undefined) next.fadeIn = Math.max(0, Math.min(next.fadeIn, room - next.fadeOut));
        if (patch.fadeOut !== undefined) next.fadeOut = Math.max(0, Math.min(next.fadeOut, room - next.fadeIn));
        project.setAudioClipEnvelope(id, next);
      }
    },
    { author: app.author },
  );
}

/** 片段增益… numeric dialog (dB). Applies to every given audio clip as one step. */
export async function openGainDialog(app: App, clipIds: string[]): Promise<void> {
  const audio = clipIds.filter((id) => findClip(app.project, id)?.clip.kind === "audio");
  if (!audio.length) return;
  const cur = envelopeOf(app, audio[0]!).gain;
  const db = toDb(cur);
  const v = await showDialog({
    title: t("arrange.gain.title"),
    body: audio.length > 1 ? t("arrange.gain.bodyMany", { n: audio.length }) : t("arrange.gain.body"),
    input: Number.isFinite(db) ? db.toFixed(1) : "-60",
    confirm: t("arrange.gain.apply"),
  });
  if (typeof v !== "string") return;
  const n = parseFloat(v.replace(/db/i, "").trim());
  if (!Number.isFinite(n)) return;
  setEnvelope(app, audio, { gain: fromDb(Math.max(-60, Math.min(24, n))) }, t("arrange.gain.title"));
}

/**
 * Gain line + knob, fade corner handles and the fade shapes of one audio clip. Previews with DOM only and
 * writes once on release (one Undo step each).
 */
export function attachClipAudio(el: HTMLElement, clip: AudioClip, _track: ProjectTrack, view: ArrangeView): () => void {
  const { app } = view;
  const project = app.project;
  const sel = selectionFor(project);
  let env: ClipEnvelope = clip.envelope ?? unityClipEnvelope;
  const dur = () => Math.max(1e-6, clip.warp ? project.clipSpanSeconds(clip).end - project.clipSpanSeconds(clip).start : clip.duration);
  const width = () => el.clientWidth || parseFloat(el.style.width) || 1;
  const height = () => el.clientHeight || 43;
  const pxPerSec = () => width() / dur();

  /**
   * Fades are seconds of the recording. A clip in seconds draws them at the clip's own speed. A warped clip plays the recording at the speed of its markers, so a fade boundary is
   * drawn where the markers put it: the project beat that plays the recording second `offset + fade` (for the fade out, `offset + length - fade`), read through the tempo map as a share of
   * the clip's width. A looped clip has no recording second at its end: its fade out takes the beats the same seconds take where the window starts, back from the clip's end.
   */
  const warped = () => {
    const fresh = findClip(project, clip.id)?.clip;
    return fresh?.kind === "audio" && fresh.warp ? fresh : undefined;
  };
  const spanOf = (w: AudioClip) => project.clipSpanSeconds(w);
  /** The px a fade of `seconds` of the recording takes from its own edge. */
  const fadePx = (side: "in" | "out", seconds: number) => {
    const w = warped();
    if (!w?.warp || seconds <= 0) return seconds * pxPerSec();
    const { offset, length } = { offset: w.sourceOffset, length: audioSeconds(w) };
    const beat =
      side === "in"
        ? warpSourceToBeat(w.warp, offset + seconds)
        : w.loop
          ? w.time + w.duration - (warpSourceToBeat(w.warp, offset + seconds) - w.time)
          : warpSourceToBeat(w.warp, offset + length - seconds);
    const span = spanOf(w);
    const share = (project.tempoMap.beatToSeconds(beat) - span.start) / Math.max(1e-6, span.end - span.start);
    return (side === "in" ? share : 1 - share) * width();
  };
  /** The fade, in seconds of the recording, that reaches `px` from its own edge. */
  const fadeSeconds = (side: "in" | "out", px: number) => {
    const w = warped();
    if (!w?.warp) return px / pxPerSec();
    const span = spanOf(w);
    const x = side === "in" ? px : width() - px;
    const beat = project.tempoMap.secondsToBeat(span.start + (x / width()) * (span.end - span.start));
    const offset = w.sourceOffset;
    if (side === "in") return warpBeatToSource(w.warp, beat) - offset;
    return w.loop
      ? warpBeatToSource(w.warp, w.time + (w.time + w.duration - beat)) - offset
      : offset + audioSeconds(w) - warpBeatToSource(w.warp, beat);
  };

  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "clip-fades");
  svg.setAttribute("preserveAspectRatio", "none");
  const polyIn = document.createElementNS(SVG, "polygon");
  const polyOut = document.createElementNS(SVG, "polygon");
  svg.append(polyIn, polyOut);
  const line = h("div", { class: "gain-line", "data-role": "gain-line" });
  const knob = h("div", { class: "gain-knob", "data-role": "gain-knob", title: t("arrange.gain.knobTip") });
  const fi = h("div", { class: "fade-handle in", "data-role": "fade-in", title: t("arrange.gain.fadeInTip") });
  const fo = h("div", { class: "fade-handle out", "data-role": "fade-out", title: t("arrange.gain.fadeOutTip") });
  const tip = h("div", { class: "clip-tip", hidden: "" });
  el.append(svg, line, knob, fi, fo, tip);

  const thumb = el.querySelector<HTMLElement>(".thumb");
  const gainY = (g: number) => {
    const db = Math.max(DB_MIN, Math.min(DB_MAX, toDb(g)));
    return PAD + ((DB_MAX - db) / (DB_MAX - DB_MIN)) * (height() - 2 * PAD);
  };

  const paint = (e: ClipEnvelope) => {
    env = e;
    const W = width();
    const H = height();
    const inPx = Math.max(0, Math.min(W, fadePx("in", e.fadeIn)));
    const outPx = Math.max(0, Math.min(W, fadePx("out", e.fadeOut)));
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    polyIn.setAttribute("points", inPx > 0.5 ? `0,0 ${inPx},0 0,${H}` : "");
    polyOut.setAttribute("points", outPx > 0.5 ? `${W},0 ${W - outPx},0 ${W},${H}` : "");
    fi.style.left = `${Math.max(0, Math.min(inPx, W - 10))}px`;
    fo.style.right = `${Math.max(0, Math.min(outPx, W - 10))}px`;
    const y = gainY(e.gain);
    line.style.top = `${y}px`;
    knob.style.top = `${y}px`;
    el.classList.toggle("gain-set", Math.abs(e.gain - 1) > 1e-4);
    el.classList.toggle("fade-set", e.fadeIn > 0 || e.fadeOut > 0);
    if (thumb) thumb.style.transform = e.gain === 1 ? "" : `scaleY(${Math.min(4, Math.max(0, e.gain))})`;
  };
  paint(env);

  const showTip = (text: string, x: number) => {
    tip.hidden = false;
    tip.textContent = text;
    tip.style.left = `${Math.max(0, Math.min(x, width() - 60))}px`;
  };

  /** Shared pointer-drag scaffold: preview on move, commit on release, Escape cancels. */
  const drag = (e: PointerEvent, onMove: (dx: number, dy: number) => void, onDone: () => void, onCancel: () => void) => {
    e.stopPropagation();
    e.preventDefault();
    if (!sel.state.value.clipIds.includes(clip.id)) sel.selectClips([clip.id]);
    const x0 = e.clientX;
    const y0 = e.clientY;
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      tip.hidden = true;
      el.classList.remove("adjusting");
    };
    const move = (ev: PointerEvent) => onMove(ev.clientX - x0, ev.clientY - y0);
    const up = () => {
      stop();
      onDone();
    };
    const cancel = () => {
      stop();
      onCancel();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      ev.stopPropagation();
      cancel();
    };
    el.classList.add("adjusting");
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  };

  const onKnob = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const start = envelopeOf(app, clip.id);
    const startDb = Math.max(DB_MIN, Math.min(DB_MAX, toDb(start.gain)));
    let g = start.gain;
    const span = Math.max(1, height() - 2 * PAD);
    drag(
      e,
      (_dx, dy) => {
        const fine = e.altKey ? 0.25 : 1;
        const db = Math.max(DB_MIN, Math.min(DB_MAX, startDb - ((dy * fine) / span) * (DB_MAX - DB_MIN)));
        g = Math.abs(db) < 0.25 ? 1 : fromDb(db); // detent at 0 dB
        paint({ ...start, gain: g });
        showTip(fmtDb(g), width() / 2 - 25);
      },
      () => {
        if (Math.abs(g - start.gain) > 1e-6) setEnvelope(app, [clip.id], { gain: g }, t("arrange.gain.title"));
      },
      () => paint(start),
    );
  };
  knob.addEventListener("pointerdown", onKnob);
  knob.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    setEnvelope(app, [clip.id], { gain: 1 }, t("arrange.gain.title"));
  });

  const fadeDrag = (side: "in" | "out") => (e: PointerEvent) => {
    if (e.button !== 0) return;
    const start = envelopeOf(app, clip.id);
    const key = side === "in" ? "fadeIn" : "fadeOut";
    const other = side === "in" ? start.fadeOut : start.fadeIn;
    let value = start[key];
    drag(
      e,
      (dx) => {
        // The pointer sits at `dx` px from where the handle was grabbed: its place gives the fade, through the markers for a warped clip.
        const grabbed = fadePx(side, start[key]);
        const room = audioSeconds(findClip(project, clip.id)?.clip as AudioClip) - other;
        value = Math.max(0, Math.min(fadeSeconds(side, Math.max(0, Math.min(width(), grabbed + (side === "in" ? dx : -dx)))), room));
        paint({ ...start, [key]: value });
        showTip(
          t("arrange.gain.fadeTip", { label: t(side === "in" ? "arrange.gain.fadeIn" : "arrange.gain.fadeOut"), value: value.toFixed(2) }),
          side === "in" ? fadePx(side, value) : width() - fadePx(side, value) - 60,
        );
      },
      () => {
        if (Math.abs(value - start[key]) > 1e-4)
          setEnvelope(app, [clip.id], { [key]: value }, t(side === "in" ? "arrange.gain.fadeIn" : "arrange.gain.fadeOut"));
      },
      () => paint(start),
    );
  };
  fi.addEventListener("pointerdown", fadeDrag("in"));
  fo.addEventListener("pointerdown", fadeDrag("out"));
  for (const n of [knob, fi, fo]) n.addEventListener("contextmenu", (ev) => ev.stopPropagation(), false);

  return () => {
    knob.removeEventListener("pointerdown", onKnob);
    for (const n of [svg, line, knob, fi, fo, tip]) n.remove();
    if (thumb) thumb.style.transform = "";
  };
}
