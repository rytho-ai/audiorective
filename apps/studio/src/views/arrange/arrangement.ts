import { cell, effect, untracked } from "@audiorective/core";
import { attachTimelineZoom } from "@audiorective/widgets/arrangement";
import { selectionFor } from "@audiorective/daw/selection";
import type { TrackKind } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { arrangementBeats, ORIGIN_W } from "../../layout";
import { FALLBACK_TRACK_COLOR, PALETTE, setTrackColor, trackColorsExt } from "../../colors";
import { orderedLaneTracks, type ArrangeShared, type ArrangeView } from "./arrange-ctx";
import { renderRuler } from "./ruler";
import { renderSections } from "./sections";
import { renderTrackHeader } from "./track-headers";
import { renderClips } from "./clips";
import { renderPlayhead } from "./playhead";
import { AUTO_H, openLanePicker, registerAutomationCommands, renderAutomationLane, visibleLanes } from "./automation";
import { trackOrderExt } from "./track-order";
import { defaultRowH, trackHeight, trackHeightsExt } from "./track-height";
import { mountOverview } from "./overview";
import { captureArrange, playArrangeMotion } from "./arrange-motion";
import "./arrange.css";
import "../comments/comments.css";
import { mountCommentPanel } from "../comments/panel";
import { mountThreadPopover } from "../comments/popover";
import { commentUi } from "../comments/state";
import { mountCommentTools, registerCommentMode } from "../comments/tools";
import { renderCommentBand, renderCommentLane, renderCommentRuler } from "../comments/layer";
import { t } from "../../i18n";

/**
 * Arrangement container. One tracked effect rebuilds the structure when tracks, clips, tempo, markers,
 * track order/colours or zoom change (project.tracks is an immutable snapshot, so any edit re-runs it).
 * Scrolling is native: headers and the ruler are `position: sticky` inside one scroller.
 * Gestures preview with CSS only and write once on release (one project.edit = one Undo step).
 */
export function mountArrangement(root: HTMLElement, app: App): () => void {
  const d = disposer();
  const scroll = h("div", { class: "arr-scroll", "data-role": "arrange-scroll" });
  const body = h("div", { class: "arr-body" }, scroll);
  const main = h("div", { class: "arr-main" }, body);
  const comments = mountCommentPanel(app); // the collapsible comment list beside the timeline
  const host = h("div", { class: "arr" }, h("div", { class: "arr-cols" }, main, comments.el));
  root.append(host);

  d.add(mountOverview(main, scroll, app)); // 全曲總覽 above the lanes
  d.add(comments.dispose);
  d.add(mountThreadPopover(app));
  d.add(registerCommentMode(app));
  d.add(effect(() => host.classList.toggle("cm-mode", commentUi.mode.value)));
  d.add(() => {
    commentUi.popover.value = null;
    commentUi.inPanel.value = null;
  });

  const shared: ArrangeShared = { extraLanes: new Map(), rebuild: () => {} };
  // visible timeline width in beats (rounded up to 16 so a window resize only rebuilds when it matters)
  const viewportBeats = cell(0);
  const measure = () => {
    const w = scroll.clientWidth - ORIGIN_W;
    if (w > 0) viewportBeats.value = Math.ceil(w / app.ui.pxPerBeat.value / 16) * 16;
  };
  let teardown: (() => void) | null = null;
  const run = () => {
    const project = app.project;
    const tracks = orderedLaneTracks(project);
    const pxPerBeat = app.ui.pxPerBeat.value;
    app.ui.automationOpen.value; // tracked: lanes open / close
    project.extension(trackColorsExt).value; // tracked: recolour
    project.markers; // tracked: redraw sections
    project.tempoMap; // tracked: tempo edits move audio clips
    project.signature;
    project.extension(trackHeightsExt).value; // tracked: row heights
    defaultRowH(); // tracked: 設定 > 編輯 > 預設音軌高度
    viewportBeats.value; // tracked: window resize
    const totalBeats = arrangementBeats(project, app.ws.duration, viewportBeats.value);
    untracked(() => {
      const keepLeft = scroll.scrollLeft;
      const keepTop = scroll.scrollTop;
      const before = captureArrange(scroll, project, pxPerBeat);
      teardown?.();
      teardown = build({
        app,
        tracks,
        pxPerBeat,
        totalBeats,
        totalPx: totalBeats * pxPerBeat,
        scroll,
        shared,
        clipEls: new Map(),
        laneEls: new Map(),
        extend: () => {},
        extenders: [],
      });
      scroll.scrollLeft = keepLeft;
      scroll.scrollTop = keepTop;
      playArrangeMotion(before, scroll, project, pxPerBeat);
    });
  };
  let stop = effect(run);
  // UI-only rebuild (lane picker): dispose and recreate the effect, which runs once immediately
  shared.rebuild = () => {
    stop();
    stop = effect(run);
  };
  d.add(() => stop());
  d.add(() => teardown?.());
  // the viewport width follows the window (and the side panel); zoom changes the beats it spans
  const ro = new ResizeObserver(measure);
  ro.observe(scroll);
  d.add(() => ro.disconnect());
  d.add(effect(() => (app.ui.pxPerBeat.value, untracked(measure))));

  // Ctrl/Cmd + wheel zooms around the pointer (widgets helper; the axis is linear in beats here, so the "scale" is px per beat)
  const zoom = attachTimelineZoom({
    viewport: scroll,
    ruler: () => scroll.querySelector<HTMLElement>(".arr-ruler"),
    getScale: () => app.ui.pxPerBeat.value,
    onScale: (next) => {
      app.ui.pxPerBeat.value = next;
    },
    minScale: 1.5,
    maxScale: 80,
  });
  d.add(() => zoom.dispose());

  // follow pill lives in the corner of the ruler row (see build)
  app.commands.register(
    "view.zoomAll",
    () => t("arrange.cmd.zoomAll"),
    () => {
      const beats = arrangementBeats(app.project, app.ws.duration);
      app.ui.pxPerBeat.value = Math.max(1.5, (scroll.clientWidth - ORIGIN_W - 6) / beats);
      scroll.scrollLeft = 0;
    },
  );
  // edit.delete / duplicate / split are registered once by shell.ts (they must work from any view)
  registerAutomationCommands(app, shared);

  // Adding / removing / undoing a track makes the live graph stale: rebuild it once.
  let syncing = false;
  d.add(
    effect(() => {
      if (!app.ws.cells.needsSync.value || syncing) return;
      syncing = true;
      untracked(() => {
        void app.ws.sync().finally(() => {
          syncing = false;
        });
      });
    }),
  );

  d.add(() => host.remove());
  return () => d.run();
}

function build(view: ArrangeView): () => void {
  const { app, tracks, totalPx, scroll } = view;
  const project = app.project;
  const sel = selectionFor(project);
  const d = disposer();
  const inner = h("div", { class: "arr-inner" });
  inner.style.setProperty("--lane-w", `${totalPx}px`);
  scroll.replaceChildren(inner);
  let curBeats = view.totalBeats;
  view.extend = (beat) => {
    const want = Math.ceil((beat + 64) / 4) * 4;
    if (want <= curBeats) return;
    curBeats = want;
    inner.style.setProperty("--lane-w", `${want * view.pxPerBeat}px`);
    for (const fn of view.extenders) fn(want);
  };

  // ---- corner: label (+ follow pill in the ruler row)
  const follow = h(
    "button",
    { class: "pill sm follow-pill", "data-role": "follow", title: t("arrange.followTip"), "aria-pressed": "false" },
    t("arrange.follow"),
  );
  follow.addEventListener("click", () => (app.ui.follow.value = !app.ui.follow.value));
  d.add(effect(() => follow.setAttribute("aria-pressed", String(app.ui.follow.value))));
  const gutter = () => h("div", { class: "arr-gut" });
  const corner = (label: string, extra?: HTMLElement) => h("div", { class: "arr-corner" }, h("span", {}, label), extra);
  const commentTools = mountCommentTools(app);
  d.add(commentTools.dispose);
  const rulerHost = h("div", { class: "arr-ruler-row" }, corner(t("arrange.corner.bars"), follow), gutter());
  const sectionHost = h("div", { class: "arr-section-row" }, corner(t("arrange.corner.sections"), commentTools.el), gutter());
  rulerHost.style.display = sectionHost.style.display = "flex";
  inner.append(rulerHost, sectionHost);
  d.add(renderRuler(rulerHost, view));
  d.add(renderSections(sectionHost, view));
  d.add(renderCommentRuler(view)); // pins of the song-wide comments on the ruler

  // bar grid in the lane background (4/4 assumed for the grid lines)
  const barPx = project.meterMap.barBeatsAt(0) * view.pxPerBeat;
  const beatPx = view.pxPerBeat;
  const gridBg = `linear-gradient(to right, var(--grid-bar) 1px, transparent 1px) 0 0 / ${barPx}px 100%, linear-gradient(to right, var(--grid) 1px, transparent 1px) 0 0 / ${beatPx}px 100%`;

  const lanes: HTMLElement[] = [];
  const heads: HTMLElement[] = [];
  tracks.forEach((track, i) => {
    const head = h("div", { class: "arr-head" });
    const lane = h("div", { class: "arr-lane", "data-track-id": track.id, style: { width: "var(--lane-w)", background: gridBg } });
    view.laneEls.set(track.id, lane);
    const row = h("div", { class: "arr-row", "data-track-row": track.id }, head, gutter(), lane);
    row.style.setProperty("--row-h", `${trackHeight(project, track.id)}px`);
    inner.append(row);
    lanes.push(lane);
    heads.push(head);
    d.add(renderTrackHeader(head, track, i, view));
    d.add(renderClips(lane, track, view));
    d.add(renderCommentLane(lane, head, track, view)); // badges, header count, comment-mode catcher
    lane.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || e.target !== lane) return;
      app.ui.selectedTrackId.value = track.id;
      startBand(e, lane);
    });

    // ---- automation lanes under the track
    if (app.ui.automationOpen.value[track.id]) {
      for (const spec of visibleLanes(view, track)) {
        const ahead = h(
          "div",
          { class: "arr-head auto-head", "data-lane": spec.key },
          h("span", { class: "dot" }),
          h("span", { class: "lbl", title: spec.label }, spec.label),
        );
        (ahead.firstChild as HTMLElement).style.background = colorOf(view, track.id);
        const alane = h("div", {
          class: "arr-lane auto-lane",
          "data-auto-lane": spec.key,
          "data-track-id": track.id,
          style: { width: "var(--lane-w)", background: gridBg },
        });
        inner.append(h("div", { class: "arr-row auto-row", style: { height: `${AUTO_H}px` } }, ahead, gutter(), alane));
        d.add(renderAutomationLane(alane, track, spec, view));
      }
      const pick = h(
        "button",
        {
          class: "pill sm",
          "data-role": "auto-picker",
          onclick: (e: MouseEvent) => {
            const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
            openLanePicker(view, track, r.left, r.bottom + 4);
          },
        },
        t("arrange.autoPicker"),
      );
      inner.append(
        h(
          "div",
          { class: "arr-row auto-pick-row" },
          h("div", { class: "arr-head auto-head" }, pick),
          gutter(),
          h("div", { class: "arr-lane auto-lane-empty", style: { width: "var(--lane-w)" } }),
        ),
      );
    }
  });

  // ---- add track row
  const addHost = h("div", { class: "arr-head add-head" });
  for (const [label, kind] of [
    [t("arrange.addAudio"), "audio"],
    [t("arrange.addMidi"), "midi"],
  ] as const) {
    addHost.append(
      h(
        "button",
        {
          class: "pill sm",
          "data-role": `add-${kind}`,
          title: t(kind === "audio" ? "arrange.addAudioTip" : "arrange.addMidiTip"),
          onclick: () => addTrack(app, kind),
        },
        label,
      ),
    );
  }
  inner.append(
    h(
      "div",
      { class: "arr-row add-row" },
      addHost,
      gutter(),
      h("div", { class: "arr-lane add-lane", style: { width: "var(--lane-w)", background: gridBg } }),
    ),
  );

  // ---- filler: grid and header column continue to the bottom of the area
  inner.append(
    h(
      "div",
      { class: "arr-fill" },
      h("div", { class: "arr-head fill-head" }),
      gutter(),
      h("div", { class: "arr-lane fill-lane", style: { width: "var(--lane-w)", background: gridBg } }),
    ),
  );

  // ---- loop tint over the lanes
  const tint = h("div", { class: "arr-loop-tint" });
  const tintHost = h("div", { class: "arr-playhead-wrap", style: { top: "44px" } }, tint);
  inner.append(tintHost);
  d.add(
    effect(() => {
      const region = app.ws.loop.cells.region.value;
      const on = app.ws.loop.cells.enabled.value;
      tint.style.display = region && on ? "block" : "none";
      if (region) {
        tint.style.left = `${region.startBeat * view.pxPerBeat}px`;
        tint.style.width = `${(region.endBeat - region.startBeat) * view.pxPerBeat}px`;
      }
    }),
  );
  d.add(() => tintHost.remove());

  // selected-track highlight without a rebuild
  d.add(
    effect(() => {
      const id = app.ui.selectedTrackId.value;
      heads.forEach((hd, i) => hd.classList.toggle("selected", tracks[i]!.id === id));
      lanes.forEach((ln, i) => ln.classList.toggle("selected", tracks[i]!.id === id));
    }),
  );

  // ---- rubber-band selection (drag on empty lane space); a plain click clears the clip selection
  function startBand(e: PointerEvent, lane: HTMLElement) {
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const base = additive ? [...sel.state.value.clipIds] : [];
    if (!additive) sel.selectClips([]);
    sel.selectTrack(lane.dataset.trackId!);
    const startX = e.clientX;
    const startY = e.clientY;
    const band = h("div", { class: "arr-band" });
    let shown = false;
    lane.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      if (!shown) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) < 3) return;
        shown = true;
        inner.append(band);
      }
      const x1 = Math.min(startX, ev.clientX);
      const x2 = Math.max(startX, ev.clientX);
      const y1 = Math.min(startY, ev.clientY);
      const y2 = Math.max(startY, ev.clientY);
      const r = inner.getBoundingClientRect();
      band.style.left = `${x1 - r.left}px`;
      band.style.top = `${y1 - r.top}px`;
      band.style.width = `${x2 - x1}px`;
      band.style.height = `${y2 - y1}px`;
      const hit = new Set(base);
      for (const [id, el] of view.clipEls) {
        const b = el.getBoundingClientRect();
        if (b.right >= x1 && b.left <= x2 && b.bottom >= y1 && b.top <= y2) hit.add(id);
      }
      sel.selectClips([...hit]);
    };
    const up = () => {
      lane.removeEventListener("pointermove", move);
      lane.removeEventListener("pointerup", up);
      lane.removeEventListener("pointercancel", up);
      band.remove();
    };
    lane.addEventListener("pointermove", move);
    lane.addEventListener("pointerup", up);
    lane.addEventListener("pointercancel", up);
  }

  d.add(renderCommentBand(inner, view)); // highlight of the chosen comment
  d.add(renderPlayhead(inner, view));
  return () => {
    d.run();
    inner.remove();
  };
}

function colorOf(view: ArrangeView, trackId: string): string {
  return view.app.project.extension(trackColorsExt).value[trackId] ?? FALLBACK_TRACK_COLOR;
}

/** New track in one Undo step: name, kind and the next free palette colour; then rebuild the live graph. */
function addTrack(app: App, kind: Extract<TrackKind, "audio" | "midi">): void {
  const project = app.project;
  const used = project.extension(trackColorsExt).value;
  const palette = Object.values(PALETTE).filter((c) => c !== PALETTE.grey);
  const colour = palette.find((c) => !Object.values(used).includes(c)) ?? palette[project.tracks.length % palette.length]!;
  const count = project.tracks.filter((t) => t.kind === kind).length + 1;
  let id = "";
  const trackName = t(kind === "audio" ? "arrange.newAudioName" : "arrange.newMidiName", { n: count });
  project.edit(
    t(kind === "audio" ? "arrange.addAudioTip" : "arrange.addMidiTip"),
    () => {
      const created = project.addTrack(trackName, kind);
      id = created.id;
      setTrackColor(project, created.id, colour);
      // keep the display order stable: the new track goes last
      project.extension(trackOrderExt).update((arr) => {
        if (arr.length) arr.push(created.id);
      });
    },
    { author: app.author },
  );
  app.ui.selectedTrackId.value = id;
  selectionFor(project).selectTrack(id);
  // scroll the new row into view
  requestAnimationFrame(() => {
    const s = document.querySelector<HTMLElement>('[data-role="arrange-scroll"]');
    if (s) s.scrollTop = s.scrollHeight;
  });
}
