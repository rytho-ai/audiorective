import type { TimeViewPlugin } from "@audiorective/widgets";
import { moveBoundary } from "./slices";

export interface SliceOverlay {
  /** The plugin to `attach` to a waveform view. */
  plugin: TimeViewPlugin;
  /** Replaces the boundaries (seconds, ends included) and redraws. */
  set(boundaries: readonly number[]): void;
  /** Lights slice `index` for `ms` milliseconds. */
  flash(index: number, ms: number): void;
}

/** A waveform overlay that tints each slice, numbers it, lights the one that sounds, and gives every inner edge a draggable grip. */
export function createSliceOverlay(onChange: (boundaries: readonly number[]) => void): SliceOverlay {
  let boundaries: readonly number[] = [];
  let redraw = () => {};
  let lit = new Map<number, number>();
  let setLit = (_: number, __: boolean) => {};
  const plugin: TimeViewPlugin = {
    attach(ctx) {
      const root = document.createElement("div");
      root.className = "chop-overlay";
      ctx.mountOverlay(root);
      const regions: HTMLElement[] = [];
      const grips: HTMLButtonElement[] = [];
      let drag: { pointerId: number; index: number } | undefined;
      const edit = (index: number, time: number) => {
        boundaries = moveBoundary(boundaries, index, time);
        onChange(boundaries);
        draw();
      };
      function draw() {
        const n = Math.max(0, boundaries.length - 1);
        while (regions.length < n) {
          const el = document.createElement("div");
          el.className = "chop-region";
          el.dataset.index = String(regions.length + 1);
          root.append(el);
          regions.push(el);
        }
        regions.splice(n).forEach((el) => el.remove());
        while (grips.length < Math.max(0, n - 1)) {
          const i = grips.length + 1;
          const b = document.createElement("button");
          b.type = "button";
          b.className = "chop-grip";
          b.setAttribute("role", "slider");
          b.setAttribute("aria-label", `Edge between slice ${i} and ${i + 1}`);
          root.append(b);
          grips.push(b);
        }
        grips.splice(Math.max(0, n - 1)).forEach((el) => el.remove());
        for (let i = 0; i < n; i++) {
          const left = ctx.timeToX(boundaries[i]);
          regions[i].style.left = `${left}px`;
          regions[i].style.width = `${ctx.timeToX(boundaries[i + 1]) - left}px`;
        }
        grips.forEach((g, k) => {
          const t = boundaries[k + 1];
          g.style.left = `${ctx.timeToX(t)}px`;
          g.setAttribute("aria-valuemin", String(boundaries[k]));
          g.setAttribute("aria-valuemax", String(boundaries[k + 2]));
          g.setAttribute("aria-valuenow", String(t));
          g.setAttribute("aria-valuetext", `${t.toFixed(2)} s`);
        });
      }
      redraw = draw;
      setLit = (i, on) => regions[i]?.classList.toggle("is-lit", on);
      ctx.listen(root, "pointerdown", (event) => {
        const e = event as PointerEvent;
        const index = grips.indexOf(e.target as HTMLButtonElement) + 1;
        if (e.button !== 0 || index < 1) return;
        e.preventDefault();
        e.stopPropagation();
        grips[index - 1].focus({ preventScroll: true });
        grips[index - 1].setPointerCapture(e.pointerId);
        drag = { pointerId: e.pointerId, index };
      });
      ctx.listen(root, "pointermove", (event) => {
        const e = event as PointerEvent;
        if (drag?.pointerId === e.pointerId) edit(drag.index, ctx.clientXToTime(e.clientX));
      });
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
        ctx.listen(root, type, (event) => {
          if (drag?.pointerId === (event as PointerEvent).pointerId) drag = undefined;
        });
      }
      ctx.listen(root, "keydown", (event) => {
        const e = event as KeyboardEvent;
        const index = grips.indexOf(e.target as HTMLButtonElement) + 1;
        const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
        if (index < 1 || !dir) return;
        e.preventDefault();
        edit(index, boundaries[index] + dir * (e.shiftKey ? 0.1 : 0.01));
      });
      ctx.onCleanup(ctx.onViewportChange(draw));
      ctx.onCleanup(ctx.onDataChange(draw));
      draw();
      return () => {
        redraw = () => {};
        setLit = () => {};
        root.remove();
      };
    },
  };
  return {
    plugin,
    set(next) {
      boundaries = next;
      redraw();
    },
    flash(index, ms) {
      window.clearTimeout(lit.get(index));
      setLit(index, true);
      lit.set(
        index,
        window.setTimeout(() => setLit(index, false), ms),
      );
    },
  };
}
