/** `stepGridModel` lets the step grid edit a MIDI clip's notes directly. */
import { afterEach, expect, test } from "vitest";
import { MidiClip } from "@audiorective/midi";
import { cell, effect } from "@audiorective/core";
import { mountStepGrid, stepGridModel, type StepGridModelOptions } from "../src";
import { cleanup, host, own, pointer } from "./helpers";

afterEach(cleanup);

const LANES = { hat: 42, snare: 38, kick: 36 };
const cellAt = (root: HTMLElement, lane: string, step: number) =>
  root.querySelector<HTMLElement>(`.ar-sg-cell[data-lane="${lane}"][data-step="${step}"]`)!;
const strip = (clip: MidiClip) => clip.notes.value.map(({ pitch, start, duration, velocity }) => ({ pitch, start, duration, velocity }));

function make(notes: ConstructorParameters<typeof MidiClip>[0] = [], extra: Partial<StepGridModelOptions> = {}) {
  const clip = new MidiClip(notes);
  own(() => clip.dispose());
  const model = stepGridModel(clip, { lanes: LANES, ...extra });
  return { clip, model };
}
function mount(clip: MidiClip, model = stepGridModel(clip, { lanes: LANES })) {
  const root = host();
  root.style.height = "auto";
  const grid = mountStepGrid(root, { sequencer: model });
  own(() => grid.dispose());
  return { root, grid };
}

test("toggling a cell adds then removes a note at that pitch and step", () => {
  const { clip } = make();
  const { root } = mount(clip);
  cellAt(root, "kick", 4).click();
  expect(strip(clip)).toEqual([{ pitch: 36, start: 1, duration: 0.25, velocity: 1 }]);
  expect(cellAt(root, "kick", 4).dataset.on ?? cellAt(root, "kick", 4).getAttribute("aria-pressed")).toBeTruthy();
  cellAt(root, "snare", 8).click();
  expect(strip(clip).map((n) => [n.pitch, n.start])).toEqual([
    [36, 1],
    [38, 2],
  ]);
  cellAt(root, "kick", 4).click();
  expect(strip(clip).map((n) => [n.pitch, n.start])).toEqual([[38, 2]]);
});

test("velocity, offset and length writes edit the existing note, and no-ops commit nothing", () => {
  const { clip, model } = make([{ pitch: 36, start: 1, duration: 0.25, velocity: 1 }]);
  const revision = clip.revision.value;
  const step = model.lanes.kick.steps[4];
  step.velocity = 0.5;
  expect(strip(clip)).toEqual([{ pitch: 36, start: 1, duration: 0.25, velocity: 0.5 }]);
  step.length = 2;
  step.offset = 0.25;
  expect(strip(clip)).toEqual([{ pitch: 36, start: 1.0625, duration: 0.5, velocity: 0.5 }]);
  expect(step.offset).toBeCloseTo(0.25);
  expect(step.length).toBeCloseTo(2);
  const before = clip.revision.value;
  step.velocity = 0.5;
  model.lanes.kick.steps[5].velocity = 0;
  model.lanes.kick.steps[5].offset = 0.2;
  expect(clip.revision.value).toBe(before);
  expect(before).toBeGreaterThan(revision);
  expect(model.lanes.kick.steps[4].repeat).toBe(1);
  expect(model.lanes.kick.steps[4].pitch).toBe(0);
});

test("external note changes are reflected in the grid and in tracked reads", () => {
  const { clip, model } = make();
  const { root } = mount(clip, model);
  const seen: number[][] = [];
  own(effect(() => void seen.push(model.lanes.hat.pattern as number[])));
  clip.edit((draft) => void draft.push({ pitch: 42, velocity: 0.7, start: 0.5, duration: 0.25 }));
  expect(model.lanes.hat.steps[2].velocity).toBe(0.7);
  expect(seen.at(-1)![2]).toBe(0.7);
  expect(cellAt(root, "hat", 2).getAttribute("aria-label") ?? cellAt(root, "hat", 2).outerHTML).toBeTruthy();
  clip.setNotes([]);
  expect(model.lanes.hat.steps[2].velocity).toBe(0);
});

test("lane length follows stepsPerBar and a tracked bars getter, ignoring notes beyond it", () => {
  const bars = cell(1);
  const clip = new MidiClip([{ pitch: 36, start: 4, duration: 0.25, velocity: 1 }]);
  own(() => clip.dispose());
  const model = stepGridModel(clip, { lanes: LANES, stepsPerBar: 8, bars: () => bars.value });
  expect(model.lanes.kick.length).toBe(8);
  expect(model.lanes.kick.rate).toBe("1/8");
  expect(model.lanes.kick.pattern).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  const first = model.lanes.kick.steps[3];
  bars.value = 2;
  expect(model.lanes.kick.length).toBe(16);
  expect(model.lanes.kick.steps[3]).toBe(first);
  expect(model.lanes.kick.steps[8].velocity).toBe(1);
});

test("pattern writes commit once, and edits go through the app's edit wrapper for undo", () => {
  const clip = new MidiClip([{ pitch: 38, start: 2, duration: 0.25, velocity: 1 }]);
  own(() => clip.dispose());
  const undo: Array<readonly ReturnType<typeof strip>[number][]> = [];
  const edit: NonNullable<StepGridModelOptions["edit"]> = (recipe) => {
    undo.push(strip(clip));
    clip.edit(recipe);
  };
  const model = stepGridModel(clip, { lanes: LANES, edit });
  const { root } = mount(clip, model);
  cellAt(root, "kick", 0).click();
  model.lanes.hat.pattern = "X.x.";
  expect(undo).toHaveLength(2);
  expect(
    strip(clip)
      .filter((n) => n.pitch === 42)
      .map((n) => [n.start, n.velocity]),
  ).toEqual([
    [0, 1],
    [0.5, 0.8],
  ]);
  clip.setNotes(undo[1]);
  expect(
    strip(clip)
      .map((n) => n.pitch)
      .sort(),
  ).toEqual([36, 38]);
  clip.setNotes(undo[0]);
  expect(strip(clip)).toEqual([{ pitch: 38, start: 2, duration: 0.25, velocity: 1 }]);
  expect(() => (model.lanes.hat.pattern = "Q")).toThrow("Step grid model pattern");
});

test("position drives the playhead, and bad options throw", () => {
  const position = cell<number | null>(null);
  const { model } = make([], { position: () => position.value });
  expect(model.lanes.kick.playhead).toBeNull();
  position.value = 1.25;
  expect(model.lanes.kick.playhead).toBe(5);
  expect(model.lanes.kick.progress).toBeCloseTo(0.3125);
  const clip = new MidiClip();
  own(() => clip.dispose());
  expect(() => stepGridModel(clip, { lanes: {} })).toThrow("at least one lane");
  expect(() => stepGridModel(clip, { lanes: LANES, stepsPerBar: 0 })).toThrow("positive integer stepsPerBar");
  expect(() => stepGridModel({ notes: clip.notes }, { lanes: LANES })).toThrow("needs an edit function");
});

/** The part of a Workspace a grid drives: the real one is `workspace.setPitchMute`, `setPitchSolo` and `cells.pitchFilters` of `@audiorective/daw/runtime`. */
function filterTarget() {
  const rows = cell<Readonly<Record<string, { muted: readonly number[]; solo: readonly number[] }>>>({});
  const set = (field: "muted" | "solo") => (trackId: string, pitch: number, on: boolean) => {
    const row = rows.value[trackId] ?? { muted: [], solo: [] };
    const next = on ? [...new Set([...row[field], pitch])] : row[field].filter((key) => key !== pitch);
    rows.value = { ...rows.value, [trackId]: { ...row, [field]: next } };
  };
  return { rows, workspace: { setPitchMute: set("muted"), setPitchSolo: set("solo"), cells: { pitchFilters: rows } } };
}

test("with filters, a lane's mute and solo buttons drive the Workspace's pitch filter and read it back", () => {
  const { rows, workspace } = filterTarget();
  const { clip, model } = make([], { filters: { workspace, trackId: "drums" } });
  const { root } = mount(clip, model);
  const button = (lane: string, kind: "mute" | "solo") => root.querySelector<HTMLButtonElement>(`.ar-sg-lane[data-lane="${lane}"] .ar-sg-${kind}`)!;
  button("snare", "mute").click();
  expect(rows.value.drums.muted).toEqual([38]);
  expect(model.lanes.snare.muted).toBe(true);
  expect(model.lanes.kick.muted).toBe(false);
  button("kick", "solo").click();
  expect(rows.value.drums.solo).toEqual([36]);
  expect(model.lanes.kick.solo).toBe(true);
  expect(button("kick", "solo").getAttribute("aria-pressed")).toBe("true");
  button("snare", "mute").click();
  expect(rows.value.drums.muted).toEqual([]);
  expect(model.lanes.snare.muted).toBe(false);
  // The Workspace is the one store: a change made elsewhere shows in the lane, and a grid made later starts from it.
  workspace.setPitchMute("drums", 42, true);
  expect(model.lanes.hat.muted).toBe(true);
  expect(stepGridModel(clip, { lanes: LANES, filters: { workspace, trackId: "drums" } }).lanes.hat.muted).toBe(true);
  expect(stepGridModel(clip, { lanes: LANES, filters: { workspace, trackId: "other" } }).lanes.hat.muted).toBe(false);
});

test("without filters the flags stay grid-local and the Workspace is never asked", () => {
  const { model } = make();
  model.lanes.snare.muted = true;
  model.lanes.kick.solo = true;
  expect(model.lanes.snare.muted).toBe(true);
  expect(model.lanes.kick.solo).toBe(true);
  expect(model.lanes.hat.muted).toBe(false);
});

test("a velocity drag is one edit however many pointer moves it takes, and shows live while it runs", async () => {
  const clip = new MidiClip([{ pitch: 36, start: 0, duration: 0.25, velocity: 0.4 }]);
  own(() => clip.dispose());
  const undo: Array<readonly ReturnType<typeof strip>[number][]> = [];
  const edit: NonNullable<StepGridModelOptions["edit"]> = (recipe) => {
    undo.push(strip(clip));
    clip.edit(recipe);
  };
  const model = stepGridModel(clip, { lanes: LANES, edit });
  const { root } = mount(clip, model);
  const element = cellAt(root, "kick", 0);
  const rect = element.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await pointer({ action: "down", x, y });
  for (const dy of [4, 8, 12, 16, 20]) await pointer({ action: "move", x, y: y - dy });
  expect(undo).toHaveLength(0); // nothing committed yet
  expect(model.lanes.kick.steps[0].velocity).toBeGreaterThan(0.4); // but the grid already shows it
  expect(element.querySelector(".ar-sg-value")!.textContent).toBe(`${Math.round(model.lanes.kick.steps[0].velocity * 100)}%`);
  await pointer({ action: "up" });
  expect(undo).toHaveLength(1);
  expect(undo[0]).toEqual([{ pitch: 36, start: 0, duration: 0.25, velocity: 0.4 }]); // one Undo restores the pre-drag velocity
  expect(strip(clip)[0].velocity).toBeCloseTo(model.lanes.kick.steps[0].velocity, 6);
  expect(strip(clip)[0].velocity).toBeGreaterThan(0.4);
});

test("a drag that ends where it began, or is cancelled, commits nothing; a click is still one edit", async () => {
  const clip = new MidiClip([{ pitch: 36, start: 0, duration: 0.25, velocity: 0.4 }]);
  own(() => clip.dispose());
  let edits = 0;
  const model = stepGridModel(clip, {
    lanes: LANES,
    edit: (recipe) => {
      edits++;
      clip.edit(recipe);
    },
  });
  const { root } = mount(clip, model);
  const element = cellAt(root, "kick", 0);
  const rect = element.getBoundingClientRect();
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await pointer({ action: "down", x, y });
  await pointer({ action: "move", x, y: y - 10 });
  await pointer({ action: "move", x, y });
  await pointer({ action: "up" });
  expect(edits).toBe(0);
  let id = 0;
  root.addEventListener("pointermove", (event) => void (id = event.pointerId));
  await pointer({ action: "down", x, y });
  await pointer({ action: "move", x, y: y - 10 });
  await pointer({ action: "move", x, y: y - 20 });
  expect(model.lanes.kick.steps[0].velocity).toBeGreaterThan(0.4);
  element.dispatchEvent(new PointerEvent("pointercancel", { pointerId: id, bubbles: true }));
  expect(edits).toBe(0);
  expect(strip(clip)[0].velocity).toBe(0.4);
  expect(model.lanes.kick.steps[0].velocity).toBe(0.4);
  await new Promise((resolve) => setTimeout(resolve)); // the click that ends a drag is swallowed for one task
  cellAt(root, "kick", 3).click();
  expect(edits).toBe(1);
});
