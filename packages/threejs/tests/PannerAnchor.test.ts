import { describe, test, expect, vi } from "vitest";
import * as THREE from "three";
import { PannerAnchor } from "../src";

function makePanner(): PannerNode {
  const ctx = new AudioContext();
  return ctx.createPanner();
}

describe("PannerAnchor", () => {
  test("is an Object3D and holds the passed-in panner", () => {
    const panner = makePanner();
    const anchor = new PannerAnchor(panner);
    expect(anchor).toBeInstanceOf(THREE.Object3D);
    expect(anchor.panner).toBe(panner);
  });

  test("updateMatrixWorld syncs world position to the panner", () => {
    const panner = makePanner();
    const anchor = new PannerAnchor(panner);
    anchor.position.set(3, -4, 5);
    anchor.updateMatrixWorld(true);
    expect(panner.positionX.value).toBeCloseTo(3);
    expect(panner.positionY.value).toBeCloseTo(-4);
    expect(panner.positionZ.value).toBeCloseTo(5);
  });

  test("updateMatrixWorld syncs +Z forward orientation to the panner", () => {
    const panner = makePanner();
    const anchor = new PannerAnchor(panner);
    anchor.updateMatrixWorld(true);
    expect(panner.orientationX.value).toBeCloseTo(0);
    expect(panner.orientationY.value).toBeCloseTo(0);
    expect(panner.orientationZ.value).toBeCloseTo(1);
  });

  test("parent transform composes into the panner's world position", () => {
    const panner = makePanner();
    const anchor = new PannerAnchor(panner);
    const parent = new THREE.Object3D();
    parent.position.set(10, 0, 0);
    parent.add(anchor);
    anchor.position.set(0, 0, 5);
    parent.updateMatrixWorld(true);
    expect(panner.positionX.value).toBeCloseTo(10);
    expect(panner.positionZ.value).toBeCloseTo(5);
  });

  test("reparenting updates panner position on next updateMatrixWorld", () => {
    const panner = makePanner();
    // Instant writes, so `.value` shows the new place at once on this running context.
    const anchor = new PannerAnchor(panner, { smoothing: 0 });
    const a = new THREE.Object3D();
    a.position.set(1, 0, 0);
    const b = new THREE.Object3D();
    b.position.set(-5, 0, 0);
    a.add(anchor);
    a.updateMatrixWorld(true);
    expect(panner.positionX.value).toBeCloseTo(1);
    a.remove(anchor);
    b.add(anchor);
    b.updateMatrixWorld(true);
    expect(panner.positionX.value).toBeCloseTo(-5);
  });

  test("removing the anchor from a parent does not disconnect the panner", () => {
    const panner = makePanner();
    const disconnectSpy = vi.spyOn(panner, "disconnect");
    const anchor = new PannerAnchor(panner);
    const parent = new THREE.Object3D();
    parent.add(anchor);
    parent.remove(anchor);
    expect(disconnectSpy).not.toHaveBeenCalled();
    disconnectSpy.mockRestore();
  });
});

describe("PannerAnchor writes", () => {
  function counting(panner: PannerNode) {
    const glides = vi.spyOn(panner.positionX, "setTargetAtTime");
    const jumps = vi.spyOn(panner.positionX, "cancelScheduledValues");
    return { glides, jumps };
  }

  test("a second update with an unchanged pose writes nothing", () => {
    const panner = makePanner();
    const anchor = new PannerAnchor(panner);
    const { glides, jumps } = counting(panner);
    anchor.position.set(1, 2, 3);
    anchor.updateMatrixWorld(true);
    anchor.updateMatrixWorld(true);
    anchor.updateMatrixWorld(true);
    expect(glides.mock.calls.length + jumps.mock.calls.length).toBe(1);
  });

  test("a move on a running context glides; the first write and snap() jump", async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const panner = ctx.createPanner();
    const anchor = new PannerAnchor(panner, { smoothing: 0.05 });
    const { glides, jumps } = counting(panner);
    anchor.updateMatrixWorld(true);
    expect(jumps).toHaveBeenCalledTimes(1);
    expect(panner.positionX.value).toBeCloseTo(0);

    anchor.position.x = 4;
    anchor.updateMatrixWorld(true);
    expect(glides).toHaveBeenCalledWith(4, expect.any(Number), 0.05);

    anchor.position.x = -6;
    anchor.snap();
    anchor.updateMatrixWorld(true);
    expect(jumps).toHaveBeenCalledTimes(2);
    expect(panner.positionX.value).toBeCloseTo(-6);
    await ctx.close();
  });

  test("smoothing 0 writes instantly", async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const panner = ctx.createPanner();
    const anchor = new PannerAnchor(panner, { smoothing: 0 });
    anchor.updateMatrixWorld(true);
    anchor.position.x = 2;
    anchor.updateMatrixWorld(true);
    expect(panner.positionX.value).toBeCloseTo(2);
    await ctx.close();
  });

  test("a context that is not running gets instant writes", () => {
    const ctx = new OfflineAudioContext(1, 4800, 48000);
    const panner = ctx.createPanner();
    const anchor = new PannerAnchor(panner, { smoothing: 0.01 });
    anchor.updateMatrixWorld(true);
    anchor.position.x = 1;
    anchor.updateMatrixWorld(true);
    expect(panner.positionX.value).toBeCloseTo(1);
  });

  test("an anchor that has not synced for a while jumps instead of gliding from its old place", async () => {
    const ctx = new AudioContext();
    await ctx.resume();
    const panner = ctx.createPanner();
    const anchor = new PannerAnchor(panner, { smoothing: 0.5 });
    anchor.updateMatrixWorld(true);
    // Wait on the audio clock, not the wall clock: a loaded machine renders audio late.
    const start = ctx.currentTime;
    while (ctx.currentTime - start < 0.3) await new Promise((r) => setTimeout(r, 20));
    anchor.position.x = 9;
    anchor.updateMatrixWorld(true);
    expect(panner.positionX.value).toBeCloseTo(9);
    await ctx.close();
  });

  test("rejects a negative or non-finite smoothing", () => {
    const panner = makePanner();
    expect(() => new PannerAnchor(panner, { smoothing: -1 })).toThrow(RangeError);
    const anchor = new PannerAnchor(panner);
    expect(() => {
      anchor.smoothing = Number.NaN;
    }).toThrow(RangeError);
  });
});
