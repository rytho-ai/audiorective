import { describe, test, expect, beforeEach, afterEach, vi } from "vitest";
import { WorkerTickSource } from "@audiorective/clock";
import { DrumMachine } from "../../src/demos/sequencer/audio/DrumMachine";
import { createDrumKit } from "../../src/demos/sequencer/audio/drumKit";
import { PATTERN_PRESETS, SOFT_VELOCITY } from "../../src/demos/sequencer/audio/presets";

function harness(ctx: AudioContext, bpm = 120) {
  let now = 0;
  Object.defineProperty(ctx, "currentTime", { get: () => now, configurable: true });
  let tick: (() => void) | undefined;
  vi.spyOn(WorkerTickSource.prototype, "start").mockImplementation((onTick: () => void) => {
    tick = onTick;
  });
  vi.spyOn(WorkerTickSource.prototype, "stop").mockImplementation(() => {});
  const machine = new DrumMachine({ audioContext: ctx, kit: createDrumKit(ctx), bpm });
  const spies = new Map(machine.tracks.map((t) => [t.id, vi.spyOn(t.sampler, "trigger")]));
  return {
    machine,
    /** Run the first bar (2s at 120 BPM). */
    runBar() {
      machine.play();
      for (let t = 0; t <= 1.85; t += 0.05) {
        now = t;
        tick?.();
      }
    },
    calls: (id: "kick" | "snare" | "hat" | "clap") => spies.get(id)!.mock.calls.map((c) => c[0]!),
  };
}

describe("sequencer play — velocity, swing, presets", () => {
  let ctx: AudioContext;
  beforeEach(async () => {
    ctx = new AudioContext();
    await ctx.resume();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    void ctx.close();
  });

  test("cycleStep goes off -> full -> soft -> off", () => {
    const h = harness(ctx);
    const clap = h.machine.tracks.find((t) => t.id === "clap")!;
    h.machine.cycleStep("clap", 3);
    expect([clap.pattern.value[3], clap.velocity.value[3]]).toEqual([true, 1]);
    h.machine.cycleStep("clap", 3);
    expect([clap.pattern.value[3], clap.velocity.value[3]]).toEqual([true, SOFT_VELOCITY]);
    h.machine.cycleStep("clap", 3);
    expect([clap.pattern.value[3], clap.velocity.value[3]]).toEqual([false, 1]);
    h.machine.dispose();
  });

  test("velocity reaches the scheduled trigger", () => {
    const h = harness(ctx);
    h.machine.cycleStep("kick", 4); // kick step 4 is on at full -> soft
    h.runBar();
    const kick = h.calls("kick");
    expect(kick.map((c) => c.velocity)).toEqual([1, SOFT_VELOCITY, 1, 1]);
    expect(SOFT_VELOCITY).toBeLessThan(0.6);
    h.machine.dispose();
  });

  test("swing delays odd sixteenths by swing x a sixteenth, leaves even ones", () => {
    const h = harness(ctx, 120);
    h.machine.swing.value = 0.5;
    h.machine.loadPreset(PATTERN_PRESETS.find((p) => p.id === "break")!); // has hats on 1 and 9 (soft)
    h.runBar();
    const sixteenth = 60 / 120 / 4;
    const whens = h.calls("hat").map((c) => c.when!);
    const offsets = whens.map((w) => w / sixteenth - Math.floor(w / sixteenth + 1e-6));
    // hats on steps 0,1,2,... : odd steps carry a 0.5-sixteenth delay
    expect(whens[0]).toBeCloseTo(0, 6);
    expect(whens[1]).toBeCloseTo(1 * sixteenth + 0.5 * sixteenth, 6);
    expect(whens[2]).toBeCloseTo(2 * sixteenth, 6);
    expect(offsets[1]).toBeCloseTo(0.5, 5);
    h.machine.dispose();
  });

  test("swing 0 is exactly the grid", () => {
    const h = harness(ctx, 120);
    h.machine.loadPreset(PATTERN_PRESETS.find((p) => p.id === "break")!);
    h.runBar();
    expect(h.calls("hat")[1]!.when).toBeCloseTo(60 / 120 / 4, 9);
    h.machine.dispose();
  });

  test("presets load the expected pattern and report as current until edited", () => {
    const h = harness(ctx);
    const m = h.machine;
    const get = (id: string) => m.tracks.find((t) => t.id === id)!;
    const on = (id: string) => get(id).pattern.value.flatMap((v, i) => (v ? [i] : []));

    m.loadPreset(PATTERN_PRESETS.find((p) => p.id === "half")!);
    expect(on("kick")).toEqual([0, 10]);
    expect(on("snare")).toEqual([8]);
    expect(on("clap")).toEqual([8]);
    expect(get("kick").velocity.value[10]).toBe(SOFT_VELOCITY);
    expect(m.currentPresetId).toBe("half");

    m.toggleStep("hat", 1);
    expect(m.currentPresetId).toBeNull();

    m.loadPreset(PATTERN_PRESETS.find((p) => p.id === "clear")!);
    expect(m.tracks.every((t) => !t.pattern.value.some(Boolean))).toBe(true);
    expect(m.currentPresetId).toBe("clear");

    m.loadPreset(PATTERN_PRESETS.find((p) => p.id === "four")!);
    expect(on("kick")).toEqual([0, 4, 8, 12]);
    expect(m.currentPresetId).toBe("four");
    m.dispose();
  });

  test("the default pattern matches Four on the floor", () => {
    const h = harness(ctx);
    expect(h.machine.currentPresetId).toBe("four");
    h.machine.dispose();
  });
});
