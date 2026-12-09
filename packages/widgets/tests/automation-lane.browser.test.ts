import { cell } from "@audiorective/core";
import { AutomationCurve, curveProgress, type AutomationPoint } from "@audiorective/core/automation";
import { afterEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { mountAutomationLane } from "../src/automation-lane";
import { cleanup, host, own, pointer } from "./helpers";

afterEach(cleanup);

test("Escape cancels a curve drag before release without writing authored points", async () => {
  const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
  const before = curve.value;
  const commit = vi.fn((next) => {
    curve.value = next;
  });
  const root = host();
  const lane = mountAutomationLane(root, { duration: () => 4, points: curve, maxValue: 2, defaultValue: 1, onCommit: commit });
  own(() => lane.dispose());
  const graph = root.querySelector("canvas")!;
  const rect = graph.getBoundingClientRect();
  await pointer({ action: "down", x: rect.left + rect.width / 4, y: rect.top + rect.height * 0.75 });
  await pointer({ action: "move", x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  await userEvent.keyboard("{Escape}");
  await pointer({ action: "up" });
  expect(commit).not.toHaveBeenCalled();
  expect(curve.value).toBe(before);
});

test("a borrowed curve and tracked beat duration update the same focused controls", () => {
  const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
  const duration = cell(4);
  const root = host();
  const lane = mountAutomationLane(root, {
    points: curve,
    duration: () => duration.value,
    timeUnit: "beats",
    maxValue: 2,
    defaultValue: 1,
    onCommit: (next) => {
      curve.value = next;
    },
  });
  own(() => lane.dispose());
  const time = root.querySelector<HTMLInputElement>('[aria-label="Time (beats)"]')!;
  const value = root.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
  const picker = root.querySelector<HTMLSelectElement>('[aria-label="Automation points"]')!;
  expect(time.max).toBe("4");
  expect(picker.options[0].textContent).toBe("1 beats");
  value.focus();
  curve.value = [{ time: 1, value: 1.5, shape: "hold" }];
  duration.value = 2;
  expect(root.querySelector('[aria-label="Value"]')).toBe(value);
  expect(document.activeElement).toBe(value);
  expect(value.valueAsNumber).toBe(1.5);
  expect(time.max).toBe("2");
  expect(root.querySelector<HTMLSelectElement>('[aria-label="Shape"]')!.value).toBe("hold");
});

test.each(["points", "duration", "pointercancel", "lostpointercapture", "dispose"] as const)(
  "%s cancels a stale curve preview before pointer release",
  async (reason) => {
    const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
    const duration = cell(4);
    const commit = vi.fn();
    const root = host();
    const lane = mountAutomationLane(root, { duration: () => duration.value, points: curve, maxValue: 2, defaultValue: 1, onCommit: commit });
    own(() => lane.dispose());
    const graph = root.querySelector("canvas")!;
    const field = root.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
    let pointerId = -1;
    graph.addEventListener(
      "pointerdown",
      (event) => {
        pointerId = event.pointerId;
      },
      { once: true },
    );
    const rect = graph.getBoundingClientRect();
    await pointer({ action: "down", x: rect.left + rect.width / 4, y: rect.top + rect.height * 0.75 });
    await pointer({ action: "move", x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    if (reason === "points") curve.value = [{ time: 1, value: 1.5, shape: "hold" }];
    else if (reason === "duration") duration.value = 2;
    else if (reason === "dispose") lane.dispose();
    else graph.dispatchEvent(new PointerEvent(reason, { pointerId }));
    await pointer({ action: "up" });
    expect(commit).not.toHaveBeenCalled();
    if (reason !== "dispose") {
      expect(root.querySelector('[aria-label="Value"]')).toBe(field);
      expect(field.valueAsNumber).toBe(reason === "points" ? 1.5 : 0.5);
    } else {
      field.value = "1.8";
      field.dispatchEvent(new Event("change"));
      curve.value = [{ time: 1, value: 1.1, shape: "hold" }];
      expect(field.value).toBe("1.8");
      expect(commit).not.toHaveBeenCalled();
      expect(root.children).toHaveLength(0);
    }
  },
);

test("a completed pointer edit commits once and the owner remains authoritative", async () => {
  const curve = cell<readonly AutomationPoint[]>([]);
  const commit = vi.fn((next) => {
    curve.value = next;
  });
  const root = host();
  const lane = mountAutomationLane(root, { duration: () => 4, points: curve, maxValue: 2, defaultValue: 1, onCommit: commit });
  own(() => lane.dispose());
  const rect = root.querySelector("canvas")!.getBoundingClientRect();
  await pointer({ action: "down", x: rect.left + rect.width / 2, y: rect.top + rect.height / 4 });
  await pointer({ action: "up" });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(curve.value).toEqual([
    { time: 0, value: 1, shape: "linear" },
    { time: 2, value: 1.5, shape: "linear" },
  ]);
  const field = root.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
  const time = root.querySelector<HTMLInputElement>('[aria-label="Time (s)"]')!;
  expect(time.valueAsNumber).toBe(2);
  expect(field.valueAsNumber).toBe(1.5);
  curve.value = [{ time: 2, value: 0.3, shape: "hold" }];
  expect(field.valueAsNumber).toBe(0.3);
  expect(commit).toHaveBeenCalledTimes(1);
});

test("Escape restores a dirty numeric field and rejected edits do not create a second point store", async () => {
  const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
  const before = curve.value;
  const commit = vi.fn();
  const root = host();
  const lane = mountAutomationLane(root, { duration: () => 4, points: curve, timeUnit: "beats", maxValue: 2, defaultValue: 1, onCommit: commit });
  own(() => lane.dispose());
  const field = root.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
  field.focus();
  field.value = "1.5";
  await userEvent.keyboard("{Escape}");
  field.dispatchEvent(new Event("change"));
  expect(commit).not.toHaveBeenCalled();
  expect(field.valueAsNumber).toBe(0.5);
  const time = root.querySelector<HTMLInputElement>('[aria-label="Time (beats)"]')!;
  time.value = "2";
  time.dispatchEvent(new Event("change"));
  expect(commit).toHaveBeenCalledWith([{ time: 2, value: 0.5, shape: "linear" }]);
  expect(time.valueAsNumber).toBe(1);
  expect(curve.value).toBe(before);
});

test("a throwing owner rolls a numeric edit back to the source and retains focused controls", () => {
  const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
  const refusal = new Error("Owner refused the edit");
  const errors: unknown[] = [];
  const capture = (event: ErrorEvent) => {
    if (event.error !== refusal) return;
    errors.push(event.error);
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  window.addEventListener("error", capture, true);
  own(() => window.removeEventListener("error", capture, true));
  const root = host();
  const lane = mountAutomationLane(root, {
    duration: () => 4,
    points: curve,
    maxValue: 2,
    defaultValue: 1,
    onCommit: () => {
      throw refusal;
    },
  });
  own(() => lane.dispose());
  const value = root.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
  value.focus();
  value.value = "1.5";
  value.dispatchEvent(new Event("change"));
  expect(errors).toEqual([refusal]);
  expect(value.valueAsNumber).toBe(0.5);
  expect(document.activeElement).toBe(value);
  expect(curve.value[0].value).toBe(0.5);
});

test("generic owners may clear all points while AutomationCurve keeps its nonempty invariant", () => {
  const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
  const before = curve.value;
  const notices: unknown[] = [];
  const curveRoot = host();
  const curveLane = mountAutomationLane(curveRoot, {
    duration: () => 4,
    points: curve,
    maxValue: 2,
    defaultValue: 1,
    onCommit(next) {
      try {
        curve.value = next;
      } catch (error) {
        notices.push(error);
      }
    },
  });
  own(() => curveLane.dispose());
  [...curveRoot.querySelectorAll("button")].find((button) => button.textContent === "Delete point")!.click();
  expect(notices).toHaveLength(1);
  expect(notices[0]).toBeInstanceOf(RangeError);
  expect(curve.value).toBe(before);
  expect(curveRoot.querySelector<HTMLInputElement>('[aria-label="Value"]')!.valueAsNumber).toBe(0.5);

  const points = cell<readonly AutomationPoint[]>(before);
  const arrayRoot = host();
  const arrayLane = mountAutomationLane(arrayRoot, {
    duration: () => 4,
    points,
    maxValue: 2,
    defaultValue: 1,
    onCommit: (next) => {
      points.value = next;
    },
  });
  own(() => arrayLane.dispose());
  [...arrayRoot.querySelectorAll("button")].find((button) => button.textContent === "Delete point")!.click();
  expect(points.value).toEqual([]);
  expect(arrayRoot.querySelector<HTMLInputElement>('[aria-label="Value"]')!.disabled).toBe(true);
});

test.each([0, -1, NaN, Infinity])("an invalid live duration (%s) cancels input without throwing and recovers in place", async (invalid) => {
  const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
  const duration = cell(4);
  const commit = vi.fn((next) => {
    curve.value = next;
  });
  const root = host();
  const lane = mountAutomationLane(root, { duration: () => duration.value, points: curve, maxValue: 2, defaultValue: 1, onCommit: commit });
  own(() => lane.dispose());
  const graph = root.querySelector("canvas")!;
  const time = root.querySelector<HTMLInputElement>('[aria-label="Time (s)"]')!;
  const value = root.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
  const controls = [...root.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>("input, select, button")];
  const rect = graph.getBoundingClientRect();
  await pointer({ action: "down", x: rect.left + rect.width / 4, y: rect.top + rect.height * 0.75 });
  await pointer({ action: "move", x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  expect(() => {
    duration.value = invalid;
  }).not.toThrow();
  expect(controls.every((control) => control.disabled)).toBe(true);
  expect(graph.getAttribute("aria-disabled")).toBe("true");
  await pointer({ action: "up" });
  value.value = "1.9";
  value.dispatchEvent(new Event("change"));
  expect(commit).not.toHaveBeenCalled();
  expect(curve.value).toEqual([{ time: 1, value: 0.5, shape: "linear" }]);
  curve.value = [{ time: 1.5, value: 1.25, shape: "hold" }];
  duration.value = 2;
  expect(root.querySelector('[aria-label="Time (s)"]')).toBe(time);
  expect(root.querySelector('[aria-label="Value"]')).toBe(value);
  expect(controls.every((control) => !control.disabled)).toBe(true);
  expect(graph.getAttribute("aria-disabled")).toBe("false");
  expect(time.max).toBe("2");
  expect(time.valueAsNumber).toBe(1.5);
  expect(value.valueAsNumber).toBe(1.25);
  value.value = "1.75";
  value.dispatchEvent(new Event("change"));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(curve.value).toEqual([{ time: 1.5, value: 1.75, shape: "hold" }]);
});

test("invalid mount duration is rejected before the lane creates its controls", () => {
  const root = host();
  const curve = new AutomationCurve([{ time: 0, value: 1, shape: "linear" }]);
  for (const duration of [0, -1, NaN, Infinity]) {
    expect(() => mountAutomationLane(root, { duration: () => duration, points: curve, maxValue: 2, defaultValue: 1, onCommit() {} })).toThrowError(
      new RangeError("Automation lane needs a positive duration and maximum value."),
    );
    expect(root.children).toHaveLength(0);
  }
});

test("Escape cancels a lane drag, then restores an idle field without blocking its dialog", async () => {
  const root = host();
  const dialog = document.createElement("dialog");
  root.append(dialog);
  own(() => dialog.close());
  const curve = new AutomationCurve([{ time: 1, value: 0.5, shape: "linear" }]);
  const commit = vi.fn();
  const lane = mountAutomationLane(dialog, { duration: () => 4, points: curve, maxValue: 2, defaultValue: 1, onCommit: commit });
  own(() => lane.dispose());
  dialog.showModal();
  const graph = dialog.querySelector("canvas")!;
  const rect = graph.getBoundingClientRect();
  await pointer({ action: "down", x: rect.left + rect.width / 4, y: rect.top + rect.height * 0.75 });
  await pointer({ action: "move", x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  await userEvent.keyboard("{Escape}");
  await pointer({ action: "up" });
  expect(dialog.open).toBe(true);
  expect(commit).not.toHaveBeenCalled();
  const field = dialog.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
  field.focus();
  field.value = "1.5";
  await userEvent.keyboard("{Escape}");
  await expect.poll(() => dialog.open).toBe(false);
  expect(field.valueAsNumber).toBe(0.5);
  expect(commit).not.toHaveBeenCalled();
});

async function click(graph: HTMLCanvasElement, fx: number, fy: number) {
  const rect = graph.getBoundingClientRect();
  await pointer({ action: "down", x: rect.left + rect.width * fx, y: rect.top + rect.height * fy });
  await pointer({ action: "up" });
}

test("minValue lets a pan lane edit -1..1 in its own units, with a linear click shape", async () => {
  const curve = new AutomationCurve([{ time: 0, value: 0, shape: "linear" }]);
  const root = host();
  const lane = mountAutomationLane(root, {
    duration: () => 4,
    points: curve,
    minValue: -1,
    maxValue: 1,
    defaultValue: 0,
    onCommit: (next) => {
      curve.value = next;
    },
  });
  own(() => lane.dispose());
  const value = root.querySelector<HTMLInputElement>('[aria-label="Value"]')!;
  expect(value.min).toBe("-1");
  expect(value.max).toBe("1");
  // Half way across, at the top: pan +1.
  await click(root.querySelector("canvas")!, 0.5, 0);
  expect(curve.value.at(-1)).toEqual({ time: 2, value: 1, shape: "linear" });
  await click(root.querySelector("canvas")!, 0.75, 0.9);
  expect(curve.value.at(-1)).toEqual({ time: 3, value: -0.8, shape: "linear" });
  await click(root.querySelector("canvas")!, 0.25, 0.75);
  expect(curve.value.find((point) => point.time === 1)).toEqual({ time: 1, value: -0.5, shape: "linear" });
  // The numeric field takes native values below zero.
  value.value = "-0.25";
  value.dispatchEvent(new Event("change"));
  expect(curve.value.map((point) => point.value)).toContain(-0.25);
});

test("a log axis gives each octave the same height, and newPointShape sets what a click makes", async () => {
  const curve = new AutomationCurve([{ time: 0, value: 200, shape: "hold" }]);
  const root = host();
  const lane = mountAutomationLane(root, {
    duration: () => 4,
    points: curve,
    minValue: 20,
    maxValue: 20000,
    scale: "log",
    newPointShape: "hold",
    defaultValue: 200,
    onCommit: (next) => {
      curve.value = next;
    },
  });
  own(() => lane.dispose());
  const graph = root.querySelector("canvas")!;
  // The middle of a 20..20000 log axis is the geometric mean, 632.5 Hz (rounded to four digits), not 10010.
  await click(graph, 0.5, 0.5);
  expect(curve.value.find((point) => point.time === 2)).toEqual({ time: 2, value: 632.5, shape: "hold" });
  await click(graph, 0.75, 0);
  expect(curve.value.find((point) => point.time === 3)).toEqual({ time: 3, value: 20000, shape: "hold" });
  // A click on an existing point's marker still grabs it, at its log position.
  await click(graph, 0.5, 0.5);
  expect(curve.value).toHaveLength(3);
});

test("the default new point is linear and unusable ranges are refused at mount", () => {
  const root = host();
  const curve = new AutomationCurve([{ time: 0, value: 1, shape: "linear" }]);
  const base = { duration: () => 4, points: curve, defaultValue: 1, onCommit() {} };
  expect(() => mountAutomationLane(root, { ...base, minValue: 0, maxValue: 2, scale: "log" })).toThrowError(
    new RangeError("Automation lane range needs a minimum below the maximum, and above 0 for a log scale."),
  );
  expect(() => mountAutomationLane(root, { ...base, minValue: 2, maxValue: 2 })).toThrowError(
    new RangeError("Automation lane needs a positive duration and maximum value."),
  );
  expect(root.children).toHaveLength(0);
});

test("the add button makes the newPointShape, not the shape of the point before it", () => {
  const curve = new AutomationCurve([{ time: 0, value: 1, shape: "hold" }]);
  const root = host();
  const lane = mountAutomationLane(root, {
    duration: () => 4,
    points: curve,
    maxValue: 2,
    defaultValue: 1,
    onCommit: (next) => {
      curve.value = next;
    },
  });
  own(() => lane.dispose());
  root.querySelector<HTMLButtonElement>('[aria-label="Add point"]')!.click();
  // The old last point's "hold" only marked the end of the curve, so adding after it frees it.
  expect(curve.value.map((point) => point.shape)).toEqual(["linear", "linear"]);
});

// The project stores the last point of a curve as "hold" (nothing follows it); the lane must not keep that shape once a point is added after it.
const endsHeld = (next: readonly AutomationPoint[]): readonly AutomationPoint[] =>
  next.map((point, i) => (i === next.length - 1 ? { ...point, shape: "hold" as const } : point));

test("clicking points left to right leaves every point but the last linear, even when the owner stores the last as hold", async () => {
  const curve = new AutomationCurve([{ time: 0, value: 0, shape: "hold" }]);
  const root = host();
  const lane = mountAutomationLane(root, {
    duration: () => 4,
    points: curve,
    minValue: -1,
    maxValue: 1,
    defaultValue: 0,
    onCommit: (next) => {
      curve.value = endsHeld(next);
    },
  });
  own(() => lane.dispose());
  const graph = root.querySelector("canvas")!;
  await click(graph, 0.25, 0.3);
  await click(graph, 0.5, 0.6);
  await click(graph, 0.75, 0.4);
  expect(curve.value.map((point) => [point.time, point.shape])).toEqual([
    [0, "linear"],
    [1, "linear"],
    [2, "linear"],
    [3, "hold"],
  ]);
});

test("the add button after the last point also frees the old end's hold", () => {
  const curve = new AutomationCurve([
    { time: 0, value: 0, shape: "linear" },
    { time: 1, value: 1, shape: "hold" },
  ]);
  const root = host();
  const lane = mountAutomationLane(root, {
    duration: () => 4,
    points: curve,
    maxValue: 2,
    defaultValue: 1,
    onCommit: (next) => {
      curve.value = endsHeld(next);
    },
  });
  own(() => lane.dispose());
  root.querySelector<HTMLButtonElement>('[aria-label="Add point"]')!.click();
  expect(curve.value.map((point) => point.shape)).toEqual(["linear", "linear", "hold"]);
});

/** A lane over `points` (maxValue 2, 4 s) and where its graph is: the middle of a 0 to 2 segment over the whole width is the centre. */
function bendLane(points: readonly AutomationPoint[]) {
  const curve = new AutomationCurve(points);
  const commit = vi.fn((next: readonly AutomationPoint[]) => {
    curve.value = next;
  });
  const root = host();
  const lane = mountAutomationLane(root, { duration: () => 4, points: curve, maxValue: 2, defaultValue: 1, onCommit: commit });
  own(() => lane.dispose());
  const graph = root.querySelector("canvas")!;
  return { curve, commit, root, graph, rect: graph.getBoundingClientRect() };
}
const ramp: AutomationPoint[] = [
  { time: 0, value: 0, shape: "linear" },
  { time: 4, value: 2, shape: "hold" },
];

test("dragging the diamond in the middle of a segment bends it, as one commit", async () => {
  const { commit, curve, rect } = bendLane(ramp);
  const middle = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  await pointer({ action: "down", ...middle });
  await pointer({ action: "move", x: middle.x, y: middle.y - rect.height * 0.2 });
  await pointer({ action: "move", x: middle.x, y: middle.y - rect.height * 0.3 });
  expect(commit).not.toHaveBeenCalled();
  await pointer({ action: "up" });
  expect(commit).toHaveBeenCalledTimes(1);
  const [first, last] = curve.value;
  // The middle was pulled up: the segment rises fast then flattens.
  expect(first.curve).toBeGreaterThan(0.2);
  expect(first.curve).toBeLessThanOrEqual(1);
  expect({ ...first, curve: undefined }).toEqual({ time: 0, value: 0, shape: "linear", curve: undefined });
  expect(last).toEqual({ time: 4, value: 2, shape: "hold" });
  expect(curve.valueAt(2)).toBeGreaterThan(1.3);
});

test("Alt-dragging anywhere on a segment bends it down, and a drag back to the middle leaves it straight", async () => {
  const { commit, curve, rect } = bendLane(ramp);
  // A quarter of the way along, 0.5 high, is on the straight segment; with Alt it bends instead of adding a point.
  const on = { x: rect.left + rect.width / 4, y: rect.top + rect.height * 0.75 };
  await pointer({ action: "down", ...on, alt: true });
  await pointer({ action: "move", x: on.x, y: on.y + rect.height * 0.15, alt: true });
  await pointer({ action: "up", alt: true });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(curve.value).toHaveLength(2);
  expect(curve.value[0].curve!).toBeLessThan(-0.2);
  commit.mockClear();
  // The diamond now sits lower; dragging it back to the straight middle (within a few pixels) leaves the segment straight, with no curve stored.
  const lowered = 2 * curveProgress(0.5, curve.value[0].curve);
  await pointer({ action: "down", x: rect.left + rect.width / 2, y: rect.bottom - (rect.height * lowered) / 2 });
  await pointer({ action: "move", x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 + 2 });
  await pointer({ action: "up" });
  expect(curve.value[0]).toEqual({ time: 0, value: 0, shape: "linear" });
});

test("Escape cancels a bend and double-clicking the diamond straightens the segment", async () => {
  const { commit, curve, graph, rect } = bendLane([
    { time: 0, value: 0, shape: "linear", curve: 0.5 },
    { time: 4, value: 2, shape: "hold" },
  ]);
  // The middle value of a 0 to 2 segment bent by 0.5 is 2 * 0.7827 of the 0 to 2 axis: the diamond sits 78% of the way up.
  const at = { x: rect.left + rect.width / 2, y: rect.bottom - rect.height * 0.7826540273556802 };
  await pointer({ action: "down", ...at });
  await pointer({ action: "move", x: at.x, y: at.y + rect.height * 0.3 });
  await userEvent.keyboard("{Escape}");
  await pointer({ action: "up" });
  expect(commit).not.toHaveBeenCalled();
  graph.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y }));
  expect(commit).toHaveBeenCalledTimes(1);
  expect(curve.value[0]).toEqual({ time: 0, value: 0, shape: "linear" });
});

test("moving a bent point keeps its bend, and the Bend input sets it from the keyboard", async () => {
  const { commit, curve, root, rect } = bendLane([
    { time: 1, value: 0.5, shape: "linear", curve: 0.4 },
    { time: 3, value: 1.5, shape: "hold" },
  ]);
  await pointer({ action: "down", x: rect.left + rect.width / 4, y: rect.bottom - rect.height * 0.25 });
  await pointer({ action: "move", x: rect.left + rect.width * 0.3, y: rect.bottom - rect.height * 0.3 });
  await pointer({ action: "up" });
  expect(commit).toHaveBeenCalledTimes(1);
  expect(curve.value[0].curve).toBe(0.4);
  const input = root.querySelector<HTMLInputElement>('[aria-label="Bend"]')!;
  expect(input.value).toBe("0.4");
  expect(input.disabled).toBe(false);
  input.value = "-0.6";
  input.dispatchEvent(new Event("change", { bubbles: true }));
  expect(commit).toHaveBeenCalledTimes(2);
  expect(curve.value[0].curve).toBe(-0.6);
  // A held point has no bend to set.
  const shape = root.querySelector<HTMLSelectElement>('[aria-label="Shape"]')!;
  shape.value = "hold";
  shape.dispatchEvent(new Event("change", { bubbles: true }));
  expect(curve.value[0]).toMatchObject({ shape: "hold" });
  expect(curve.value[0].curve).toBeUndefined();
});
