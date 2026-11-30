import { untracked } from "@audiorective/core";
import { effect } from "./detached-effect";
import type { AutomationPoint } from "@audiorective/core/automation";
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

/** Draw and edit a borrowed envelope, committing once per gesture. */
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
  controls.append(picker, add, field(labels.time, time), field(labels.value, value), field(labels.shape, shape), remove);
  view.append(graph, controls);
  root.append(view);

  let incoming = untracked(() => options.points.value);
  let points: readonly AutomationPoint[] = incoming.slice().sort((a, b) => a.time - b.time);
  let disposed = false;
  let enabled = true;
  let selectedTime: number | undefined;
  let gesture: { pointerId: number; previous?: AutomationPoint; point: AutomationPoint } | undefined;
  const abort = new AbortController();
  view.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape" && !gesture && (event.target === time || event.target === value)) syncControls();
    },
    { signal: abort.signal },
  );
  function escape(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !gesture) return;
    cancelGesture();
    syncControls();
    event.preventDefault();
    event.stopPropagation();
  }

  function cancelGesture(): void {
    const previous = gesture;
    gesture = undefined;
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
    const preview = gesture ? replace(gesture.point, gesture.previous) : points;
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
    ctx.moveTo(0, y(preview[0]?.value ?? defaultValue));
    preview.forEach((point, index) => {
      const previous = preview[index - 1];
      if (previous?.shape === "hold") ctx.lineTo(x(point.time), y(previous.value));
      ctx.lineTo(x(point.time), y(point.value));
    });
    ctx.lineTo(width, y(preview.at(-1)?.value ?? defaultValue));
    ctx.stroke();
    for (const point of preview) {
      ctx.beginPath();
      ctx.arc(x(point.time), y(point.value), (point.time === selectedTime ? 5 : 3.5) * scale, 0, Math.PI * 2);
      ctx.fill();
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
    time.disabled = value.disabled = shape.disabled = remove.disabled = !enabled || !selected;
    time.value = selected ? String(selected.time) : "";
    value.value = selected ? String(selected.value) : "";
    shape.value = selected?.shape ?? "linear";
    if (selected) picker.value = String(selected.time);
    draw();
  }

  function commit(point: AutomationPoint, previous?: AutomationPoint): void {
    if (disposed || !enabled) {
      syncControls();
      return;
    }
    if (previous && point.time === previous.time && point.value === previous.value && point.shape === previous.shape) {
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

  function projectPoint(event: PointerEvent, mode: AutomationPoint["shape"]): AutomationPoint {
    const rect = graph.getBoundingClientRect();
    return {
      time: clamp(round(((event.clientX - rect.left) / rect.width) * duration), duration),
      value: axis.pick((rect.bottom - event.clientY) / rect.height),
      shape: mode,
    };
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
    gesture = { pointerId: event.pointerId, previous, point: previous ?? projectPoint(event, newShape) };
    doc.addEventListener("keydown", escape, true);
    draw();
  };
  graph.onpointermove = (event) => {
    if (gesture?.pointerId !== event.pointerId) return;
    gesture.point = projectPoint(event, gesture.point.shape);
    draw();
  };
  graph.onpointerup = (event) => {
    if (gesture?.pointerId !== event.pointerId) return;
    const { point, previous } = gesture;
    cancelGesture();
    commit(point, previous);
  };
  const cancel = (event: PointerEvent) => {
    if (gesture?.pointerId !== event.pointerId) return;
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
    commit({ time: time.valueAsNumber, value: value.valueAsNumber, shape: shape.value === "hold" ? "hold" : "linear" }, previous);
  };
  time.onchange = value.onchange = shape.onchange = edit;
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
        ? left.value + ((right.value - left.value) * (t - left.time)) / (right.time - left.time)
        : (left?.value ?? right?.value ?? defaultValue);
    commit({ time: t, value: v, shape: newShape });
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
      picker.onchange = time.onchange = value.onchange = shape.onchange = null;
      add.onclick = remove.onclick = null;
      resize.disconnect();
      view.remove();
    },
  };
}
