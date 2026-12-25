import * as pc from "playcanvas";
import { colors, type Beat } from "./engine";
import { point, type Scene } from "./views";

export function playground(canvas: HTMLCanvasElement, beat: Beat): Scene {
  const app = new pc.Application(canvas, { graphicsDeviceOptions: { alpha: true, antialias: true } });
  const camera = new pc.Entity("camera");
  camera.addComponent("camera", { projection: pc.PROJECTION_ORTHOGRAPHIC, orthoHeight: 22.5, clearColor: new pc.Color(0, 0, 0, 0) });
  camera.setPosition(0, 0, 80);
  app.root.addChild(camera);
  const light = new pc.Entity("sun");
  light.addComponent("light", { type: "directional", intensity: 1.3 });
  light.setEulerAngles(-45, -30, 0);
  app.root.addChild(light);
  app.scene.ambientLight = new pc.Color(0.71, 0.74, 0.81);
  function material(color: string) {
    const m = new pc.StandardMaterial();
    m.diffuse = new pc.Color().fromString(color);
    m.gloss = 0.34;
    m.update();
    return m;
  }
  const paint = colors.map(material),
    ivory = material("#fffbdf"),
    ink = material("#392f44"),
    shadow = material("#779c9a");
  function shape(
    type: "sphere" | "box" | "cylinder",
    m: pc.StandardMaterial,
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    parent = app.root,
  ) {
    const obj = new pc.Entity(type);
    obj.addComponent("render", { type, material: m });
    obj.setLocalScale(w, h, d);
    obj.setLocalPosition(x, y, z);
    parent.addChild(obj);
    return obj;
  }
  const toys = Array.from({ length: 64 }, (_, i) => {
    const v = i >> 4,
      [x, y] = point(3, v, i % 16),
      a = x - 50,
      b = 22.5 - y * 0.45;
    const seat = shape("cylinder", paint[v], a, b - 1.4, 0, 4.85, 1.45, 4.85);
    seat.setEulerAngles(24, 0, 0);
    const shade = shape("sphere", shadow, a, b - 1, 1, 3.2, 0.96, 0.5);
    const toy = new pc.Entity("jumper");
    app.root.addChild(toy);
    shape("sphere", paint[v], 0, 0, 0, 4, 4, 4, toy);
    for (const sign of [-1, 1]) {
      shape("sphere", ink, 0.65 * sign, 0.18, 1.9, 0.34, 0.56, 0.29, toy);
      shape("sphere", paint[v], 1.18 * sign, 1.4, 0, 1.07, 1.55, 1, toy);
    }
    return { a, b, seat, toy, shade };
  });
  function draw() {
    const phase = beat.phase;
    toys.forEach(({ toy, a, b, seat, shade }, i) => {
      const on = beat.active(i);
      const t = (phase - (i % 16) + 16) % 16;
      const lift = t < 2 ? t * (2 - t) : 0;
      const bounce = on ? lift * 3.6 : 0;
      toy.enabled = on;
      shade.enabled = on;
      toy.setPosition(a, b + 0.75 + bounce, 4);
      toy.setLocalScale(1, 1 - 0.18 * Math.max(0, 1 - t * 5), 1);
      shade.setLocalScale(3.2 - lift, 0.9, 0.5);
      seat.render!.material = on || t < 1 ? paint[i >> 4] : ivory;
    });
  }
  app.on("update", draw);
  app.start();
  return {
    render() {
      const width = Math.round(canvas.clientWidth * Math.min(devicePixelRatio, 2));
      if (canvas.width !== width) app.graphicsDevice.setResolution(width, Math.round(width * 0.45));
    },
    destroy() {
      app.off("update", draw);
      app.destroy();
      for (const m of [...paint, ivory, ink, shadow]) m.destroy();
    },
  };
}
