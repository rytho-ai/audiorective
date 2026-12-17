import { audibleBeat } from "../../audible-position";
import { cell, effect, untracked, type Cell } from "@audiorective/core";
import {
  mountPianoRoll as mountRoll,
  pianoRollModel,
  type PianoRollHandle,
  type PianoRollLayout,
  type PianoRollNoteEdit,
  type PianoRollRenderFrame,
  type PianoRollRenderer,
} from "@audiorective/widgets/piano-roll";
import type { MidiNote } from "@audiorective/midi";
import { selectionFor } from "@audiorective/daw/selection";
import type { MidiClip, ProjectTrack } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { trackColor } from "../../colors";
import { isDrumTrack } from "../../music";
import { auditionNote, holdNote } from "./audition";
import { clipAuditionButton } from "./clip-audition";
import { midiAuditionBeat, watchAudition } from "./audition-cursor";
import { listenControls } from "./listen";
import { NOTE_NAMES, PR_SNAPS, SCALES, inScale, nearestInScale, noteName, scaleLabel, scaleName, snapLabel, type ScaleChoice } from "./music-theory";
import { openPopup } from "./popup";
import { showMenu } from "../arrange/menu";
import { emptyEditor } from "./empty-state";
import { collapse, DUR, reduced, spawn } from "../../motion";
import "./editors.css";
import { t } from "../../i18n";

const VELOCITY_H = 64;
const RULER_H = 22;
const DEFAULT_VELOCITY = 0.8;

/** Page-level piano roll settings that survive closing and reopening the dock (not saved in the song). */
interface RollPrefs {
  snapIdx: Cell<number>;
  scale: Cell<ScaleChoice>;
  /** null = follow the default pick, "" = none */
  ghostTrackId: Cell<string | null>;
}
const prefsByApp = new WeakMap<App, RollPrefs>();
function prefsFor(app: App): RollPrefs {
  let p = prefsByApp.get(app);
  if (!p)
    prefsByApp.set(app, (p = { snapIdx: cell(2), scale: cell<ScaleChoice>({ root: 0, scale: "minor" }), ghostTrackId: cell<string | null>(null) }));
  return p;
}

interface Open {
  clip: MidiClip;
  track: ProjectTrack;
}

function findClip(app: App, clipId: string | null): Open | null {
  if (!clipId) return null;
  for (const track of app.project.tracks) {
    const clip = track.clips.find((c) => c.id === clipId);
    if (clip?.kind === "midi") return { clip, track };
  }
  return null;
}

const svgIcon = (d: string) => {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("fill", "none");
  s.setAttribute("stroke", "currentColor");
  s.setAttribute("stroke-width", "2");
  s.setAttribute("stroke-linecap", "round");
  s.setAttribute("stroke-linejoin", "round");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", d);
  s.append(p);
  return s;
};
const ICONS = {
  select: "M5 3l14 8-6 2-2 6z",
  draw: "M4 20l4-1 11-11-3-3L5 16z M14 6l3 3",
  erase: "M4 16l9-9 7 7-5 5H8z M9 21h11",
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export function mountPianoRoll(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const prefs = prefsFor(app);

  const host = h("div", { class: "pr" });
  root.append(host);
  d.add(() => host.remove());

  let currentDispose: (() => void) | null = null;
  let currentKey = "";

  const stop = effect(() => {
    const project = app.project; // tracked: New / Open
    const clipId = selectionFor(project).state.value.openClipId;
    project.cells.revision.value; // tracked: clip window / track changes
    const found = untracked(() => findClip(app, clipId));
    const sig = `${clipId}|${found ? [found.clip.time, found.clip.duration, found.clip.sourceOffset, found.track.id].join(",") : "none"}|${untracked(() => app.project.tracks.length)}`;
    if (sig === currentKey) return;
    currentKey = sig;
    currentDispose?.();
    currentDispose = null;
    host.replaceChildren();
    untracked(() => {
      currentDispose = found ? buildRoll(host, app, found, prefs) : emptyState(host, app);
    });
  });
  d.add(stop);
  d.add(() => currentDispose?.());
  return () => d.run();
}

function emptyState(host: HTMLElement, app: App): () => void {
  return emptyEditor(host, app, { title: t("editors.pr.title"), text: t("editors.pr.empty"), drums: false });
}

function buildRoll(host: HTMLElement, app: App, { clip, track }: Open, prefs: RollPrefs): () => void {
  const d = disposer();
  const project = app.project;
  const midi = clip.midi;
  const color = trackColor(project, track.id);
  const nsel = selectionFor(project);

  // ---------- helpers ----------
  const contentEnd = () => Math.max(4, clip.sourceOffset + clip.duration);
  const projectBeat = (contentBeat: number) => clip.time + contentBeat - clip.sourceOffset;
  const snapBeats = () => PR_SNAPS[prefs.snapIdx.value]!.beats;
  const edit = (label: string, recipe: Parameters<typeof midi.edit>[0]) => project.edit(label, () => midi.edit(recipe), { author: app.author });
  const selectedIds = () => new Set(nsel.state.value.noteIds);
  const noteById = (id: string) => midi.notes.value.find((n) => n.id === id);

  // bar numbers of this clip, in content beats
  const barMarks = () => {
    const marks: Array<{ beat: number; bar: number }> = [];
    const meter = project.meterMap;
    const end = contentEnd();
    const first = meter.beatToBar(Math.max(0, projectBeat(0))).bar;
    for (let bar = first; bar < first + 4096; bar++) {
      const cb = meter.barToBeat(bar) - clip.time + clip.sourceOffset;
      if (cb >= end - 1e-6) break;
      if (cb >= -1e-6) marks.push({ beat: Math.max(0, cb), bar });
    }
    return marks;
  };
  const lastBar = meterBarOf(project, projectBeat(contentEnd()) - 1e-6);
  const firstBar = meterBarOf(project, clip.time);

  // ghost notes (another MIDI track's notes in this clip's time span, in this clip's content beats)
  let ghostNotes: Array<{ start: number; duration: number; pitch: number }> = [];
  const pitchedOthers = () => project.tracks.filter((t) => t.id !== track.id && t.kind === "midi");
  const defaultGhost = () => {
    const others = pitchedOthers().filter((t) => !isDrumTrack(t));
    return (others.find((t) => t.name === "Lead") ?? others[0])?.id ?? "";
  };
  const ghostTrackId = () => {
    const v = prefs.ghostTrackId.value;
    const id = v === null ? defaultGhost() : v;
    return pitchedOthers().some((t) => t.id === id) ? id : "";
  };

  // ---------- DOM ----------
  const dot = h("span", { class: "pr-dot" });
  const title = h("div", { class: "pr-title" }, dot, h("strong", {}, project.clipName(clip.id) || track.name));
  const range = h("div", { class: "pr-range" }, t("editors.pr.bars", { from: firstBar, to: lastBar }));
  const toolBtns = (["select", "draw", "erase"] as const).map((tool) =>
    h("button", {
      class: "icon-btn pr-tool",
      "data-tool": tool,
      title: t(`editors.tool.${tool}`),
      "aria-label": t(`editors.tool.${tool}`),
      onclick: () => (app.ui.tool.value = tool),
    }),
  );
  toolBtns.forEach((b, i) => b.append(svgIcon(Object.values(ICONS)[i]!)));
  const pillText = (label: string) => {
    const small = h("small", {}, label);
    const val = h("span", {}, "");
    return { small, val, set: (v: string) => (val.textContent = v), el: [small, val] as HTMLElement[] };
  };
  const snapPill = pillText(t("editors.pr.snap"));
  const snapBtn = h("button", { class: "pill pr-pill", "data-role": "snap" }, ...snapPill.el);
  const scalePill = pillText(t("editors.pr.scale"));
  const scaleBtn = h("button", { class: "pill pr-pill inline", "data-role": "scale" }, ...scalePill.el);
  const fitBtn = h("button", { class: "pill pr-pill inline", "data-role": "fit", text: t("editors.pr.fit") });
  const quantBtn = h("button", { class: "pill pr-pill inline", "data-role": "quantize", text: t("editors.pr.quantize") });
  const ghostBtn = h("button", { class: "pr-ghost", "data-role": "ghost" });
  const zoomOutBtn = h("button", { class: "icon-btn sm", title: t("editors.pr.zoomOut"), "aria-label": t("editors.pr.zoomOut"), text: "−" });
  const zoomInBtn = h("button", { class: "icon-btn sm", title: t("editors.pr.zoomIn"), "aria-label": t("editors.pr.zoomIn"), text: "+" });
  const listen = listenControls(app, () => {
    const f = findClip(app, clip.id);
    return f ? { clipId: clip.id, trackId: f.track.id, startBeat: f.clip.time, endBeat: f.clip.time + f.clip.duration } : null;
  });
  d.add(listen.dispose);
  const audition = clipAuditionButton(app, () => {
    const f = findClip(app, clip.id);
    return f ? { clipId: clip.id, trackId: f.track.id } : null;
  });
  d.add(audition.dispose);
  const header = h(
    "div",
    { class: "pr-header" },
    title,
    range,
    h("span", { class: "pr-sep" }),
    h("div", { class: "pr-tools" }, ...toolBtns),
    snapBtn,
    scaleBtn,
    fitBtn,
    quantBtn,
    h("span", { class: "spacer" }),
    audition.el,
    listen.el,
    ghostBtn,
    zoomOutBtn,
    zoomInBtn,
  );
  dot.style.background = color;

  const rulerCorner = h("div", { class: "pr-corner" }, t("editors.pr.bar"));
  const ruler = h("div", { class: "pr-ruler" });
  /** The playhead's triangle on the bar ruler; moved with the audible position every frame. */
  const rulerHead = h("div", { class: "pr-ruler-head", "data-role": "pr-ruler-head" });
  /** The audition cursor's triangle on the ruler, in the audition accent; hidden unless a clip or range audition passes over this clip. */
  const rulerAudition = h("div", { class: "pr-ruler-audition", "data-role": "pr-ruler-audition", hidden: true });
  const keys = h("div", { class: "pr-keys-col" });
  const velLabel = h("div", { class: "pr-vel-label" }, t("editors.pr.velocity"));
  const body = h("div", { class: "pr-body" });
  const rollMount = h("div", { class: "pr-roll" });
  const wrap = h("div", { class: "pr-wrap", tabindex: "-1" }, h("div", { class: "pr-rulerrow" }, rulerCorner, ruler), rollMount);
  host.append(header, wrap);
  d.add(() => {
    header.remove();
    wrap.remove();
  });

  // ---------- layout (keyboard + bar ruler around the widget's viewport) ----------
  let controls: Parameters<PianoRollLayout>[2] | null = null;
  let lastLayoutFrame: Parameters<ReturnType<PianoRollLayout>["render"]>[0] | null = null;
  const layout: PianoRollLayout = (lroot, viewport, c) => {
    controls = c;
    const keyPane = h("div", { class: "pr-keys" });
    keys.replaceChildren(keyPane, velLabel);
    body.append(keys, viewport);
    lroot.append(body);
    const drawRuler = (f: NonNullable<typeof lastLayoutFrame>) => {
      const ppb = f.viewport.pixelsPerUnit;
      const nodes: HTMLElement[] = [];
      for (const m of barMarks()) {
        const x = m.beat * ppb - f.viewport.scrollLeft;
        if (x < -40 || x > f.viewport.width + 4) continue;
        nodes.push(h("span", { class: "pr-bar", style: { left: `${x}px` }, text: String(m.bar) }));
      }
      ruler.replaceChildren(...nodes, rulerHead, rulerAudition);
    };
    const ro = new ResizeObserver(() => fitHeight());
    ro.observe(wrap);
    return {
      render(frame) {
        lastLayoutFrame = frame;
        keyPane.style.height = `${frame.height}px`;
        const rows = frame.pitches.high - frame.pitches.low + 1;
        const rowH = frame.height / rows;
        // note labels size to the row; rows too short for legible text show no label instead of a clipped one
        wrap.style.setProperty("--pr-row-h", `${rowH}px`);
        wrap.dataset.compact = String(rowH < 9);
        const nodes: HTMLElement[] = [];
        for (let p = frame.pitches.high; p >= frame.pitches.low; p--) {
          const black = [1, 3, 6, 8, 10].includes(p % 12);
          const el = h("div", { class: "pr-key", "data-black": String(black), "data-pitch": String(p) });
          el.textContent = p % 12 === 0 ? `C${Math.floor(p / 12) - 1}` : "";
          Object.assign(el.style, { top: `${frame.pitchToY(p)}px`, height: `${rowH}px`, lineHeight: `${rowH}px` });
          nodes.push(el);
        }
        keyPane.replaceChildren(...nodes);
        applyKeyFilters();
        drawRuler(frame);
      },
      dispose() {
        ro.disconnect();
        body.remove();
      },
    };
  };

  // ---------- renderer (rows, ghost notes, notes, gesture previews) ----------
  const rowsLayer = h("div", { class: "pr-layer pr-rows" });
  const ghostLayer = h("div", { class: "pr-layer pr-ghosts" });
  const notesLayer = h("div", { class: "pr-layer pr-notes" });
  const previewLayer = h("div", { class: "pr-layer pr-preview" });
  /** The audition cursor: a line at the audible beat of a running clip or range audition (the arrangement playhead does not move for it). */
  const auditionLine = h("div", { class: "pr-audition-line", "data-role": "pr-audition-line", hidden: true });
  /** Removed notes collapse here, apart from notesLayer, because every redraw replaces the notes layer's children. */
  const leavingLayer = h("div", { class: "pr-layer pr-leaving" });
  let frame: PianoRollRenderFrame | null = null;
  let rootEl: HTMLElement | null = null;

  const rowH = (f: PianoRollRenderFrame) => f.height / (f.pitches.high - f.pitches.low + 1);
  const noteRect = (f: PianoRollRenderFrame, n: { pitch: number; start: number; duration: number }) => {
    const x = f.timeToX(n.start);
    return { x, y: f.pitchToY(n.pitch), w: Math.max(2, f.timeToX(n.start + n.duration) - x), h: Math.max(2, rowH(f) - 1) };
  };

  const drawRows = () => {
    const f = frame;
    if (!f) return;
    const scale = prefs.scale.value;
    const nodes: HTMLElement[] = [];
    const hh = rowH(f);
    for (let p = f.pitches.high; p >= f.pitches.low; p--) {
      const black = [1, 3, 6, 8, 10].includes(p % 12);
      const el = h("div", {
        class: "pr-row",
        "data-black": String(black),
        "data-scale": String(inScale(p, scale)),
        "data-root": String((((p - scale.root) % 12) + 12) % 12 === 0),
      });
      Object.assign(el.style, { top: `${f.pitchToY(p)}px`, height: `${hh}px` });
      nodes.push(el);
    }
    rowsLayer.replaceChildren(...nodes);
  };

  const drawGhosts = () => {
    const f = frame;
    if (!f) return;
    ghostLayer.replaceChildren(
      ...ghostNotes
        .filter((n) => n.pitch >= f.pitches.low && n.pitch <= f.pitches.high)
        .map((n) => {
          const r = noteRect(f, n);
          return h("div", { class: "pr-ghost-note", style: { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` } });
        }),
    );
  };

  const applySelectionClasses = () => {
    const ids = selectedIds();
    for (const el of Array.from(notesLayer.querySelectorAll<HTMLElement>("[data-note-id]")))
      el.dataset.selected = String(ids.has(el.dataset.noteId!));
  };

  /** Note elements of the previous draw, to tell new notes (grow in) from removed ones (collapse). */
  let prevNotes: Map<string, HTMLElement> | null = null;
  let prevSig = "";
  const spawnedAt = new Map<string, number>();
  const drawNotes = () => {
    const f = frame;
    if (!f) return;
    const sig = `${f.timeToX(0)}|${f.timeToX(1)}|${f.pitches.low}|${f.pitches.high}|${f.height}`;
    const fresh = new Map<string, HTMLElement>();
    const played = f.window;
    const nodes: HTMLElement[] = [];
    const shade = (from: number, to: number) =>
      h("div", { class: "ar-pr-window-shade", style: { left: `${f.timeToX(from)}px`, width: `${Math.max(0, f.timeToX(to) - f.timeToX(from))}px` } });
    if (played) {
      if (played.start > 0) nodes.push(shade(0, played.start));
      if (played.end < f.duration) nodes.push(shade(played.end, f.duration));
    }
    const ids = selectedIds();
    for (const n of f.notes) {
      const r = noteRect(f, n);
      const el = h("button", {
        class: "ar-pr-note pr-note",
        type: "button",
        "data-note-id": n.id,
        "data-selected": String(ids.has(n.id)),
        "aria-label": t("editors.pr.note.aria", {
          name: noteName(n.pitch),
          start: n.start.toFixed(2),
          end: (n.start + n.duration).toFixed(2),
          vel: Math.round(n.velocity * 127),
        }),
        style: { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px`, opacity: String(0.55 + 0.45 * n.velocity) },
      });
      if (played && (n.start + n.duration <= played.start || n.start >= played.end)) el.dataset.outside = "true";
      el.textContent = noteName(n.pitch);
      el.onpointerdown = (e) => {
        if (app.ui.tool.value === "select") f.onNotePointerDown(n, e);
      };
      el.onclick = () => f.onNoteClick(n);
      nodes.push(el);
      fresh.set(n.id, el);
    }
    notesLayer.replaceChildren(...nodes);
    // continuity: only when the viewport did not move (a scroll or zoom redraws everything without meaning)
    const now = performance.now();
    if (prevNotes && prevSig === sig && !reduced()) {
      let n = 0;
      for (const id of fresh.keys()) if (!prevNotes.has(id) && n++ < 60) spawnedAt.set(id, now);
      n = 0;
      for (const [id, old] of prevNotes)
        if (!fresh.has(id) && n++ < 60) {
          old.removeAttribute("data-selected");
          leavingLayer.append(old);
          collapse(old);
        }
    }
    // one change can redraw more than once: a note still mid-spawn restarts its grow where the last one stopped
    for (const [id, el] of fresh) {
      const t0 = spawnedAt.get(id);
      if (t0 === undefined) continue;
      if (now - t0 >= DUR.spawn) spawnedAt.delete(id);
      else spawn(el, DUR.spawn, now - t0);
    }
    prevNotes = fresh;
    prevSig = sig;
  };

  const renderer: PianoRollRenderer = (r) => {
    rootEl = r;
    r.append(rowsLayer, ghostLayer, notesLayer, leavingLayer, previewLayer, auditionLine);
    return {
      render(f) {
        frame = f;
        drawRows();
        drawGhosts();
        drawNotes();
      },
      dispose() {
        rootEl = null;
        r.replaceChildren();
      },
    };
  };

  // ---------- the widget ----------
  const model = pianoRollModel(midi, { duration: contentEnd, window: () => ({ start: clip.sourceOffset, end: clip.sourceOffset + clip.duration }) });
  d.add(() => model.dispose());

  const pitchBounds = (() => {
    const all = midi.notes.value;
    const lo = all.length ? Math.min(...all.map((n) => n.pitch)) : 55;
    const hi = all.length ? Math.max(...all.map((n) => n.pitch)) : 72;
    return { lo, hi };
  })();
  let pitchWindow = { low: 0, high: 0 };
  const choosePitchRange = (maxRows: number) => {
    const span = pitchBounds.hi - pitchBounds.lo + 3;
    const rows = clamp(Math.max(span, 15), 13, Math.max(13, maxRows));
    const mid = Math.round((pitchBounds.lo + pitchBounds.hi) / 2);
    let low = Math.round(mid - rows / 2);
    low = clamp(low, 0, 127 - rows + 1);
    pitchWindow = { low, high: low + rows - 1 };
  };
  choosePitchRange(24);

  const snapMode = () => (snapBeats() > 0 ? ("beat" as const) : ("off" as const));
  const gridFor = () => {
    const step = snapBeats() > 0 ? snapBeats() : 0.25;
    const end = contentEnd();
    const beats: number[] = [];
    for (let i = 0; i * step <= end + 1e-9; i++) beats.push(Math.round(i * step * 1e6) / 1e6);
    return { beats, downbeats: barMarks().map((m) => m.beat) };
  };

  const onNoteEdit = (e: PianoRollNoteEdit) => {
    const ids = selectedIds();
    const dStart = e.note.start - e.previous.start;
    const dPitch = e.note.pitch - e.previous.pitch;
    const group = e.kind === "move" && ids.size > 1 && ids.has(e.note.id);
    edit(e.kind === "velocity" ? t("editors.edit.velocity") : e.kind === "move" ? t("editors.edit.move") : t("editors.edit.resize"), (draft) => {
      if (group) {
        for (const n of draft) {
          if (!ids.has(n.id)) continue;
          n.start = Math.max(0, n.start + dStart);
          n.pitch = clamp(n.pitch + dPitch, 0, 127);
        }
        return;
      }
      const t = draft.find((n) => n.id === e.note.id);
      // a resize past the note's start never leaves a sliver: one grid step is the shortest note
      const minDuration = snapBeats() > 0 ? snapBeats() : 0.0625;
      const duration = e.kind === "resize-end" ? Math.max(minDuration, e.note.duration) : e.note.duration;
      if (t) Object.assign(t, { start: e.note.start, duration, pitch: e.note.pitch, velocity: e.note.velocity });
    });
    if (e.kind === "move" || e.kind === "resize-end") auditionNote(app, track.id, e.note.pitch, e.note.velocity, 0.25);
  };
  const removeIds = (ids: Set<string>, label: string) => {
    if (!ids.size) return;
    edit(label, (draft) => {
      for (let i = draft.length - 1; i >= 0; i--) if (ids.has(draft[i]!.id)) draft.splice(i, 1);
    });
    nsel.selectNotes([...selectedIds()].filter((id) => !ids.has(id)));
  };

  const handle: PianoRollHandle = mountRoll(rollMount, {
    model,
    label: t("editors.pr.title"),
    pitches: pitchWindow,
    grid: gridFor(),
    snap: snapMode(),
    renderer,
    layout,
    velocityLane: true,
    onNoteEdit,
    onNoteAdd: (n) => {
      edit(
        t("editors.edit.add"),
        (draft) => void draft.push({ pitch: n.pitch, velocity: n.velocity || DEFAULT_VELOCITY, start: n.start, duration: n.duration }),
      );
      auditionNote(app, track.id, n.pitch, n.velocity || DEFAULT_VELOCITY);
    },
    onNoteDelete: (n) => {
      const ids = selectedIds();
      removeIds(ids.has(n.id) ? ids : new Set([n.id]), t("editors.edit.delete"));
    },
  });
  d.add(() => handle.dispose());
  d.add(
    effect(() => {
      const err = handle.error.value;
      if (err) console.error("[piano roll]", err);
    }),
  );

  // ---------- fit the grid to the dock ----------
  function fitHeight() {
    const avail = wrap.clientHeight - RULER_H - VELOCITY_H - 2;
    if (avail < 60) return;
    const rows = pitchWindow.high - pitchWindow.low + 1;
    const maxRows = Math.floor(avail / 11);
    if (rows > maxRows || rows < 13) {
      choosePitchRange(maxRows);
      handle.setPitchRange(pitchWindow);
    }
    body.style.setProperty("--piano-roll-height", `${avail}px`);
    host.style.setProperty("--piano-roll-height", `${avail}px`);
  }
  host.style.setProperty("--piano-roll-velocity-height", `${VELOCITY_H}px`);
  requestAnimationFrame(fitHeight);
  // A label that does not fit its note (too short a note) is hidden rather than cut off.
  let labelRaf = 0;
  const fitLabels = () => {
    labelRaf = 0;
    for (const el of Array.from(wrap.querySelectorAll<HTMLElement>(".pr-note"))) {
      el.dataset.nolabel = "false";
      if (el.scrollWidth > el.clientWidth + 1) el.dataset.nolabel = "true";
    }
  };
  const labelObserver = new MutationObserver(() => {
    if (!labelRaf) labelRaf = requestAnimationFrame(fitLabels);
  });
  labelObserver.observe(wrap, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
  requestAnimationFrame(fitLabels);
  d.add(() => {
    labelObserver.disconnect();
    cancelAnimationFrame(labelRaf);
  });

  // ---------- reflect state in the header ----------
  const refreshHeader = () => {
    const tool = app.ui.tool.value;
    toolBtns.forEach((b) => b.classList.toggle("primary", b.dataset.tool === tool));
    snapPill.set(snapLabel(PR_SNAPS[prefs.snapIdx.value]!));
    scalePill.set("");
    scaleBtn.replaceChildren(h("small", {}, t("editors.pr.scale")), h("span", {}, scaleLabel(prefs.scale.value)));
    const gid = ghostTrackId();
    const gname = project.tracks.find((t) => t.id === gid)?.name;
    ghostBtn.textContent = gname ? t("editors.ghost.named", { name: gname }) : t("editors.ghost.none");
    quantBtn.toggleAttribute("disabled", snapBeats() <= 0);
    wrap.dataset.tool = tool;
  };
  d.add(
    effect(() => {
      refreshHeader();
    }),
  );
  d.add(
    effect(() => {
      handle.setSnap(snapMode());
      handle.setGrid(gridFor());
      untracked(drawRows);
    }),
  );
  d.add(
    effect(() => {
      prefs.scale.value;
      untracked(drawRows);
    }),
  );
  d.add(
    effect(() => {
      const ids = nsel.state.value.noteIds;
      untracked(() => {
        applySelectionClasses();
        handle.setActiveNote(ids.length ? ids[ids.length - 1]! : null);
      });
    }),
  );
  // ghost notes follow the chosen track's clips
  d.add(
    effect(() => {
      project.cells.revision.value;
      const gid = ghostTrackId();
      const g = project.tracks.find((t) => t.id === gid);
      const out: typeof ghostNotes = [];
      const spanStart = clip.time;
      const spanEnd = clip.time + clip.duration;
      for (const gc of g?.clips ?? []) {
        if (gc.kind !== "midi" || gc.time >= spanEnd || gc.time + gc.duration <= spanStart) continue;
        for (const n of gc.midi.notes.value) {
          if (n.start + n.duration <= gc.sourceOffset || n.start >= gc.sourceOffset + gc.duration) continue;
          const start = gc.time + n.start - gc.sourceOffset - clip.time + clip.sourceOffset;
          if (start + n.duration <= clip.sourceOffset || start >= clip.sourceOffset + clip.duration) continue;
          out.push({ start, duration: n.duration, pitch: n.pitch });
        }
      }
      ghostNotes = out;
      untracked(() => {
        drawGhosts();
        refreshHeader();
      });
    }),
  );

  // ---------- playhead ----------
  let raf = 0;
  const tick = () => {
    const beat = audibleBeat(app) - clip.time + clip.sourceOffset;
    const inside = beat >= 0 && beat <= contentEnd();
    handle.setPlayhead(inside ? beat : null);
    const f = lastLayoutFrame;
    const x = f ? beat * f.viewport.pixelsPerUnit - f.viewport.scrollLeft : -1;
    const show = inside && !!f && x >= 0 && x <= f.viewport.width;
    rulerHead.style.display = show ? "" : "none";
    if (show) rulerHead.style.transform = `translateX(${x}px)`;
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  d.add(() => cancelAnimationFrame(raf));

  // ---------- audition cursor (only while an audition runs) ----------
  d.add(
    watchAudition(app, midiAuditionBeat(app, clip, track.id), (beat) => {
      const f = frame;
      const lf = lastLayoutFrame;
      const on = beat !== null && !!f;
      auditionLine.hidden = !on;
      if (on) auditionLine.style.left = `${f.timeToX(beat)}px`;
      const x = beat !== null && lf ? beat * lf.viewport.pixelsPerUnit - lf.viewport.scrollLeft : -1;
      const inView = x >= 0 && !!lf && x <= lf.viewport.width;
      rulerAudition.hidden = !inView;
      if (inView) rulerAudition.style.transform = `translateX(${x}px)`;
    }),
  );

  // ---------- header actions ----------
  snapBtn.onclick = () =>
    openPopup(snapBtn, [
      PR_SNAPS.map((s, i) => ({ label: snapLabel(s), active: i === prefs.snapIdx.value, onPick: () => (prefs.snapIdx.value = i) })),
    ]);
  scaleBtn.onclick = () =>
    openPopup(scaleBtn, [
      NOTE_NAMES.map((n, i) => ({
        label: n,
        active: i === prefs.scale.value.root,
        onPick: () => (prefs.scale.value = { ...prefs.scale.value, root: i }),
      })),
      SCALES.map((s) => ({
        label: scaleName(s.id),
        active: s.id === prefs.scale.value.scale,
        onPick: () => (prefs.scale.value = { ...prefs.scale.value, scale: s.id }),
      })),
    ]);
  ghostBtn.onclick = () =>
    openPopup(ghostBtn, [
      [
        { label: t("editors.ghost.off"), active: ghostTrackId() === "", onPick: () => (prefs.ghostTrackId.value = "") },
        ...pitchedOthers().map((t) => ({ label: t.name, active: ghostTrackId() === t.id, onPick: () => (prefs.ghostTrackId.value = t.id) })),
      ],
    ]);
  zoomInBtn.onclick = () => controls?.setZoom(Math.min(64, (handle.getViewport().pixelsPerUnit / (lastLayoutFrame ? baseScale() : 1)) * 2));
  zoomOutBtn.onclick = () => controls?.setZoom(Math.max(1, handle.getViewport().pixelsPerUnit / (lastLayoutFrame ? baseScale() : 1) / 2));
  const baseScale = () => Math.max(1, (lastLayoutFrame?.viewport.width ?? 1) / contentEnd());

  fitBtn.onclick = () => {
    const scale = prefs.scale.value;
    const ids = selectedIds();
    const targets = midi.notes.value.filter((n) => (ids.size ? ids.has(n.id) : true) && !inScale(n.pitch, scale));
    if (!targets.length) return;
    const map = new Map(targets.map((n) => [n.id, nearestInScale(n.pitch, scale)]));
    edit(t("editors.edit.fit"), (draft) => {
      for (const n of draft) {
        const p = map.get(n.id);
        if (p !== undefined) n.pitch = p;
      }
    });
  };
  quantBtn.onclick = () => {
    const step = snapBeats();
    if (step <= 0) return;
    const ids = selectedIds();
    const end = contentEnd();
    edit(t("editors.edit.quantize"), (draft) => {
      for (const n of draft) {
        if (ids.size && !ids.has(n.id)) continue;
        n.start = clamp(Math.round(n.start / step) * step, 0, Math.max(0, end - 0.01));
      }
    });
  };

  // ---------- pointer tools ----------
  const gridCoords = (e: { clientX: number; clientY: number }) => {
    const f = frame;
    if (!f || !rootEl) return null;
    const r = rootEl.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    const ppb = f.timeToX(1) - f.timeToX(0);
    const hh = rowH(f);
    const beat = (x - f.timeToX(0)) / ppb;
    const pitch = f.pitches.high - Math.floor(y / hh);
    return { x, y, beat, pitch, inside: y >= 0 && y <= f.height && x >= 0 };
  };
  const dur = () => contentEnd();
  const snapStart = (beat: number) => {
    const s = snapBeats();
    return clamp(s > 0 ? Math.floor(beat / s + 1e-6) * s : beat, 0, dur() - 0.0625);
  };
  const snapEnd = (beat: number, start: number) => {
    const s = snapBeats();
    const e = s > 0 ? Math.max(start + s, Math.round(beat / s) * s) : Math.max(start + 0.25, beat);
    return Math.min(dur(), e);
  };
  const showPreview = (items: Array<{ start: number; duration: number; pitch: number }>, cls = "pr-new") => {
    const f = frame;
    if (!f) return;
    previewLayer.replaceChildren(
      ...items.map((n) => {
        const r = noteRect(f, n);
        return h("div", { class: cls, style: { left: `${r.x}px`, top: `${r.y}px`, width: `${r.w}px`, height: `${r.h}px` } });
      }),
    );
  };
  const track_ = (move: (e: PointerEvent) => void, up: (e: PointerEvent) => void) => {
    const onMove = (e: PointerEvent) => move(e);
    const onUp = (e: PointerEvent) => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      up(e);
    };
    const onCancel = (e: PointerEvent) => {
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onCancel, true);
      previewLayer.replaceChildren();
      void e;
    };
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onCancel, true);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0 || !frame) return;
    const target = e.target as HTMLElement;
    const viewportEl = rootEl?.closest(".ar-pr-surface")?.parentElement ?? null;
    if (!viewportEl?.contains(target)) return;
    wrap.focus({ preventScroll: true });
    const g = gridCoords(e);
    if (!g || !g.inside) return; // velocity lane etc.: the widget handles it
    const tool = app.ui.tool.value;
    const noteEl = target.closest<HTMLElement>("[data-note-id]");

    if (tool === "draw") {
      e.preventDefault();
      e.stopPropagation();
      const start = snapStart(g.beat);
      const pitch = clamp(g.pitch, 0, 127);
      let length = snapEnd(g.beat, start) - start;
      const release = holdNote(app, track.id, pitch, DEFAULT_VELOCITY);
      showPreview([{ start, duration: length, pitch }]);
      track_(
        (ev) => {
          const c = gridCoords(ev);
          if (c) length = Math.max(0.0625, snapEnd(c.beat, start) - start);
          showPreview([{ start, duration: length, pitch }]);
        },
        () => {
          release();
          previewLayer.replaceChildren();
          edit(t("editors.edit.add"), (draft) => void draft.push({ pitch, velocity: DEFAULT_VELOCITY, start, duration: length }));
        },
      );
      return;
    }

    if (tool === "erase") {
      e.preventDefault();
      e.stopPropagation();
      const doomed = new Set<string>();
      const mark = (el: Element | null) => {
        const n = el?.closest<HTMLElement>("[data-note-id]");
        if (n?.dataset.noteId && !doomed.has(n.dataset.noteId)) {
          doomed.add(n.dataset.noteId);
          n.dataset.erasing = "true";
        }
      };
      mark(noteEl);
      track_(
        (ev) => mark(document.elementFromPoint(ev.clientX, ev.clientY)),
        () => removeIds(doomed, doomed.size > 1 ? t("editors.edit.erase") : t("editors.edit.delete")),
      );
      return;
    }

    // select tool
    if (noteEl) {
      const id = noteEl.dataset.noteId!;
      const ids = selectedIds();
      if (e.shiftKey) {
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        nsel.selectNotes([...ids]);
      } else if (!ids.has(id)) nsel.selectNotes([id]);
      const n = noteById(id);
      if (n) auditionNote(app, track.id, n.pitch, n.velocity, 0.3);
      return; // the widget owns move / resize from here
    }
    e.preventDefault();
    e.stopPropagation(); // keep the widget's own time-range selection out of it: rubber band instead
    const x0 = g.x;
    const y0 = g.y;
    const base = e.shiftKey ? selectedIds() : new Set<string>();
    const box = h("div", { class: "pr-rubber" });
    previewLayer.replaceChildren(box);
    const place = (ev: PointerEvent) => {
      const c = gridCoords(ev);
      if (!c) return null;
      const r = { l: Math.min(x0, c.x), t: Math.min(y0, c.y), r: Math.max(x0, c.x), b: Math.max(y0, c.y) };
      Object.assign(box.style, { left: `${r.l}px`, top: `${r.t}px`, width: `${r.r - r.l}px`, height: `${r.b - r.t}px` });
      return r;
    };
    track_(
      (ev) => void place(ev),
      (ev) => {
        const r = place(ev);
        previewLayer.replaceChildren();
        const f = frame;
        if (!r || !f) return;
        const picked = new Set(base);
        if (r.r - r.l > 3 || r.b - r.t > 3) {
          for (const n of midi.notes.value) {
            const nr = noteRect(f, n);
            if (nr.x < r.r && nr.x + nr.w > r.l && nr.y < r.b && nr.y + nr.h > r.t) picked.add(n.id);
          }
        }
        nsel.selectNotes([...picked]);
      },
    );
  };
  wrap.addEventListener("pointerdown", onPointerDown, true);
  d.add(() => wrap.removeEventListener("pointerdown", onPointerDown, true));

  // keyboard: Delete / Backspace remove the selection, Ctrl+A selects all, Escape clears
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
    if (e.key === "Delete" || e.key === "Backspace") {
      // with the roll focused and notes selected, Delete removes the notes and never reaches the arrangement's
      // "delete clip"; with no selected notes the key falls through to the global edit.delete command
      const ids = selectedIds();
      if (!ids.size) return;
      e.preventDefault();
      e.stopPropagation();
      removeIds(ids, t("editors.edit.delete"));
    } else if ((e.key === "a" || e.key === "A") && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      e.stopPropagation();
      nsel.selectNotes(midi.notes.value.map((n) => n.id));
    } else if (e.key === "Escape") {
      nsel.selectNotes([]);
    }
  };
  wrap.addEventListener("keydown", onKeyDown, true);
  d.add(() => wrap.removeEventListener("keydown", onKeyDown, true));

  // mouse wheel scrolls the visible pitch window (the widget has no vertical scroll)
  const onWheel = (e: WheelEvent) => {
    if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || !rootEl) return;
    const g = gridCoords(e);
    if (!g?.inside) return;
    e.preventDefault();
    const rows = pitchWindow.high - pitchWindow.low + 1;
    const shift = Math.round(clamp(e.deltaY / 40, -4, 4)) || Math.sign(e.deltaY);
    const low = clamp(pitchWindow.low - shift, 0, 127 - rows + 1);
    pitchWindow = { low, high: low + rows - 1 };
    handle.setPitchRange(pitchWindow);
  };
  wrap.addEventListener("wheel", onWheel, { passive: false });
  d.add(() => wrap.removeEventListener("wheel", onWheel));

  // per-pitch mute / solo (playback only): state is workspace.cells.pitchFilters; right-click a key to change it
  function applyKeyFilters() {
    const row = app.ws.cells.pitchFilters.value[track.id];
    keys.querySelectorAll<HTMLElement>(".pr-key").forEach((el) => {
      const pitch = Number(el.dataset.pitch);
      el.classList.toggle("pf-muted", !!row?.muted.includes(pitch) || (!!row?.solo.length && !row.solo.includes(pitch)));
      el.classList.toggle("pf-solo", !!row?.solo.includes(pitch));
    });
  }
  d.add(
    effect(() => {
      app.ws.cells.pitchFilters.value;
      untracked(applyKeyFilters);
    }),
  );
  keys.addEventListener("contextmenu", (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>("[data-pitch]");
    if (!k) return;
    e.preventDefault();
    const pitch = Number(k.dataset.pitch);
    const row = app.ws.cells.pitchFilters.value[track.id];
    const muted = !!row?.muted.includes(pitch);
    const solo = !!row?.solo.includes(pitch);
    showMenu(e.clientX, e.clientY, [
      { label: t(muted ? "editors.pf.unmute" : "editors.pf.mute"), run: () => app.ws.setPitchMute(track.id, pitch, !muted) },
      { label: t(solo ? "editors.pf.unsolo" : "editors.pf.solo"), run: () => app.ws.setPitchSolo(track.id, pitch, !solo) },
      ...(row && (row.muted.length || row.solo.length)
        ? ["sep" as const, { label: t("editors.pf.clear"), run: () => app.ws.clearPitchFilters(track.id) }]
        : []),
    ]);
  });

  // clicking a piano key sounds it
  keys.addEventListener("pointerdown", (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>("[data-pitch]");
    if (!k) return;
    const release = holdNote(app, track.id, Number(k.dataset.pitch), DEFAULT_VELOCITY);
    const up = () => {
      release();
      window.removeEventListener("pointerup", up, true);
    };
    window.addEventListener("pointerup", up, true);
  });

  return () => d.run();
}

function meterBarOf(project: App["project"], beat: number): number {
  return project.meterMap.beatToBar(Math.max(0, beat)).bar;
}

export type { MidiNote };
