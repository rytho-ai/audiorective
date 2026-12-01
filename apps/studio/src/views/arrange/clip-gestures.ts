import { selectionFor } from "@audiorective/daw/selection";
import type { ProjectClip, ProjectTrack } from "@audiorective/daw/project";
import { h } from "../../dom";
import { clipSpanBeats, snapBeat } from "../../layout";
import type { ArrangeView } from "./arrange-ctx";
import { beatToClipTime, carve, duplicate, findClip, rename, remove, splitAt, targetIds, unlink } from "./edit";
import { showDialog, showMenu } from "./menu";
import { openGainDialog } from "./clip-audio";
import { bounceMidiTrack } from "./bounce";
import { createWsola } from "./wsola";
import { stretchEngine } from "../wave/stretch-engine";
import { startEdgeScroll } from "./edge-scroll";
import { t } from "../../i18n";

const DRAG_THRESHOLD = 3;

/** Alt held anywhere in the page (key events, so it also works where a pointer event omits the modifier). */
let altHeld = false;
if (typeof window !== "undefined") {
  const sync = (e: KeyboardEvent) => {
    altHeld = e.altKey || (e.type === "keydown" && e.key === "Alt");
    document.body.classList.toggle("alt-down", altHeld);
  };
  window.addEventListener("keydown", sync, true);
  window.addEventListener(
    "keyup",
    (e) => {
      altHeld = e.key === "Alt" ? false : e.altKey;
      document.body.classList.toggle("alt-down", altHeld);
    },
    true,
  );
  window.addEventListener("blur", () => {
    altHeld = false;
    document.body.classList.remove("alt-down");
  });
}
const MIN_BEATS = 0.125;

/**
 * Select / move / trim / copy / context-menu behaviour of one clip element.
 *
 * The widgets' `attachClipGesture` / `attachClipTrim` work on a linear pixels-per-SECOND scale; this
 * arrangement is linear in BEATS (one tempo change in the song) and needs multi-clip moves, cross-track
 * moves and Alt-copy, so the gestures are written here against Project methods. Every gesture previews with CSS
 * only and writes once on release, as one project.edit step.
 */
export function attachClipEditing(el: HTMLElement, clip: ProjectClip, track: ProjectTrack, view: ArrangeView): () => void {
  const { app, pxPerBeat } = view;
  const project = app.project;
  const sel = selectionFor(project);
  // size the handles from the clip's own width (offsetWidth is 0 before the element is attached): a tiny clip keeps a draggable middle
  const clipW = parseFloat(el.style.width) || el.offsetWidth || 0;
  const handleW = clipW > 0 ? Math.max(2, Math.min(7, Math.floor(clipW / 4))) : 6;
  const hl = h("div", { class: "handle l", "data-handle": "left", style: { width: `${handleW}px` } });
  const hr = h("div", { class: "handle r", "data-handle": "right", style: { width: `${handleW}px` } });
  if (clip.kind === "audio") hr.title = t("arrange.clip.trimTip");
  el.append(hl, hr);

  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const mode: "move" | "left" | "right" = e.target === hl ? "left" : e.target === hr ? "right" : "move";
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    const wasSelected = sel.state.value.clipIds.includes(clip.id);
    if (additive) {
      sel.toggleClip(clip.id);
      app.ui.selectedTrackId.value = track.id;
      if (mode === "move") return; // a toggle, not a drag start
    } else if (!wasSelected || mode !== "move") sel.selectClips([clip.id]);
    app.ui.selectedTrackId.value = track.id;

    if (mode === "move") startMove(e, wasSelected && !additive);
    else if (mode === "right" && (e.altKey || altHeld) && clip.kind === "audio") startStretch(e);
    else startTrim(e, mode);
  };

  // ------------------------------------------------------------------ move / copy
  function startMove(e: PointerEvent, collapseOnClick: boolean) {
    const ids = sel.state.value.clipIds.includes(clip.id) ? [...sel.state.value.clipIds] : [clip.id];
    const items = ids
      .map((id) => {
        const f = findClip(project, id);
        const node = view.clipEls.get(id);
        if (!f || !node) return null;
        const span = clipSpanBeats(project, f.clip);
        return { id, clip: f.clip, trackId: f.trackId, span, node };
      })
      .filter((x): x is NonNullable<typeof x> => !!x);
    const primary = items.find((i) => i.id === clip.id)!;
    const laneRects = new Map<string, DOMRect>();
    for (const [id, lane] of view.laneEls) laneRects.set(id, lane.getBoundingClientRect());
    const order = view.tracks.map((t) => t.id);
    const startX = e.clientX;
    const startY = e.clientY;
    let dragging = false;
    let copy = e.altKey;
    let deltaBeat = 0;
    let rowDelta = 0;
    const ghosts: HTMLElement[] = [];
    let lastEv: PointerEvent = e;
    const edge = startEdgeScroll(view, () => recompute());

    const laneIndexAt = (clientY: number): number => {
      let best = order.indexOf(primary.trackId);
      for (let i = 0; i < order.length; i++) {
        const r = laneRects.get(order[i]!);
        if (r && clientY >= r.top && clientY < r.bottom) best = i;
      }
      return best;
    };
    /** Track a clip lands on for the current row delta (stays put when the kinds differ). */
    const targetTrack = (i: (typeof items)[number]): string => {
      const idx = order.indexOf(i.trackId) + rowDelta;
      const t = view.tracks[idx];
      return t && t.kind === i.clip.kind ? t.id : i.trackId;
    };

    const apply = () => {
      for (const i of items) {
        const target = targetTrack(i);
        const dy = (laneRects.get(target)?.top ?? 0) - (laneRects.get(i.trackId)?.top ?? 0);
        i.node.style.transform = `translate(${deltaBeat * pxPerBeat}px, ${dy}px)`;
      }
    };
    const begin = () => {
      dragging = true;
      for (const i of items) {
        i.node.classList.add("dragging");
        if (copy) {
          const g = h("div", { class: "arr-ghost", style: { left: i.node.style.left, width: i.node.style.width } });
          i.node.parentElement?.append(g);
          ghosts.push(g);
        }
      }
    };
    /** keepPlace: a committed move leaves the clips at their dropped spot until the rebuild, so the continuity snapshot sees where they landed and nothing jumps back. */
    const cleanup = (keepPlace = false) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
      edge.stop();
      for (const g of ghosts) g.remove();
      for (const i of items) {
        i.node.classList.remove("dragging");
        if (!keepPlace) i.node.style.transform = "";
      }
    };
    const recompute = () => {
      const ev = lastEv;
      const dx = ev.clientX - startX + edge.scrolled();
      if (!dragging) {
        if (Math.hypot(dx, ev.clientY - startY) < DRAG_THRESHOLD) return;
        begin();
      }
      const snap = ev.altKey && !copy ? 0 : app.ui.snap.value;
      const minStart = Math.min(...items.map((i) => i.span.start));
      const raw = primary.span.start + dx / pxPerBeat;
      deltaBeat = Math.max(-minStart, snapBeat(raw, snap) - primary.span.start);
      rowDelta = laneIndexAt(ev.clientY) - order.indexOf(primary.trackId);
      // the timeline always runs 16 bars past the furthest clip being moved
      view.extend(Math.max(...items.map((i) => i.span.end)) + deltaBeat);
      apply();
    };
    const move = (ev: PointerEvent) => {
      lastEv = ev;
      edge.update(ev.clientX);
      recompute();
    };
    const up = () => {
      const moved = dragging && (Math.abs(deltaBeat) > 1e-9 || rowDelta !== 0 || copy);
      const plan = items.map((i) => ({ i, target: targetTrack(i), time: beatToClipTime(project, i.clip, i.span.start + deltaBeat) }));
      cleanup(moved && !copy);
      if (!dragging) {
        if (collapseOnClick) sel.selectClips([clip.id]);
        return;
      }
      if (!moved) return;
      const author = { author: app.author };
      // same rule as Ctrl+D: what the moved clips cover on their tracks is overwritten (the moved clips themselves stay)
      const carveTargets = () => {
        for (const p of plan) carve(project, p.target, p.i.span.start + deltaBeat, p.i.span.end + deltaBeat, ids);
      };
      if (copy) {
        const made: string[] = [];
        project.edit(
          t("arrange.clip.copyDrag"),
          () => {
            carveTargets();
            for (const p of plan) made.push(project.duplicateClip(p.i.id, p.time, { trackId: p.target, linked: p.i.clip.kind === "midi" }).id);
          },
          author,
        );
        sel.selectClips(made);
      } else {
        project.edit(
          plan.length > 1 ? t("arrange.clip.moveMany", { n: plan.length }) : t("arrange.clip.move"),
          () => {
            carveTargets();
            for (const p of plan) project.moveClip(p.i.id, p.target, p.time);
          },
          author,
        );
        // the rebuild replaced these nodes; if the edit was refused they are still here and go back home
        for (const i of items) i.node.style.transform = "";
      }
    };
    const cancel = () => cleanup();
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        cleanup();
        dragging = false;
      }
      if (ev.key === "Alt" && dragging && !copy) {
        copy = true;
        for (const i of items) {
          const g = h("div", { class: "arr-ghost", style: { left: i.node.style.left, width: i.node.style.width } });
          i.node.parentElement?.append(g);
          ghosts.push(g);
        }
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  }

  // ------------------------------------------------------------------ trim
  function startTrim(e: PointerEvent, side: "left" | "right") {
    const span = clipSpanBeats(project, clip);
    const startX = e.clientX;
    let dragging = false;
    let edge = side === "left" ? span.start : span.end;
    const origLeft = parseFloat(el.style.left);
    const origW = parseFloat(el.style.width);
    // limits in beats: audio edges must stay inside the recording
    let lo = 0;
    let hi = Infinity;
    if (clip.kind === "audio") {
      const recStart = clip.time - clip.sourceOffset;
      lo = project.tempoMap.secondsToBeat(recStart);
      hi = project.tempoMap.secondsToBeat(recStart + clip.sourceLength);
    }
    const min = Math.max(MIN_BEATS, app.ui.snap.value || MIN_BEATS);
    let lastEv: PointerEvent = e;
    const edgeScroll = startEdgeScroll(view, () => move(lastEv, true));
    const compute = (ev: PointerEvent) => {
      const raw = (side === "left" ? span.start : span.end) + (ev.clientX - startX + edgeScroll.scrolled()) / pxPerBeat;
      const snapped = snapBeat(raw, ev.altKey ? 0 : app.ui.snap.value);
      edge = side === "left" ? Math.min(Math.max(lo, snapped), span.end - min) : Math.max(Math.min(hi, snapped), span.start + min);
      view.extend(edge);
    };
    const thumb = el.querySelector<HTMLElement>(".thumb");
    const paint = () => {
      const s = side === "left" ? edge : span.start;
      const en = side === "left" ? span.end : edge;
      el.style.left = `${s * pxPerBeat}px`;
      el.style.width = `${Math.max(3, (en - s) * pxPerBeat - 1)}px`;
      // a trim reveals or hides content, it never scales it: keep the thumbnail where it was in time
      if (thumb) {
        thumb.style.right = "auto";
        thumb.style.width = `${origW}px`;
        thumb.style.left = `${origLeft - s * pxPerBeat}px`;
      }
    };
    const unpin = () => {
      if (thumb) thumb.style.left = thumb.style.right = thumb.style.width = "";
    };
    const cleanup = () => {
      edgeScroll.stop();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
    };
    const move = (ev: PointerEvent, fromScroll = false) => {
      lastEv = ev;
      if (!fromScroll) edgeScroll.update(ev.clientX);
      if (!dragging && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD) return;
      dragging = true;
      compute(ev);
      paint();
    };
    const restore = () => {
      el.style.left = `${origLeft}px`;
      el.style.width = `${origW}px`;
      unpin();
    };
    const up = () => {
      cleanup();
      const changed = dragging && Math.abs(edge - (side === "left" ? span.start : span.end)) > 1e-9;
      if (!changed) return restore();
      const pos = beatToClipTime(project, clip, edge);
      try {
        project.edit(t("arrange.clip.trim"), () => void project.resizeClip(clip.id, side === "left" ? { start: pos } : { end: pos }), {
          author: app.author,
        });
      } catch (err) {
        console.warn("trim refused", err);
        restore();
      }
    };
    const cancel = () => {
      cleanup();
      restore();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        cleanup();
        restore();
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  }

  // ------------------------------------------------------------------ stretch (Alt + right edge, audio only)
  /** Original (unstretched) window length in seconds: a later ratio always starts from it. */
  function sourceSeconds(c: Extract<ProjectClip, { kind: "audio" }>): number {
    if (!c.stretch) return c.duration;
    const src = c.stretch.source;
    const frames = src.media ? src.frameCount : (src.channels?.[0]?.length ?? 0);
    return frames / src.sampleRate;
  }
  function startStretch(e: PointerEvent) {
    if (clip.kind !== "audio") return;
    const audio = clip;
    const span = clipSpanBeats(project, audio);
    const startX = e.clientX;
    const origW = parseFloat(el.style.width);
    const baseSec = sourceSeconds(audio);
    const startDur = audio.duration;
    let dragging = false;
    let edge = span.end;
    let ratio = startDur / baseSec;
    const badge = h("div", { class: "stretch-badge" }, "↔ 1.00×");
    const thumb = el.querySelector<HTMLElement>(".thumb");
    const setBadge = () => {
      badge.textContent = `↔ ${ratio.toFixed(2)}×`;
    };
    const paint = () => {
      el.style.width = `${Math.max(3, (edge - span.start) * pxPerBeat - 1)}px`;
      if (thumb) thumb.style.width = ""; // the waveform scales with the clip: that is what a stretch does
    };
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", key, true);
    };
    const reset = () => {
      el.classList.remove("stretching");
      el.style.width = `${origW}px`;
      badge.remove();
    };
    const move = (ev: PointerEvent) => {
      if (!dragging && Math.abs(ev.clientX - startX) < DRAG_THRESHOLD) return;
      if (!dragging) {
        dragging = true;
        el.classList.add("stretching");
        el.append(badge);
      }
      const raw = span.end + (ev.clientX - startX) / pxPerBeat;
      const snapped = snapBeat(raw, app.ui.snap.value);
      edge = Math.max(span.start + MIN_BEATS, snapped);
      const newDur = project.tempoMap.beatToSeconds(edge) - project.tempoMap.beatToSeconds(span.start);
      ratio = Math.min(4, Math.max(0.25, newDur / baseSec));
      setBadge();
      paint();
    };
    const up = async () => {
      cleanup();
      if (!dragging || Math.abs(ratio - startDur / baseSec) < 0.005) return reset();
      // the loaded Rubber Band engine when there is one; otherwise the app-side WSOLA, which is approximate
      const engine = stretchEngine.active.value;
      const processor = engine ? undefined : createWsola();
      const ctrl = new AbortController();
      el.classList.add("rendering");
      const tag = engine ? "" : ` ${t("arrange.clip.stretchApprox")}`;
      badge.textContent = t("arrange.clip.stretchRendering", { ratio: ratio.toFixed(2), tag });
      if (processor)
        processor.onProgress = (f) =>
          (badge.textContent = t("arrange.clip.stretchRenderingPct", { ratio: ratio.toFixed(2), tag, pct: Math.round(f * 100) }));
      try {
        const prepared = await app.ws.prepareAudioClipStretch(audio.id, ratio, engine?.processor ?? processor, { signal: ctrl.signal });
        project.edit(t("arrange.clip.stretchEdit", { ratio: ratio.toFixed(2) }), () => void prepared.apply(), { author: app.author });
        await app.ws.flush();
      } catch (err) {
        console.warn("stretch failed", err);
        badge.textContent = t("arrange.clip.stretchFailed");
        setTimeout(reset, 1200);
      } finally {
        processor?.dispose();
      }
    };
    const cancel = () => {
      cleanup();
      reset();
    };
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        cleanup();
        reset();
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", key, true);
  }

  // ------------------------------------------------------------------ context menu
  const onContext = (e: MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!sel.state.value.clipIds.includes(clip.id)) sel.selectClips([clip.id]);
    app.ui.selectedTrackId.value = track.id;
    const ids = targetIds(app, clip.id);
    const rect = el.getBoundingClientRect();
    const span = clipSpanBeats(project, clip);
    const at = snapBeat(span.start + (e.clientX - rect.left) / pxPerBeat, app.ui.snap.value);
    const canSplit = at > span.start + 1e-6 && at < span.end - 1e-6;
    const isMidi = clip.kind === "midi";
    const linked = ids.some((id) => project.linkedClips(id).length > 0);
    showMenu(e.clientX, e.clientY, [
      {
        label: t("arrange.menu.split"),
        hint: "S",
        disabled: !canSplit,
        run: () => sel.selectClips(splitAt(app, ids, at)),
      },
      { label: t("arrange.menu.duplicate"), hint: "⌘D", run: () => void duplicate(app, ids, false) },
      {
        label: t(isMidi ? "arrange.menu.duplicateLinked" : "arrange.menu.duplicateLinkedMidiOnly"),
        disabled: !isMidi,
        run: () => void duplicate(app, ids, true),
      },
      { label: t("arrange.menu.unlink"), disabled: !linked, run: () => unlink(app, ids) },
      "sep",
      ...(isMidi
        ? [{ label: t("arrange.menu.bounce"), run: () => void bounceMidiTrack(app, track.id, clip.id) }]
        : [{ label: t("arrange.menu.gain"), run: () => void openGainDialog(app, ids) }]),
      "sep" as const,
      {
        label: t("arrange.menu.rename"),
        run: () =>
          void showDialog({ title: t("arrange.menu.renameTitle"), input: project.clipName(clip.id) ?? "", confirm: t("arrange.menu.ok") }).then(
            (name) => {
              if (typeof name === "string" && name.trim()) rename(app, clip.id, name.trim());
            },
          ),
      },
      {
        label: ids.length > 1 ? t("arrange.edit.deleteMany", { n: ids.length }) : t("arrange.menu.delete"),
        hint: "⌫",
        danger: true,
        run: () => remove(app, ids),
      },
    ]);
  };

  el.addEventListener("pointerdown", onDown);
  el.addEventListener("contextmenu", onContext);
  return () => {
    el.removeEventListener("pointerdown", onDown);
    el.removeEventListener("contextmenu", onContext);
  };
}
