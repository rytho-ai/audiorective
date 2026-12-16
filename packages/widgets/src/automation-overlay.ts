import { untracked, type Readable } from "@audiorective/core";
import { effect } from "./detached-effect";
import { AutomationCurve, curveProgress, curveThrough, expandCurves, type AutomationPoint } from "@audiorective/core/automation";
import { automationAxis, type AutomationPointShape, type AutomationScale } from "./automation-axis";
import type { TimeViewPlugin } from "./types";

export interface AutomationOverlayOptions {
  /** Borrowed tracked snapshots; replacement cancels stale drags and updates retained handles/focus in place. */
  points: {
    /** Current automation points in the overlay's declared time coordinate system. */
    readonly value: readonly AutomationPoint[];
  };
  /** One owner edit after release or a key edit; Escape, pointercancel, capture loss and detach cancel previews. */
  onCommit(points: readonly AutomationPoint[]): void;
  /** Maps a view time (seconds on the waveform) to the curve's own time unit. */
  fromView(time: number): number;
  /** Maps a curve time (its own unit) to view seconds. */
  toView(time: number): number;
  /** Interior times where the view-to-source slope changes. Affects drawing only. */
  viewBreakpoints?: readonly number[];
  /** Inclusive upper editing bound in the target parameter's native units; above `minValue`. */
  maxValue: number;
  /** Inclusive lower editing bound in the target parameter's native units, for example -1 for pan or 20 for a frequency. Default 0. Must be above 0 with `scale: "log"`. */
  minValue?: number;
  /** Vertical axis: "linear" (default) spaces values evenly; "log" spaces them by ratio. "log" needs `minValue` above 0. Arrow Up and Down move a point by 5% of the axis. */
  scale?: AutomationScale;
  /** Shape of a point added by double-click: "linear" (default) ramps to the next point, "hold" steps. Enter toggles an existing point. */
  newPointShape?: AutomationPointShape;
  /** Amount shown when the curve has no points, in the target parameter's native units, between `minValue` and `maxValue`. */
  defaultValue: number;
  /** Rounds a candidate curve time (seconds or beats, the curve's own unit) to the grid. */
  snap?(time: number): number;
  /** Optional curve caption; omitted to use the overlay's built-in caption. */
  label?: string;
  /** True cancels editing and yields input to other tools. Default false. */
  disabled?: Readable<boolean>;
}

/**
 * Borrowed curve editor over a waveform or other time view: double-click adds, drag or arrow keys move, Enter toggles shape, Delete removes. Drags preview locally until release.
 * Supply `fromView` and `toView` for the view's time unit and pass the original curve, not preconverted points. `snap` receives view time, and Alt bypasses it. Finished gestures commit once; cancellation and external replacement leave authored data intact and keep the mounted identity.
 * A `"linear"` segment between points that differ shows a diamond at its middle:
 * drag it up or down to bend the segment (the leaving point's `curve`, -1 to 1), double-click it or press Enter, Delete or Backspace on it to straighten it again, Arrow Up and Down on it (or
 * Shift + Arrow Up and Down on the point the segment leaves) to bend it by 5% of the axis. One bend, like one move, is one `onCommit`. The diamond is focusable (`role="slider"`, -1 to 1).
 */
export function createAutomationOverlay(options: AutomationOverlayOptions): TimeViewPlugin {
  const { maxValue, defaultValue, fromView, toView } = options;
  const minValue = options.minValue ?? 0;
  if (!Number.isFinite(maxValue) || maxValue <= minValue || !Number.isFinite(defaultValue) || defaultValue < minValue || defaultValue > maxValue) {
    throw new RangeError("Automation overlay needs a positive maximum and an in-range default.");
  }
  const range = automationAxis(minValue, maxValue, options.scale);
  if (!range) throw new RangeError("Automation overlay range needs a minimum below the maximum, and above 0 for a log scale.");
  const axis = range;
  const newShape: AutomationPointShape = options.newPointShape === "hold" ? "hold" : "linear";
  const label = options.label ?? "Automation";
  return {
    attach(ctx) {
      const root = document.createElement("div");
      root.className = "ar-automation-overlay";
      root.style.color = "var(--ar-automation-color, #4cae91)";
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("aria-hidden", "true");
      svg.style.cssText = "position:absolute;inset:0;width:100%;height:100%;overflow:hidden";
      const path = document.createElementNS(svg.namespaceURI, "path");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", "currentColor");
      path.setAttribute("stroke-width", "2");
      svg.append(path);
      root.append(svg);
      ctx.mountOverlay(root);

      let points: readonly AutomationPoint[] = [];
      let disabled = false;
      let interpolate: AutomationCurve | undefined;
      const handles: HTMLButtonElement[] = [];
      const bendHandles: HTMLButtonElement[] = [];
      // `bend` marks a gesture on a segment's middle handle: `point` is then the segment's leaving point with the `curve` the pointer gives.
      let drag: { index: number; pointerId: number; point: AutomationPoint; bend?: boolean } | undefined;
      let disposed = false;
      ctx.onCleanup(() => {
        disposed = true;
        endDrag();
      });
      const inset = 8;
      const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
      const viewTime = (time: number, alt: boolean) => clamp(!alt && options.snap ? options.snap(time) : time, 0, ctx.duration);
      const sourceTime = (x: number, alt: boolean) => fromView(viewTime(ctx.clientXToTime(x), alt));

      function endDrag(): void {
        const previous = drag;
        drag = undefined;
        const handle =
          previous && (previous.bend ? bendHandles.find((item) => item.dataset.bend === String(previous.index)) : handles[previous.index]);
        if (previous && handle?.hasPointerCapture(previous.pointerId)) handle.releasePointerCapture(previous.pointerId);
      }

      function movePoint(index: number, time: number, value: number): AutomationPoint {
        const point = points[index];
        const left = points[index - 1]?.time ?? -Infinity;
        const right = points[index + 1]?.time ?? Infinity;
        const gap = Math.min(1e-6, (point.time - left) / 2, (right - point.time) / 2);
        return { ...point, time: clamp(time, Math.max(fromView(0), left + gap), Math.min(fromView(ctx.duration), right - gap)), value };
      }

      function commitPoint(index: number, point: AutomationPoint): void {
        const previous = points[index];
        if (previous.time === point.time && previous.value === point.value && previous.shape === point.shape && previous.curve === point.curve)
          return;
        commit(points.map((item, i) => (i === index ? point : item)));
      }

      /** The point `index` with the curve that puts its segment's middle at `value` (native units), or the point as it was when the segment has no bend to set (a hold, the last point, equal ends). */
      const straight = (point: AutomationPoint): AutomationPoint => ({ time: point.time, value: point.value, shape: point.shape });

      function bentTo(index: number, value: number, from: readonly AutomationPoint[] = points): AutomationPoint {
        const a = from[index];
        const b = from[index + 1];
        if (!a || !b || a.shape !== "linear" || a.value === b.value) return a;
        const curve = Math.round(curveThrough((value - a.value) / (b.value - a.value)) * 100) / 100;
        // Near straight is straight: a hand cannot find an exact 0.
        const next = Math.abs(curve) < 0.03 ? undefined : curve;
        const { curve: _old, ...rest } = a;
        return next === undefined ? rest : { ...rest, curve: next };
      }

      /** The value a segment is at in its middle (what its handle shows). */
      const middleValue = (a: AutomationPoint, b: AutomationPoint): number => a.value + (b.value - a.value) * curveProgress(0.5, a.curve);

      function commit(next: readonly AutomationPoint[]): void {
        endDrag();
        try {
          options.onCommit(next);
        } finally {
          render();
        }
      }

      function makeHandle(): HTMLButtonElement {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.className = "ar-automation-point";
        handle.setAttribute("role", "slider");
        handle.setAttribute("aria-valuemin", String(axis.min));
        handle.setAttribute("aria-valuemax", String(maxValue));
        handle.style.cssText =
          "position:absolute;width:15px;height:15px;min-height:0;min-width:0;padding:0;border-radius:50%;border:2px solid currentColor;background:Canvas;color:inherit;transform:translate(-50%,-50%);pointer-events:auto;touch-action:none;cursor:grab";
        root.append(handle);
        return handle;
      }

      function makeBendHandle(): HTMLButtonElement {
        const handle = document.createElement("button");
        handle.type = "button";
        handle.className = "ar-automation-bend";
        handle.setAttribute("role", "slider");
        handle.setAttribute("aria-valuemin", "-1");
        handle.setAttribute("aria-valuemax", "1");
        handle.style.cssText =
          "position:absolute;width:11px;height:11px;min-height:0;min-width:0;padding:0;border-radius:2px;border:2px solid currentColor;background:Canvas;color:inherit;transform:translate(-50%,-50%) rotate(45deg);pointer-events:auto;touch-action:none;cursor:ns-resize;opacity:0.85";
        root.append(handle);
        return handle;
      }

      function render(): void {
        if (disposed) return;
        const { height } = ctx.getViewport();
        if (ctx.duration <= 0) {
          for (const handle of [...handles, ...bendHandles]) handle.hidden = true;
          path.removeAttribute("d");
          return;
        }
        const x = (time: number) => ctx.timeToX(toView(time));
        const y = (value: number) => inset + Math.max(1, height - 2 * inset) * (1 - axis.position(value));
        const sourceStart = fromView(0);
        const sourceEnd = fromView(ctx.duration);
        const draft = drag;
        const visible = draft ? points.map((point, i) => (i === draft.index ? draft.point : point)) : points;
        const curve = draft ? new AutomationCurve(visible) : interpolate;
        // A bent segment is drawn as the straight pieces that follow it (within 0.5% of its range); the handles read the exact curve.
        const dense = expandCurves(visible);
        const drawn = dense === visible ? curve : new AutomationCurve(dense);
        const startValue = drawn?.valueAt(sourceStart) ?? defaultValue;
        let line = `M0,${y(startValue)}`;
        let previous = dense.findLast((point) => point.time <= sourceStart);
        const breakpoints =
          drawn && options.viewBreakpoints?.length
            ? options.viewBreakpoints.flatMap((viewTime): AutomationPoint[] => {
                if (!(viewTime > 0 && viewTime < ctx.duration)) return [];
                const time = fromView(viewTime);
                if (dense.some((point) => point.time === time)) return [];
                const shape = dense.findLast((point) => point.time < time)?.shape ?? "hold";
                return [{ time, value: drawn.valueAt(time), shape }];
              })
            : [];
        const drawingPoints = breakpoints.length ? [...dense, ...breakpoints].sort((a, b) => a.time - b.time) : dense;
        for (const point of drawingPoints) {
          if (point.time <= sourceStart || point.time > sourceEnd) continue;
          if (previous?.shape === "hold") line += ` H${x(point.time)}`;
          line += ` L${x(point.time)},${y(point.value)}`;
          previous = point;
        }
        const endValue = drawn?.valueAt(sourceEnd) ?? defaultValue;
        line += ` L${ctx.timeToX(ctx.duration)},${y(endValue)}`;
        path.setAttribute("d", line);
        for (const [index, point] of visible.entries()) {
          const handle = handles[index] ?? (handles[index] = makeHandle());
          handle.hidden = point.time < sourceStart || point.time > sourceEnd;
          handle.disabled = disabled;
          handle.style.pointerEvents = disabled ? "none" : "auto";
          handle.dataset.index = String(index);
          handle.style.left = `${clamp(x(point.time), inset, ctx.timeToX(ctx.duration) - inset)}px`;
          handle.style.top = `${y(point.value)}px`;
          handle.setAttribute("aria-label", `${label} ${index + 1}`);
          handle.setAttribute("aria-valuenow", String(point.value));
          handle.setAttribute("aria-valuetext", `${point.value.toFixed(2)} · ${toView(point.time).toFixed(2)}`);
          handle.title = point.shape;
        }
        for (const handle of handles.splice(visible.length)) handle.remove();
        // One handle in the middle of every linear segment between points that differ: the segment's bend.
        const segments = visible.flatMap((point, index) => {
          const next = visible[index + 1];
          return next && point.shape === "linear" && point.value !== next.value ? [index] : [];
        });
        segments.forEach((index, slot) => {
          const point = visible[index];
          const next = visible[index + 1];
          const handle = bendHandles[slot] ?? (bendHandles[slot] = makeBendHandle());
          const middle = (point.time + next.time) / 2;
          handle.hidden = middle < sourceStart || middle > sourceEnd;
          handle.disabled = disabled;
          handle.style.pointerEvents = disabled ? "none" : "auto";
          handle.dataset.bend = String(index);
          handle.style.left = `${clamp(x(middle), inset, ctx.timeToX(ctx.duration) - inset)}px`;
          handle.style.top = `${y(middleValue(point, next))}px`;
          handle.setAttribute("aria-label", `${label} ${index + 1} bend`);
          handle.setAttribute("aria-valuenow", String(point.curve ?? 0));
          handle.setAttribute("aria-valuetext", (point.curve ?? 0).toFixed(2));
          handle.title = `bend ${(point.curve ?? 0).toFixed(2)}`;
        });
        for (const handle of bendHandles.splice(segments.length)) handle.remove();
      }

      function listenPointer(event: Event, callback: (pointer: PointerEvent) => void): void {
        if (event instanceof PointerEvent) callback(event);
      }
      const indexOf = (target: EventTarget | null) =>
        target instanceof HTMLButtonElement && target.parentElement === root && target.dataset.index !== undefined
          ? Number(target.dataset.index)
          : -1;
      const bendIndexOf = (target: EventTarget | null) =>
        target instanceof HTMLButtonElement && target.parentElement === root && target.dataset.bend !== undefined ? Number(target.dataset.bend) : -1;
      function pointerValue(clientY: number): number {
        const view = ctx.surface.getBoundingClientRect();
        return axis.pick(1 - (clientY - view.top - inset) / Math.max(1, view.height - inset * 2));
      }
      ctx.listen(root, "pointerdown", (event) =>
        listenPointer(event, (pointer) => {
          const bend = bendIndexOf(pointer.target);
          if (bend >= 0 && !disabled && !pointer.defaultPrevented && pointer.button === 0) {
            pointer.preventDefault();
            pointer.stopPropagation();
            endDrag();
            const handle = bendHandles.find((item) => item === pointer.target)!;
            handle.focus({ preventScroll: true });
            handle.setPointerCapture(pointer.pointerId);
            drag = { index: bend, pointerId: pointer.pointerId, point: points[bend], bend: true };
            return;
          }
          const index = indexOf(pointer.target);
          if (disabled || pointer.defaultPrevented || index < 0 || pointer.button !== 0) return;
          pointer.preventDefault();
          pointer.stopPropagation();
          endDrag();
          const handle = handles[index];
          handle.focus({ preventScroll: true });
          handle.setPointerCapture(pointer.pointerId);
          drag = { index, pointerId: pointer.pointerId, point: points[index] };
        }),
      );
      ctx.listen(root, "pointermove", (event) =>
        listenPointer(event, (pointer) => {
          if (drag?.pointerId !== pointer.pointerId) return;
          drag.point = drag.bend
            ? bentTo(drag.index, pointerValue(pointer.clientY))
            : movePoint(drag.index, sourceTime(pointer.clientX, pointer.altKey), pointerValue(pointer.clientY));
          render();
        }),
      );
      ctx.listen(root, "pointerup", (event) =>
        listenPointer(event, (pointer) => {
          if (drag?.pointerId !== pointer.pointerId) return;
          const { index, point } = drag;
          endDrag();
          render();
          commitPoint(index, point);
        }),
      );
      for (const type of ["pointercancel", "lostpointercapture"])
        ctx.listen(root, type, (event) =>
          listenPointer(event, (pointer) => {
            if (drag?.pointerId !== pointer.pointerId) return;
            endDrag();
            render();
          }),
        );
      ctx.listen(ctx.surface, "dblclick", (event) => {
        if (!(event instanceof MouseEvent) || event.defaultPrevented || disabled || indexOf(event.target) >= 0 || ctx.duration <= 0) return;
        event.preventDefault();
        event.stopPropagation();
        // A double-click on a segment's handle straightens the segment instead of adding a point.
        const bend = bendIndexOf(event.target);
        if (bend >= 0) {
          commitPoint(bend, straight(points[bend]));
          return;
        }
        const time = sourceTime(event.clientX, event.altKey);
        if (points.some((point) => Math.abs(point.time - time) < 1e-9)) return;
        const next: AutomationPoint = { time, value: pointerValue(event.clientY), shape: newShape };
        const start: AutomationPoint = { time: fromView(0), value: defaultValue, shape: newShape };
        const last = points.at(-1);
        // A point after every other one ends the curve: the "hold" stored on the old last point only marked the end, so it takes the new-point shape.
        const body =
          last && last.shape === "hold" && newShape !== "hold" && time > last.time ? [...points.slice(0, -1), { ...last, shape: newShape }] : points;
        commit((!points.length && time > start.time ? [start, next] : [...body, next]).sort((a, b) => a.time - b.time));
      });
      /** A bend by the handle: the middle of the segment leaving `index` moves 5% of the axis up or down. */
      function bendByKey(index: number, up: boolean): AutomationPoint {
        const a = points[index];
        const b = points[index + 1];
        if (!b) return a;
        const middle = axis.position(middleValue(a, b)) + (up ? 0.05 : -0.05);
        return bentTo(index, axis.valueAt(middle));
      }
      ctx.listen(root, "keydown", (event) => {
        const bend = bendIndexOf(event.target);
        if (event instanceof KeyboardEvent && !disabled && bend >= 0) {
          if (!["ArrowUp", "ArrowDown", "Enter", "Delete", "Backspace", "Escape"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          endDrag();
          render();
          if (event.key === "ArrowUp" || event.key === "ArrowDown") commitPoint(bend, bendByKey(bend, event.key === "ArrowUp"));
          else if (event.key !== "Escape") commitPoint(bend, straight(points[bend]));
          return;
        }
        const index = indexOf(event.target);
        if (!(event instanceof KeyboardEvent) || disabled || index < 0) return;
        if (!["Escape", "Delete", "Backspace", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Enter"].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        endDrag();
        render();
        const point = points[index];
        const time = toView(point.time);
        let next: AutomationPoint;
        switch (event.key) {
          case "Escape":
            endDrag();
            render();
            break;
          case "Delete":
          case "Backspace":
            commit(points.filter((_, i) => i !== index));
            break;
          case "ArrowLeft":
          case "ArrowRight": {
            const step = (ctx.duration / 100) * (event.key === "ArrowLeft" ? -1 : 1);
            next = movePoint(index, fromView(viewTime(time + step, event.altKey)), point.value);
            commitPoint(index, next);
            break;
          }
          case "ArrowUp":
          case "ArrowDown":
            // Shift bends the segment that leaves the point instead of moving the point.
            next = event.shiftKey
              ? bendByKey(index, event.key === "ArrowUp")
              : movePoint(index, point.time, axis.pick(axis.position(point.value) + (event.key === "ArrowUp" ? 0.05 : -0.05)));
            commitPoint(index, next);
            break;
          case "Enter":
            // A step has no bend: a point that turns to "hold" drops its curve.
            commitPoint(index, { time: point.time, value: point.value, shape: point.shape === "linear" ? "hold" : "linear" });
            break;
          default:
            return;
        }
      });
      ctx.onDataChange(() => {
        endDrag();
        render();
      });
      ctx.onViewportChange(render);
      function update(incoming: readonly AutomationPoint[], locked: boolean): void {
        endDrag();
        disabled = locked;
        interpolate = incoming.length ? new AutomationCurve(incoming) : undefined;
        points = interpolate?.value ?? [];
        render();
      }
      let incoming = untracked(() => options.points.value);
      untracked(() => update(incoming, options.disabled?.value ?? false));
      ctx.onCleanup(
        untracked(() =>
          effect(() => {
            const next = options.points.value;
            const locked = options.disabled?.value ?? false;
            if (next === incoming && locked === disabled) return;
            incoming = next;
            untracked(() => update(next, locked));
          }),
        ),
      );
    },
  };
}
