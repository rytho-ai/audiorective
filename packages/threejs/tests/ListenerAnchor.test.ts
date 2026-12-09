import { describe, test, expect } from "vitest";
import * as THREE from "three";
import { AudioEngine } from "@audiorective/core";
import { ListenerAnchor } from "../src";

describe("ListenerAnchor", () => {
  test("drives the engine's listener from its world pose (-Z forward, +Y up)", () => {
    const engine = new AudioEngine();
    const anchor = new ListenerAnchor({ core: engine });
    expect(anchor.listener).toBe(engine.context.listener);
    const head = new THREE.Object3D();
    head.position.set(1, 1.6, 3);
    head.rotation.y = Math.PI / 2; // turned left: -Z forward becomes -X
    head.add(anchor);
    head.updateMatrixWorld(true);
    const l = engine.context.listener;
    expect(l.positionX.value).toBeCloseTo(1);
    expect(l.positionY.value).toBeCloseTo(1.6);
    expect(l.positionZ.value).toBeCloseTo(3);
    expect(l.forwardX.value).toBeCloseTo(-1);
    expect(l.forwardZ.value).toBeCloseTo(0);
    expect(l.upY.value).toBeCloseTo(1);
    engine.dispose();
  });

  test("follows its parent, not a camera elsewhere", () => {
    const engine = new AudioEngine();
    const anchor = new ListenerAnchor(engine);
    const visitor = new THREE.Object3D();
    visitor.position.set(-2, 0, 0.5);
    visitor.add(anchor);
    const camera = new THREE.PerspectiveCamera();
    camera.position.set(0, 20, 0);
    const scene = new THREE.Scene();
    scene.add(visitor, camera);
    scene.updateMatrixWorld(true);
    expect(engine.context.listener.positionX.value).toBeCloseTo(-2);
    expect(engine.context.listener.positionY.value).toBeCloseTo(0);
    engine.dispose();
  });

  test("snap() jumps on a running context", async () => {
    const engine = new AudioEngine();
    await engine.resume();
    const anchor = new ListenerAnchor(engine, { smoothing: 0.5 });
    anchor.updateMatrixWorld(true);
    anchor.position.x = 7;
    anchor.snap();
    anchor.updateMatrixWorld(true);
    expect(engine.context.listener.positionX.value).toBeCloseTo(7);
    engine.dispose();
  });
});

describe("defaults", () => {
  test("a ListenerAnchor glides over 0.01 s and a PannerAnchor over 0.02 s unless told otherwise", async () => {
    const { PannerAnchor } = await import("../src");
    const engine = new AudioEngine();
    expect(new ListenerAnchor(engine).smoothing).toBe(0.01);
    expect(new PannerAnchor(engine.context.createPanner()).smoothing).toBe(0.02);
    engine.dispose();
  });
});
