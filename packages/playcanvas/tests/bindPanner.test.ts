import { describe, test, expect, beforeAll, afterAll, vi } from "vitest";
import * as pc from "playcanvas";
import { bindPanner } from "../src";

function makeApp(): pc.Application {
  const canvas = document.createElement("canvas");
  return new pc.Application(canvas, {});
}

function makePanner(ctx: AudioContext): PannerNode {
  return ctx.createPanner();
}

describe("bindPanner", () => {
  let app: pc.Application;
  let ctx: AudioContext;

  beforeAll(() => {
    app = makeApp();
    ctx = new AudioContext();
  });

  afterAll(() => {
    app.destroy();
  });

  test("writes the entity's world position to the panner on the first frame", () => {
    const entity = new pc.Entity("emitter");
    entity.setPosition(3, -4, 5);
    app.root.addChild(entity);
    const panner = makePanner(ctx);

    const dispose = bindPanner(app, entity, panner);
    // bindPanner syncs once eagerly — no app.fire needed for the initial write.
    expect(panner.positionX.value).toBeCloseTo(3);
    expect(panner.positionY.value).toBeCloseTo(-4);
    expect(panner.positionZ.value).toBeCloseTo(5);
    dispose();
  });

  test("writes the entity's -Z forward as the panner orientation", () => {
    const entity = new pc.Entity("emitter");
    app.root.addChild(entity);
    const panner = makePanner(ctx);

    const dispose = bindPanner(app, entity, panner);
    // Default entity faces -Z.
    expect(panner.orientationX.value).toBeCloseTo(0);
    expect(panner.orientationY.value).toBeCloseTo(0);
    expect(panner.orientationZ.value).toBeCloseTo(-1);
    dispose();
  });

  test("re-syncs on each update event as the entity moves", () => {
    const entity = new pc.Entity("emitter");
    app.root.addChild(entity);
    const panner = makePanner(ctx);

    // Instant writes, so `.value` shows the new place at once on a running context.
    const dispose = bindPanner(app, entity, panner, { smoothing: 0 });
    entity.setPosition(1, 2, 3);
    app.fire("update", 0.016);
    expect(panner.positionX.value).toBeCloseTo(1);
    expect(panner.positionY.value).toBeCloseTo(2);
    expect(panner.positionZ.value).toBeCloseTo(3);
    dispose();
  });

  test("composes parent transforms into the panner's world position", () => {
    const parent = new pc.Entity("parent");
    parent.setPosition(10, 0, 0);
    const child = new pc.Entity("child");
    child.setLocalPosition(0, 0, 5);
    parent.addChild(child);
    app.root.addChild(parent);
    const panner = makePanner(ctx);

    const dispose = bindPanner(app, child, panner);
    expect(panner.positionX.value).toBeCloseTo(10);
    expect(panner.positionZ.value).toBeCloseTo(5);
    dispose();
  });

  test("disposer unhooks the update listener — no more sync after dispose", () => {
    const entity = new pc.Entity("emitter");
    app.root.addChild(entity);
    const panner = makePanner(ctx);

    const dispose = bindPanner(app, entity, panner);
    dispose();
    entity.setPosition(99, 99, 99);
    app.fire("update", 0.016);
    expect(panner.positionX.value).not.toBeCloseTo(99);
  });

  test("does not own the panner — dispose never disconnects it", () => {
    const entity = new pc.Entity("emitter");
    app.root.addChild(entity);
    const panner = makePanner(ctx);
    let disconnected = false;
    const originalDisconnect = panner.disconnect.bind(panner);
    panner.disconnect = ((...args: unknown[]) => {
      disconnected = true;
      return (originalDisconnect as (...a: unknown[]) => void)(...args);
    }) as typeof panner.disconnect;

    const dispose = bindPanner(app, entity, panner);
    dispose();
    expect(disconnected).toBe(false);
  });
});

describe("bindPanner writes", () => {
  let app: pc.Application;

  beforeAll(() => {
    app = makeApp();
  });

  afterAll(() => {
    app.destroy();
  });

  function setup(options?: { smoothing?: number }, ctx = new AudioContext()) {
    const entity = new pc.Entity("emitter");
    app.root.addChild(entity);
    const panner = ctx.createPanner();
    const glides = vi.spyOn(panner.positionX, "setTargetAtTime");
    const jumps = vi.spyOn(panner.positionX, "cancelScheduledValues");
    const binding = bindPanner(app, entity, panner, options);
    return { ctx, entity, panner, glides, jumps, binding };
  }

  async function running(): Promise<AudioContext> {
    const ctx = new AudioContext();
    await ctx.resume();
    return ctx;
  }

  async function waitAudioTime(ctx: AudioContext, seconds: number) {
    const start = ctx.currentTime;
    // Wait on the audio clock, not the wall clock: a loaded machine renders audio late.
    while (ctx.currentTime - start < seconds) await new Promise((r) => setTimeout(r, 20));
  }

  test("updates with no move write nothing", () => {
    const { glides, jumps, entity, binding } = setup();
    // The call itself wrote once.
    expect(glides.mock.calls.length + jumps.mock.calls.length).toBe(1);
    app.fire("update", 0.016);
    app.fire("update", 0.016);
    expect(glides.mock.calls.length + jumps.mock.calls.length).toBe(1);
    entity.setPosition(1, 0, 0);
    app.fire("update", 0.016);
    expect(glides.mock.calls.length + jumps.mock.calls.length).toBe(2);
    binding();
  });

  test("a move on a running context glides; the eager write and snap() jump", async () => {
    const ctx = await running();
    const { entity, panner, glides, jumps, binding } = setup({ smoothing: 0.05 }, ctx);
    expect(jumps).toHaveBeenCalledTimes(1);
    expect(glides).not.toHaveBeenCalled();

    entity.setPosition(4, 0, 0);
    app.fire("update", 0.016);
    expect(glides).toHaveBeenCalledWith(4, expect.any(Number), 0.05);
    expect(panner.positionX.value).not.toBeCloseTo(4);

    entity.setPosition(-6, 0, 0);
    binding.snap();
    app.fire("update", 0.016);
    expect(jumps).toHaveBeenCalledTimes(2);
    expect(panner.positionX.value).toBeCloseTo(-6);
    binding();
    await ctx.close();
  });

  test("a turn glides the orientation too", async () => {
    const ctx = await running();
    const { entity, panner, binding } = setup({ smoothing: 0.05 }, ctx);
    const turn = vi.spyOn(panner.orientationX, "setTargetAtTime");
    entity.setEulerAngles(0, 90, 0);
    app.fire("update", 0.016);
    expect(turn).toHaveBeenCalledTimes(1);
    binding();
    await ctx.close();
  });

  test("smoothing 0 writes instantly", async () => {
    const ctx = await running();
    const { entity, panner, binding } = setup({ smoothing: 0 }, ctx);
    entity.setPosition(2, 0, 0);
    app.fire("update", 0.016);
    expect(panner.positionX.value).toBeCloseTo(2);
    binding();
    await ctx.close();
  });

  test("a context that is not running gets instant writes", () => {
    const ctx = new OfflineAudioContext(1, 4800, 48000);
    const entity = new pc.Entity("emitter");
    app.root.addChild(entity);
    const panner = ctx.createPanner();
    const binding = bindPanner(app, entity, panner, { smoothing: 0.01 });
    entity.setPosition(1, 0, 0);
    app.fire("update", 0.016);
    expect(panner.positionX.value).toBeCloseTo(1);
    binding();
  });

  test("a binding that has not synced for a while jumps instead of gliding from its old place", async () => {
    const ctx = await running();
    const { entity, panner, binding } = setup({ smoothing: 0.5 }, ctx);
    await waitAudioTime(ctx, 0.3);
    entity.setPosition(9, 0, 0);
    app.fire("update", 0.016);
    expect(panner.positionX.value).toBeCloseTo(9);
    binding();
    await ctx.close();
  });

  test("smoothing is validated and can be changed later", () => {
    const entity = new pc.Entity("emitter");
    app.root.addChild(entity);
    const panner = new AudioContext().createPanner();
    expect(() => bindPanner(app, entity, panner, { smoothing: -1 })).toThrow(RangeError);
    expect(() => bindPanner(app, entity, panner, { smoothing: Number.NaN })).toThrow(RangeError);
    const binding = bindPanner(app, entity, panner);
    expect(binding.smoothing).toBe(0.02);
    binding.smoothing = 0.1;
    expect(binding.smoothing).toBe(0.1);
    expect(() => {
      binding.smoothing = Infinity;
    }).toThrow(RangeError);
    expect(() => {
      binding.smoothing = -0.5;
    }).toThrow(RangeError);
    expect(binding.smoothing).toBe(0.1);
    binding();
  });

  test("the returned value works as a plain disposer", async () => {
    const ctx = await running();
    const { entity, panner, binding } = setup({ smoothing: 0 }, ctx);
    const off: () => void = binding;
    off();
    off();
    entity.setPosition(50, 0, 0);
    app.fire("update", 0.016);
    expect(panner.positionX.value).not.toBeCloseTo(50);
    await ctx.close();
  });
});
