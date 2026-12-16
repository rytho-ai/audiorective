import { untracked } from "@audiorective/core";
import { effect } from "./detached-effect";
import { curveProgress, curveThrough, expandCurves, type AutomationPoint } from "@audiorective/core/automation";
import { leadPoints } from "@audiorective/core/internal";
import { automationAxis, type AutomationPointShape, type AutomationScale } from "./automation-axis";

type LaneLabels = Readonly<{
  /** Position-input caption; defaults to "Time (s)" or "Time (beats)" according to timeUnit. */
  time: string;
  /** Parameter-amount caption; defaults to "Value". */
  value: string;
  /** Interpolation-picker caption; defaults to "Shape". */
  shape: string;
  /** Ramp-interpolation choice caption; defaults to "Linear". */
  linear: string;
  /** Constant-interpolation choice caption; defaults to "Hold". */
  hold: string;
  /** Point-insertion caption; defaults to "Add point". */
  add: string;
  /** Point-deletion caption; defaults to "Delete point". */
  remove: string;
  /** Segment-bend input caption; defaults to "Bend". */
  bend?: string;
}>;

export interface AutomationLaneOptions {
  /** Positive length in timeUnit (seconds or beats) at mount. Tracked changes cancel previews; later non-positive/non-finite lengths disable input until valid. */
  readonly duration: () => number;
  /** Inclusive upper editing bound in the target parameter's native units; above `minValue`. */
  readonly maxValue: number;
  /** Inclusive lower editing bound in the target parameter's native units, for example -1 for pan or 20 for a frequency. Default 0. Must be above 0 with `scale: "log"`. */
  readonly minValue?: number;
  /** Vertical axis: "linear" (default) spaces values evenly; "log" spaces them by ratio, so a 20 to 20000 Hz cutoff gives every octave the same height. "log" needs `minValue` above 0. */
  readonly scale?: AutomationScale;
  /** Shape of a point added by clicking the graph or pressing the add button: "linear" (default) ramps to the next point, "hold" steps. Existing points keep their shape and the picker changes it. */
  readonly newPointShape?: AutomationPointShape;
  /** Amount shown when the curve has no points, in the target parameter's native units, between `minValue` and `maxValue`. */
  readonly defaultValue: number;
  /** Borrowed tracked snapshots; AutomationCurve and readonlyCell projections fit directly. */
  readonly points: {
    /** Current automation points; positions follow the lane's declared time unit. */
    readonly value: readonly AutomationPoint[];
  };
  /** Picker/input coordinates; default seconds. No unit conversion is performed. */
  readonly timeUnit?: "seconds" | "beats";
  /** Optional curve caption; omitted to use the lane's built-in caption. */
  readonly label?: string;
  /** Optional control-text overrides; missing entries use the built-in English labels. */
  readonly labels?: LaneLabels;
  /** One owner command per finished gesture, in timeUnit and the caller's scalar unit. */
  onCommit(points: readonly AutomationPoint[]): void;
}

export interface AutomationLaneHandle {
  /** Releases resources owned by this attachment or view; safe to call twice. */
  dispose(): void;
}

const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max));
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Draw and edit a borrowed envelope, committing once per gesture. `points` needs only a tracked readonly `.value`, so an `AutomationCurve` fits directly. External updates keep the control DOM and focus.
 * Click the graph to add a point and drag to move one. The picker sets an exact time and value, linear or hold, and deletes. The first pointer edit after zero anchors the default at zero. `timeUnit` is `seconds` or `beats`, and the widget does no beat/second conversion.
 * A point added after every existing point also gives the old last point the `newPointShape`, because the "hold" an owner such as the DAW project stores on a curve's last point only marks its end. Other existing points keep their shape, and a new point never copies a neighbor's shape.
 * A diamond in the middle of every linear segment between points that differ bends it. Drag it up or down (or Alt-drag anywhere on the segment) to set the leaving point's `curve`, double-click it to straighten, or use the Bend input (-1 to 1) from the keyboard. A bend is one commit, moving a point keeps its curve, and a hold has none.
 * A value picked by pointer is rounded to hundredths on a linear axis and to four significant digits on a log axis. `defaultValue` is clamped into the range.
 * Escape, pointer cancellation, capture loss, external point replacement or disposal discard stale previews without a commit. In an idle numeric field, Escape restores the owner value and lets the event continue. A later invalid `duration` cancels previews, clears the graph and disables inputs without throwing; a valid one restores them.
 * `AutomationCurve` requires a nonempty curve, so deleting its final point is an owner validation error: catch it in `onCommit` and report it. A generic array owner may accept an empty list. A refused or throwing command restores the source values without replacing controls.
 */
export function mountAutomationLane(root: HTMLElement, options: AutomationLaneOptions): AutomationLaneHandle {
  const { maxValue } = options;
  const newShape: AutomationPointShape = options.newPointShape === "hold" ? "hold" : "linear";
  let duration = untracked(() => options.duration());
  const doc = root.ownerDocument;
  const unit = options.timeUnit === "beats" ? "beats" : "s";
  if (!(Number.isFinite(duration) && duration > 0 && Number.isFinite(maxValue) && maxValue > (options.minValue ?? 0)))
    throw new RangeError("Automation lane needs a positive duration and maximum value.");
  const defaultValue = Math.max(options.minValue ?? 0, Math.min(options.defaultValue, maxValue));
  const range = automationAxis(options.minValue, maxValue, options.scale);
  if (!range) throw new RangeError("Automation lane range needs a minimum below the maximum, and above 0 for a log scale.");
  const axis = range;
  const labels = options.labels ?? {
    time: `Time (${unit})`,
    value: "Value",
    shape: "Shape",
    linear: "Linear",
    hold: "Hold",
    add: "Add point",
    remove: "Delete point",
  };
  const bendLabel = labels.bend ?? "Bend";
  const view = doc.createElement("div");
  view.className = "ar-automation-lane";
  view.setAttribute("role", "group");
  view.setAttribute("aria-label", options.label ?? "Automation lane");
  const graph = doc.createElement("canvas");
  graph.className = "ar-automation-graph";
  graph.style.cssText = "display:block;width:100%;height:126px;touch-action:none;cursor:crosshair";
  const drawing = graph.getContext("2d");
  if (!drawing) throw new Error("Automation lane needs a 2D canvas.");
  const controls = doc.createElement("div");
  controls.className = "ar-automation-controls";
  const numberInput = (name: string, min: number, max: number) => {
    const node = doc.createElement("input");
    node.type = "number";
    node.min = String(min);
    node.max = String(max);
    node.step = "any";
    node.setAttribute("aria-label", name);
    return node;
  };
  const time = numberInput(labels.time, 0, duration);
  const value = numberInput(labels.value, axis.min, maxValue);
  const bend = numberInput(bendLabel, -1, 1);
  bend.step = "0.05";
  const shape = doc.createElement("select");
  shape.setAttribute("aria-label", labels.shape);
  const option = (text: string, value: string) => {
    const item = doc.createElement("option");
    item.textContent = text;
    item.value = value;
    return item;
  };
  shape.add(option(labels.linear, "linear"));
  shape.add(option(labels.hold, "hold"));
  const remove = doc.createElement("button");
  remove.type = "button";
  remove.textContent = labels.remove;
  const picker = doc.createElement("select");
  picker.setAttribute("aria-label", options.label ?? "Automation points");
  const add = doc.createElement("button");
  add.type = "button";
  add.textContent = "+";
  add.setAttribute("aria-label", labels.add);
  const field = (name: string, input: HTMLElement) => {
    const label = doc.createElement("label");
    label.append(name, input);
    return label;
  };
  controls.append(picker, add, field(labels.time, time), field(labels.value, value), field(labels.shape, shape), field(bendLabel, bend), remove);
  view.append(graph, controls);
  root.append(view);

  let incoming = untracked(() => options.points.value);
  let points: readonly AutomationPoint[] = incoming.slice().sort((a, b) => a.time - b.time);
  let disposed = false;
  let enabled = true;
  let selectedTime: number | undefined;
  let gesture: { pointerId: number; previous?: AutomationPoint; point: AutomationPoint } | undefined;
  // Bending a segment: its leaving point with the `curve` the pointer gives. A bend, like a move, is one commit.
  let bending: { pointerId: number; base: AutomationPoint; point: AutomationPoint } | undefined;
  const abort = new AbortController();
  view.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && !gesture && !bending && (event.target === time || event.target === value)) syncControls();
    },
    { signal: abort.signal },
  );
  function escape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !(gesture || bending)) return;
    cancelGesture();
    syncControls();
    event.preventDefault();
    event.stopPropagation();
  }

  function cancelGesture(): void {
    const previous = gesture ?? bending;
    gesture = undefined;
    bending = undefined;
    doc.removeEventListener("keydown", escape, true);
    if (previous && graph.hasPointerCapture(previous.pointerId)) graph.releasePointerCapture(previous.pointerId);
  }

  function replace(point: AutomationPoint, previous?: AutomationPoint): readonly AutomationPoint[] {
    const collision = points.find((item) => item.time === point.time && item !== previous);
    if (collision) return points;
    if (points.length === 0 && point.time > 0) return [{ time: 0, value: defaultValue, shape: newShape }, point];
    const others = points.filter((item) => item !== previous);
    const last = others.at(-1);
    // A point placed after every other one ends the curve: the "hold" the owner stored on the old last point only marked the end, so it takes the new-point shape.
    const wasLast = previous !== undefined && previous === points.at(-1);
    if (last && last.shape === "hold" && newShape !== "hold" && point.time > last.time && !wasLast)
      return [...others.slice(0, -1), { ...last, shape: newShape }, point];
    return [...others, point].sort((a, b) => a.time - b.time);
  }

  /** The middle of every linear segment between points that differ: where its bend handle sits. `from` is the leaving point. */
  function bendHandles(list: readonly AutomationPoint[]): Array<{ from: AutomationPoint; time: number; value: number }> {
    return list.flatMap((point, index) => {
      const next = list[index + 1];
      if (!next || point.shape !== "linear" || point.value === next.value) return [];
      return [{ from: point, time: (point.time + next.time) / 2, value: point.value + (next.value - point.value) * curveProgress(0.5, point.curve) }];
    });
  }

  /** `point` with the curve that puts its segment's middle at `value`; a curve near 0 is straight and stored as no curve. */
  function bentTo(point: AutomationPoint, value: number): AutomationPoint {
    const next = points.find((item) => item.time > point.time);
    const base: AutomationPoint = { time: point.time, value: point.value, shape: point.shape };
    if (!next || point.shape !== "linear" || point.value === next.value) return base;
    const curve = Math.round(curveThrough((value - point.value) / (next.value - point.value)) * 100) / 100;
    return Math.abs(curve) < 0.03 ? base : { ...base, curve };
  }

  function draw(): void {
    if (disposed) return;
    const ctx = drawing!;
    const bounds = graph.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    const scale = devicePixelRatio || 1;
    const width = Math.max(1, Math.round(bounds.width * scale));
    const height = Math.max(1, Math.round(bounds.height * scale));
    if (graph.width !== width || graph.height !== height) {
      graph.width = width;
      graph.height = height;
    }
    const x = (seconds: number) => (seconds / duration) * width;
    const y = (value: number) => height * (1 - axis.position(value));
    const color = getComputedStyle(graph).color;
    const preview = gesture
      ? replace(gesture.point, gesture.previous)
      : bending
        ? points.map((item) => (item === bending!.base ? bending!.point : item))
        : points;
    // A bent segment is drawn as the straight pieces that follow it (within 0.5% of its range).
    const dense = expandCurves(preview);
    ctx.clearRect(0, 0, width, height);
    if (!enabled) return;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = scale;
    ctx.globalAlpha = 0.15;
    ctx.beginPath();
    for (let i = 0; i <= 4; i++) {
      ctx.moveTo((width * i) / 4, 0);
      ctx.lineTo((width * i) / 4, height);
      ctx.moveTo(0, (height * i) / 4);
      ctx.lineTo(width, (height * i) / 4);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    ctx.moveTo(0, y(dense[0]?.value ?? defaultValue));
    dense.forEach((point, index) => {
      const previous = dense[index - 1];
      if (previous?.shape === "hold") ctx.lineTo(x(point.time), y(previous.value));
      ctx.lineTo(x(point.time), y(point.value));
    });
    ctx.lineTo(width, y(dense.at(-1)?.value ?? defaultValue));
    ctx.stroke();
    for (const point of preview) {
      ctx.beginPath();
      ctx.arc(x(point.time), y(point.value), (point.time === selectedTime ? 5 : 3.5) * scale, 0, Math.PI * 2);
      ctx.fill();
    }
    // The bend handle of every linear segment between points that differ: a small diamond in its middle.
    for (const handle of bendHandles(preview)) {
      const [hx, hy, size] = [x(handle.time), y(handle.value), 3.5 * scale];
      ctx.beginPath();
      ctx.moveTo(hx, hy - size);
      ctx.lineTo(hx + size, hy);
      ctx.lineTo(hx, hy + size);
      ctx.lineTo(hx - size, hy);
      ctx.closePath();
      ctx.globalAlpha = 0.6;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  function syncControls(): void {
    if (disposed) return;
    const selected = points.find((point) => point.time === selectedTime) ?? points[0];
    selectedTime = selected?.time;
    const entries = points.map((point) => option(`${Number(point.time.toFixed(3))} ${unit}`, String(point.time)));
    picker.replaceChildren(...entries);
    picker.disabled = !enabled || !selected;
    add.disabled = !enabled;
    graph.setAttribute("aria-disabled", String(!enabled));
    graph.tabIndex = enabled ? 0 : -1;
    graph.style.cursor = enabled ? "crosshair" : "default";
    time.max = String(duration);
    time.disabled = value.disabled = shape.disabled = bend.disabled = remove.disabled = !enabled || !selected;
    time.value = selected ? String(selected.time) : "";
    value.value = selected ? String(selected.value) : "";
    shape.value = selected?.shape ?? "linear";
    bend.value = selected ? String(selected.curve ?? 0) : "";
    if (selected) picker.value = String(selected.time);
    draw();
  }

  function commit(point: AutomationPoint, previous?: AutomationPoint): void {
    if (disposed || !enabled) {
      syncControls();
      return;
    }
    if (
      previous &&
      point.time === previous.time &&
      point.value === previous.value &&
      point.shape === previous.shape &&
      point.curve === previous.curve
    ) {
      selectedTime = previous.time;
      syncControls();
      return;
    }
    const next = replace(point, previous);
    if (next !== points) {
      const previousTime = previous?.time ?? selectedTime;
      selectedTime = point.time;
      try {
        options.onCommit(next);
      } finally {
        if (!points.some((item) => item.time === point.time)) selectedTime = previousTime;
        syncControls();
      }
    } else {
      syncControls();
    }
  }

  function projectPoint(event: PointerEvent, mode: AutomationPoint["shape"], curve?: number): AutomationPoint {
    const rect = graph.getBoundingClientRect();
    return {
      time: clamp(round(((event.clientX - rect.left) / rect.width) * duration), duration),
      value: axis.pick((rect.bottom - event.clientY) / rect.height),
      shape: mode,
      ...(curve && mode === "linear" ? { curve } : {}),
    };
  }

  /** The point whose segment's bend diamond is within 10 px of the pointer. */
  function bendHandleAt(event: MouseEvent, rect: DOMRect): AutomationPoint | undefined {
    return bendHandles(points).find(
      (handle) =>
        Math.hypot(
          event.clientX - rect.left - (handle.time / duration) * rect.width,
          event.clientY - rect.bottom + axis.position(handle.value) * rect.height,
        ) < 10,
    )?.from;
  }
  /** The point whose linear segment (between points that differ) lies under the pointer's time. */
  function segmentAt(event: MouseEvent, rect: DOMRect): AutomationPoint | undefined {
    const at = ((event.clientX - rect.left) / rect.width) * duration;
    const from = points.findLast((point) => point.time <= at);
    const next = from && points.find((point) => point.time > from.time);
    return from && next && from.shape === "linear" && from.value !== next.value ? from : undefined;
  }
  graph.onpointerdown = (event) => {
    if (disposed || !enabled || event.defaultPrevented || event.button !== 0 || gesture) return;
    event.preventDefault();
    const rect = graph.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const previous = points.find(
      (point) =>
        Math.hypot(
          event.clientX - rect.left - (point.time / duration) * rect.width,
          event.clientY - rect.bottom + axis.position(point.value) * rect.height,
        ) < 10,
    );
    graph.focus({ preventScroll: true });
    graph.setPointerCapture(event.pointerId);
    if (!previous) {
      // The diamond in the middle of a linear segment, or any place on a linear segment with Alt held, bends that segment.
      const bendFrom = bendHandleAt(event, rect) ?? (event.altKey ? segmentAt(event, rect) : undefined);
      if (bendFrom) {
        bending = { pointerId: event.pointerId, base: bendFrom, point: bendFrom };
        selectedTime = bendFrom.time;
        doc.addEventListener("keydown", escape, true);
        draw();
        return;
      }
    }
    gesture = { pointerId: event.pointerId, previous, point: previous ?? projectPoint(event, newShape) };
    doc.addEventListener("keydown", escape, true);
    draw();
  };
  graph.onpointermove = (event) => {
    if (bending?.pointerId === event.pointerId) {
      const rect = graph.getBoundingClientRect();
      bending.point = bentTo(bending.base, axis.pick((rect.bottom - event.clientY) / rect.height));
      draw();
      return;
    }
    if (gesture?.pointerId !== event.pointerId) return;
    gesture.point = projectPoint(event, gesture.point.shape, gesture.point.curve);
    draw();
  };
  graph.onpointerup = (event) => {
    if (bending?.pointerId === event.pointerId) {
      const { point, base } = bending;
      cancelGesture();
      commit(point, base);
      return;
    }
    if (gesture?.pointerId !== event.pointerId) return;
    const { point, previous } = gesture;
    cancelGesture();
    commit(point, previous);
  };
  // Double-clicking a segment's diamond straightens it.
  graph.ondblclick = (event) => {
    if (disposed || !enabled || event.button !== 0) return;
    const rect = graph.getBoundingClientRect();
    const target = bendHandleAt(event, rect);
    if (!target || !target.curve) return;
    commit({ time: target.time, value: target.value, shape: target.shape }, target);
  };
  const cancel = (event: PointerEvent) => {
    if (gesture?.pointerId !== event.pointerId && bending?.pointerId !== event.pointerId) return;
    cancelGesture();
    draw();
  };
  graph.onpointercancel = graph.onlostpointercapture = cancel;
  picker.onchange = () => {
    selectedTime = Number(picker.value);
    syncControls();
  };
  const edit = () => {
    const previous = points.find((point) => point.time === selectedTime);
    if (
      !previous ||
      !time.checkValidity() ||
      !value.checkValidity() ||
      !Number.isFinite(time.valueAsNumber) ||
      !Number.isFinite(value.valueAsNumber)
    ) {
      syncControls();
      return;
    }
    const kept = shape.value === "hold" ? "hold" : "linear";
    // The bend input sets the segment's curve; a hold has none.
    const curve = bend.checkValidity() && Number.isFinite(bend.valueAsNumber) ? Math.round(bend.valueAsNumber * 100) / 100 : (previous.curve ?? 0);
    commit({ time: time.valueAsNumber, value: value.valueAsNumber, shape: kept, ...(kept === "linear" && curve ? { curve } : {}) }, previous);
  };
  time.onchange = value.onchange = shape.onchange = bend.onchange = edit;
  add.onclick = () => {
    // Choose an unused position without changing the authored envelope's starting value.
    let index = 0;
    const steps = points.length + 1;
    while (points.some((point) => point.time === (index * duration) / steps)) index++;
    const t = (index * duration) / steps;
    const left = points.findLast((point) => point.time <= t);
    const right = points.find((point) => point.time > t);
    const v =
      left?.shape === "linear" && right
        ? left.value + (right.value - left.value) * curveProgress((t - left.time) / (right.time - left.time), left.curve)
        : (left?.value ?? right?.value ?? defaultValue);
    // A point placed on a bent segment carries on the bend of what remains of it.
    const carried = newShape === "linear" ? leadPoints(points, t)[0]?.curve : undefined;
    commit({ time: t, value: v, shape: newShape, ...(carried ? { curve: carried } : {}) });
  };
  remove.onclick = () => {
    if (disposed || !enabled) return;
    try {
      options.onCommit(points.filter((point) => point.time !== selectedTime));
    } finally {
      syncControls();
    }
  };
  graph.tabIndex = 0;
  const resize = new ResizeObserver(draw);
  resize.observe(graph);
  syncControls();
  const stop = untracked(() =>
    effect(() => {
      const next = options.points.value;
      const nextDuration = options.duration();
      const nextEnabled = Number.isFinite(nextDuration) && nextDuration > 0;
      if (next === incoming && nextDuration === duration && nextEnabled === enabled) return;
      untracked(() => {
        cancelGesture();
        enabled = nextEnabled;
        incoming = next;
        points = next.slice().sort((a, b) => a.time - b.time);
        if (enabled) duration = nextDuration;
        syncControls();
      });
    }),
  );
  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelGesture();
      abort.abort();
      stop();
      graph.onpointerdown = graph.onpointermove = graph.onpointerup = graph.onpointercancel = graph.onlostpointercapture = null;
      picker.onchange = time.onchange = value.onchange = shape.onchange = bend.onchange = null;
      graph.ondblclick = null;
      add.onclick = remove.onclick = null;
      resize.disconnect();
      view.remove();
    },
  };
}
