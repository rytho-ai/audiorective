import { audibleBeat } from "../../audible-position";
import { cell, effect, untracked } from "@audiorective/core";
import { mountStepGrid as mountGrid, stepGridModel } from "@audiorective/widgets";
import { selectionFor } from "@audiorective/daw/selection";
import type { MidiClip, ProjectTrack } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { trackColor } from "../../colors";
import { isDrumTrack } from "../../music";
import { auditionNote } from "./audition";
import { clipAuditionButton } from "./clip-audition";
import { midiAuditionBeat, watchAudition } from "./audition-cursor";
import { listenControls } from "./listen";
import { noteName } from "./music-theory";
import { openPopup } from "./popup";
import { emptyEditor } from "./empty-state";
import { stepGridLabels } from "./step-labels";
import "./editors.css";
import { t } from "../../i18n";

const STEPS_PER_BAR = 16;

export interface Open {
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

/** Drum lanes of a track: one per saved sampler zone (one key each), highest key on top. */
export function drumLanes(track: ProjectTrack): Array<{ name: string; key: number }> {
  const zones = [...(track.sampler?.zones ?? [])].sort((a, b) => b.lowNote - a.lowNote);
  const used = new Set<string>();
  return zones.map((z) => {
    let name = z.name?.trim() || noteName(z.lowNote);
    if (used.has(name)) name = `${name} ${z.lowNote}`;
    used.add(name);
    return { name, key: z.lowNote };
  });
}

export function mountStepGrid(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const host = h("div", { class: "sg" });
  root.append(host);
  d.add(() => host.remove());

  let current: (() => void) | null = null;
  let currentKey = "";
  d.add(
    effect(() => {
      const project = app.project;
      const clipId = selectionFor(project).state.value.openClipId;
      project.cells.revision.value;
      const found = untracked(() => findClip(app, clipId));
      const sig = `${clipId}|${found ? [found.clip.time, found.clip.duration, found.clip.sourceOffset, found.track.id, found.track.sampler?.zones.length ?? 0].join(",") : "none"}`;
      if (sig === currentKey) return;
      currentKey = sig;
      current?.();
      current = null;
      host.replaceChildren();
      untracked(() => {
        if (found && isDrumTrack(found.track)) current = buildGrid(host, app, found);
        else if (found)
          current = emptyEditor(host, app, {
            title: t("editors.sg.notDrums"),
            text: t("editors.sg.notDrums.text"),
            drums: true,
            extra: h("button", { class: "pill sm", text: t("editors.sg.usePiano"), onclick: () => (app.ui.dock.value = "piano") }),
          });
        else current = emptyEditor(host, app, { title: t("editors.sg.title"), text: t("editors.sg.empty"), drums: true });
      });
    }),
  );
  d.add(() => current?.());
  return () => d.run();
}

/** The step grid over one clip (also drawn under the pads). */
export function buildGrid(host: HTMLElement, app: App, { clip, track }: Open): () => void {
  const d = disposer();
  const project = app.project;
  const nsel = selectionFor(project);
  const lanes = drumLanes(track);
  const laneKey = new Map(lanes.map((l) => [l.name, l.key]));
  const bars = Math.max(1, Math.ceil(clip.duration / 4 - 1e-9));

  const clipLabel = (c: { id: string; time: number }) => {
    const bar = project.meterMap.beatToBar(c.time).bar;
    return t("editors.sg.clipBar", { name: project.clipName(c.id) || track.name, bar });
  };
  const siblings = () => track.clips.filter((c) => c.kind === "midi");

  // ---- header ----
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
  const clipBtn = h("button", { class: "pill sg-clip", "data-role": "sg-clip" });
  const linkedBadge = h("span", { class: "sg-linked" });
  const header = h(
    "div",
    { class: "sg-header" },
    h("span", { class: "pr-dot", style: { background: trackColor(project, track.id) } }),
    h("strong", { class: "sg-track" }, track.name),
    clipBtn,
    linkedBadge,
    h("span", { class: "pr-range" }, t("editors.sg.range", { n: bars, bars, steps: bars * STEPS_PER_BAR })),
    h("span", { class: "spacer" }),
    audition.el,
    listen.el,
    h("span", { class: "sg-hint" }, t("editors.sg.hint")),
  );
  const gridHost = h("div", { class: "sg-grid" });
  host.append(header, gridHost);
  d.add(() => {
    header.remove();
    gridHost.remove();
  });

  const refreshHeader = () => {
    clipBtn.textContent = `${clipLabel(clip)} ▾`;
    const links = project.linkedClips(clip.id).length;
    linkedBadge.textContent = links ? t("editors.sg.linked", { n: links + 1 }) : "";
  };
  refreshHeader();
  d.add(
    effect(() => {
      project.cells.revision.value;
      untracked(refreshHeader);
    }),
  );
  clipBtn.onclick = () =>
    openPopup(clipBtn, [
      siblings().map((c) => ({
        label: clipLabel(c),
        active: c.id === clip.id,
        onPick: () => nsel.openClip(c.id),
      })),
    ]);

  // ---- the grid over the clip's notes ----
  /** Keep the playing step in view: scroll the grid sideways when the step leaves the visible columns. */
  const followStep = (step: number) => {
    const cellEl = gridHost.querySelector<HTMLElement>(`.ar-sg-cell[data-step="${step}"]`);
    if (!cellEl) return;
    let box: HTMLElement | null = cellEl.parentElement;
    while (box && box !== gridHost.parentElement && box.scrollWidth <= box.clientWidth + 1) box = box.parentElement;
    if (!box || box.scrollWidth <= box.clientWidth + 1) return;
    const view = box.getBoundingClientRect();
    const c = cellEl.getBoundingClientRect();
    if (c.right > view.right - 8 || c.left < view.left + 8) box.scrollLeft += c.left - view.left - view.width * 0.25;
  };
  const beatInClip = cell(0);
  let raf = 0;
  let lastStep = -1;
  const tick = () => {
    const b = audibleBeat(app) - clip.time + clip.sourceOffset;
    const step = Math.floor(b * 4);
    if (step !== lastStep) {
      lastStep = step;
      beatInClip.value = b;
      if (app.ui.follow.value && app.ws.transport.state.value === "playing") followStep(step);
    }
    raf = requestAnimationFrame(tick);
  };
  raf = requestAnimationFrame(tick);
  d.add(() => cancelAnimationFrame(raf));

  // audition cursor: the column of the step a clip or range audition is on (data-audition); the arrangement playhead does not move for it
  let auditionStep = -1;
  d.add(
    watchAudition(app, midiAuditionBeat(app, clip, track.id), (beat) => {
      const step = beat === null ? -1 : Math.floor(beat * 4);
      if (step === auditionStep) return;
      auditionStep = step;
      gridHost.querySelectorAll<HTMLElement>(".ar-sg-cell[data-audition]").forEach((el) => el.removeAttribute("data-audition"));
      if (step >= 0) gridHost.querySelectorAll<HTMLElement>(`.ar-sg-cell[data-step="${step}"]`).forEach((el) => (el.dataset.audition = "true"));
    }),
  );

  const model = stepGridModel(clip.midi, {
    lanes: Object.fromEntries(lanes.map((l) => [l.name, l.key])),
    stepsPerBar: STEPS_PER_BAR,
    bars,
    // the lane M / S buttons drive per-pitch mute / solo of this track in playback (workspace.cells.pitchFilters is the one store)
    filters: { workspace: app.ws, trackId: track.id },
    edit: (recipe) => {
      // one Undo step per grid edit (a whole velocity drag counts as one: the library batches it); a linked clip shares clip.midi
      project.edit(t("editors.sg.edit"), () => clip.midi.edit(recipe), { author: app.author });
    },
    position: () => (app.ws.transport.state.value === "playing" ? beatInClip.value : null),
  });
  const view = mountGrid(gridHost, {
    sequencer: model,
    laneLabel: (name: string) => `${name} ${laneKey.get(name) ?? ""}`.trim(),
    formatStep: (label: string, step: number) => t("editors.sg.step", { label, n: step + 1 }),
    labels: stepGridLabels(t("editors.sg.title")),
  });
  d.add(() => view.dispose());

  // click a lane name: hear that sound once through the track (the same path as a piano-roll key)
  const onLaneClick = (e: MouseEvent) => {
    const name = (e.target as HTMLElement).closest<HTMLElement>(".ar-sg-name");
    const key = laneKey.get(name?.closest<HTMLElement>("[data-lane]")?.dataset.lane ?? "");
    if (key !== undefined) auditionNote(app, track.id, key, 0.9, 0.4);
  };
  gridHost.addEventListener("click", onLaneClick);
  d.add(() => gridHost.removeEventListener("click", onLaneClick));
  gridHost.querySelectorAll<HTMLElement>(".ar-sg-name").forEach((el) => (el.title = t("editors.sg.laneTip")));
  gridHost.querySelectorAll<HTMLElement>(".ar-sg-mute").forEach((el) => (el.title = t("editors.sg.mute.tip")));
  gridHost.querySelectorAll<HTMLElement>(".ar-sg-solo").forEach((el) => (el.title = t("editors.sg.solo.tip")));
  // mirror the filter state onto the lanes (muted lane dimmed; while any lane is soloed the others dim): CSS reads these attributes
  d.add(
    effect(() => {
      const row = app.ws.cells.pitchFilters.value[track.id];
      untracked(() => {
        const anySolo = !!row?.solo.length;
        gridHost.dataset.anySolo = String(anySolo);
        gridHost.querySelectorAll<HTMLElement>("[data-lane]").forEach((el) => {
          const key = laneKey.get(el.dataset.lane ?? "");
          el.dataset.muted = String(key !== undefined && !!row?.muted.includes(key));
          el.dataset.solo = String(key !== undefined && !!row?.solo.includes(key));
        });
      });
    }),
  );

  // audition a step when it turns on: the grid reports edits only through the model, so watch the notes
  let known = new Set(clip.midi.notes.value.map((n) => n.id));
  d.add(
    effect(() => {
      const notes = clip.midi.notes.value;
      untracked(() => {
        for (const n of notes) if (!known.has(n.id)) auditionNote(app, track.id, n.pitch, n.velocity, 0.4);
        known = new Set(notes.map((n) => n.id));
      });
    }),
  );
  return () => d.run();
}
