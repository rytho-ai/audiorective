import { effect } from "@audiorective/core";
import { h } from "../../dom";
import { PALETTE, setTrackColor, trackColor } from "../../colors";
import type { ProjectTrack } from "@audiorective/daw/project";
import { selectionFor } from "@audiorective/daw/selection";
import type { ArrangeView } from "./arrange-ctx";
import { closeMenu, showDialog, showMenu } from "./menu";
import { bounceMidiTrack } from "./bounce";
import { trackOrderExt } from "./track-order";
import { clampRowH, defaultRowH, setTrackHeight, trackHeight } from "./track-height";
import { t } from "../../i18n";

const DRAG_THRESHOLD = 4;

/** Fill one track's header cell: number, name (double-click renames), automation toggle, M/S, coloured edge. Returns dispose. */
export function renderTrackHeader(head: HTMLElement, track: ProjectTrack, index: number, view: ArrangeView): () => void {
  const { app } = view;
  const project = app.project;
  head.classList.add("arr-head");
  head.dataset.trackId = track.id;
  head.classList.toggle("muted", track.muted);
  head.classList.toggle("selected", app.ui.selectedTrackId.value === track.id);
  const mute = h(
    "button",
    {
      class: `tiny-btn${track.muted ? " on" : ""}`,
      "data-role": "mute",
      title: t("arrange.track.mute"),
      onclick: (e: Event) => {
        e.stopPropagation();
        project.edit(t(track.muted ? "arrange.track.unmute" : "arrange.track.mute"), () => project.setTrackMuted(track.id, !track.muted), {
          author: app.author,
        });
      },
    },
    "M",
  );
  const solo = h(
    "button",
    {
      class: `tiny-btn${track.solo ? " on" : ""}`,
      "data-role": "solo",
      title: t("arrange.track.solo"),
      onclick: (e: Event) => {
        e.stopPropagation();
        project.edit(t(track.solo ? "arrange.track.unsolo" : "arrange.track.solo"), () => project.setTrackSolo(track.id, !track.solo), {
          author: app.author,
        });
      },
    },
    "S",
  );
  const autoOpen = !!app.ui.automationOpen.value[track.id];
  const toggleAuto = () => {
    const cur = app.ui.automationOpen.value;
    app.ui.automationOpen.value = { ...cur, [track.id]: !cur[track.id] };
  };
  const auto = h(
    "button",
    {
      class: `tiny-btn auto-btn${autoOpen ? " on" : ""}`,
      "data-role": "automation-toggle",
      title: t(autoOpen ? "arrange.track.autoCollapse" : "arrange.track.autoExpand"),
      "aria-label": t("arrange.track.autoAria"),
      "aria-pressed": String(autoOpen),
      onclick: (e: Event) => {
        e.stopPropagation();
        toggleAuto();
      },
    },
    autoIcon(),
  );
  const pf = h("button", {
    class: "tiny-btn pf-btn on",
    "data-role": "pitch-filters",
    hidden: true,
    onclick: (e: Event) => {
      e.stopPropagation();
      app.ws.clearPitchFilters(track.id);
    },
  });
  const name = h("span", { class: "name", title: t("arrange.track.renameTip", { name: track.name }), "data-role": "track-name" }, track.name);
  head.append(
    h("span", { class: "edge", style: { background: trackColor(project, track.id) } }),
    h("span", { class: "num" }, String(index + 1)),
    name,
    pf,
    h("span", { class: "ms" }, auto, mute, solo),
  );
  // pitch filters (a drum lane's M / S, a piano key's menu) live in workspace.cells.pitchFilters; show them here and clear on click
  const stopPf = effect(() => {
    const row = app.ws.cells.pitchFilters.value[track.id];
    const n = row ? new Set([...row.muted, ...row.solo]).size : 0;
    pf.hidden = n === 0;
    pf.textContent = `♪${n}`;
    pf.title = t("arrange.track.pitchFilters", { n });
  });

  // ---- height handle on the bottom edge: drag to resize (previews on the row, one undo step on release), double-click resets
  const grip = h("div", { class: "row-resize", "data-role": "row-resize", title: t("arrange.track.resizeTip") });
  head.append(grip);
  const rowEl = () => head.closest<HTMLElement>(".arr-row");
  grip.addEventListener("click", (e) => e.stopPropagation());
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const row = rowEl();
    if (!row) return;
    const startY = e.clientY;
    const start = trackHeight(project, track.id);
    let next = start;
    grip.classList.add("active");
    grip.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      next = clampRowH(start + ev.clientY - startY);
      row.style.setProperty("--row-h", `${next}px`);
    };
    const end = (commit: boolean) => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", cancel);
      grip.classList.remove("active");
      if (commit && next !== start) project.edit(t("arrange.track.resize"), () => setTrackHeight(project, track.id, next), { author: app.author });
      else row.style.setProperty("--row-h", `${start}px`);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", cancel);
  });
  grip.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    if (trackHeight(project, track.id) === defaultRowH()) return;
    project.edit(t("arrange.track.resetHeight"), () => setTrackHeight(project, track.id, null), { author: app.author });
  });

  const select = () => {
    app.ui.selectedTrackId.value = track.id;
    selectionFor(project).selectTrack(track.id);
  };
  head.addEventListener("click", select);

  // ---- rename
  const startRename = () => {
    const input = h("input", { class: "name-input", type: "text", value: track.name, "data-role": "track-name-input" });
    let finished = false;
    const finish = (commit: boolean) => {
      if (finished) return;
      finished = true;
      const v = input.value.trim();
      if (commit && v && v !== track.name) project.edit(t("arrange.track.rename"), () => project.setTrackName(track.id, v), { author: app.author });
      else input.replaceWith(name);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      else if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
    input.addEventListener("dblclick", (e) => e.stopPropagation());
    name.replaceWith(input);
    input.focus();
    input.select();
  };
  name.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    startRename();
  });

  // ---- context menu
  head.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    select();
    const swatches = h(
      "div",
      { class: "swatches", "data-role": "swatches" },
      ...Object.values(PALETTE).map((c) =>
        h("button", {
          class: `swatch${trackColor(project, track.id).toLowerCase() === c.toLowerCase() ? " on" : ""}`,
          style: { background: c },
          title: c,
          "data-color": c,
          onclick: () => {
            closeMenu();
            project.edit(t("arrange.track.recolor"), () => setTrackColor(project, track.id, c), { author: app.author });
          },
        }),
      ),
    );
    showMenu(e.clientX, e.clientY, [
      { label: t("arrange.track.menuRename"), hint: t("arrange.track.menuRenameHint"), run: startRename },
      { node: h("div", { class: "hd" }, t("arrange.track.colorHeading")) },
      { node: swatches },
      "sep",
      { label: t(autoOpen ? "arrange.track.autoCollapse" : "arrange.track.autoExpand"), run: toggleAuto },
      ...(track.kind === "midi" ? [{ label: t("arrange.track.menuBounce"), run: () => void bounceMidiTrack(app, track.id) }] : []),
      "sep",
      { label: t("arrange.track.menuDelete"), danger: true, run: () => void confirmDelete() },
    ]);
  });

  async function confirmDelete() {
    const n = track.clips.length;
    const ok = await showDialog({
      title: t("arrange.track.deleteTitle", { name: track.name }),
      body: t("arrange.track.deleteBody", { n }),
      confirm: t("arrange.track.deleteOk"),
      danger: true,
    });
    if (ok !== true) return;
    project.edit(t("arrange.track.delete"), () => project.removeTrack(track.id), { author: app.author });
    if (app.ui.selectedTrackId.value === track.id) app.ui.selectedTrackId.value = null;
  }

  // ---- reorder by dragging the header
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button,input,.row-resize")) return;
    const startY = e.clientY;
    let dragging = false;
    let target = index;
    const rects = view.tracks.map((t) => view.laneEls.get(t.id)!.getBoundingClientRect());
    const scrollRect = view.scroll.getBoundingClientRect();
    const line = h("div", { class: "arr-drop-line", style: { left: `${scrollRect.left}px`, width: `${view.scroll.clientWidth}px` } });
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cleanup);
      line.remove();
      head.classList.remove("dragging");
    };
    const move = (ev: PointerEvent) => {
      if (!dragging) {
        if (Math.abs(ev.clientY - startY) < DRAG_THRESHOLD) return;
        dragging = true;
        head.classList.add("dragging");
        document.body.append(line);
      }
      let t = view.tracks.length;
      for (let i = 0; i < rects.length; i++) {
        if (ev.clientY < rects[i]!.top + rects[i]!.height / 2) {
          t = i;
          break;
        }
      }
      target = t;
      const y = t < rects.length ? rects[t]!.top : rects[rects.length - 1]!.bottom;
      line.style.top = `${y - 1}px`;
    };
    const up = () => {
      const was = dragging;
      cleanup();
      if (!was) return;
      if (target === index || target === index + 1) return;
      const ids = view.tracks.map((t) => t.id);
      ids.splice(index, 1);
      ids.splice(target > index ? target - 1 : target, 0, track.id);
      project.edit(t("arrange.track.move"), () => project.extension(trackOrderExt).update((arr) => void arr.splice(0, arr.length, ...ids)), {
        author: app.author,
      });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cleanup);
  };
  head.addEventListener("pointerdown", onDown);

  return () => {
    head.removeEventListener("pointerdown", onDown);
    stopPf();
    head.replaceChildren();
  };
}

function autoIcon(): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "12");
  svg.setAttribute("height", "12");
  svg.innerHTML =
    '<path d="M1.5 12 L6 5 L10 10 L14.5 3.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6" cy="5" r="1.6" fill="currentColor"/><circle cx="10" cy="10" r="1.6" fill="currentColor"/>';
  return svg;
}
