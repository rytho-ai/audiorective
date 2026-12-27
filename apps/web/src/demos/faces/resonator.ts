import * as pc from "playcanvas";
import { colors, type Beat } from "./engine";
import { point, resolution, width, height, type Scene } from "./views";

// A bank of suspended metal reeds. Every slit is an editable step.
// Only the end caps move, so an edit always lands on its visible slit.
export function resonator(canvas: HTMLCanvasElement, beat: Beat): Scene {
  const app = new pc.Application(canvas, { graphicsDeviceOptions: { alpha: true, antialias: true } });
  const camera = new pc.Entity("camera");
  camera.addComponent("camera", { projection: pc.PROJECTION_ORTHOGRAPHIC, orthoHeight: 28.125, clearColor: new pc.Color(0, 0, 0, 0) });
  camera.setPosition(0, 0, 80);
  app.root.addChild(camera);
  for (const [x, y, r, g, b] of [
    [-89, -61, 1, 0.8, 0.57],
    [-85, 72, 0.64, 0.74, 1],
  ]) {
    const light = new pc.Entity("strip");
    light.addComponent("light", { type: "directional", color: new pc.Color(r, g, b), intensity: 1.34 });
    light.setEulerAngles(x, y, 0);
    app.root.addChild(light);
  }
  app.scene.ambientLight = new pc.Color(0.37, 0.38, 0.45);
  const materials: pc.StandardMaterial[] = [];
  function metal(color: string, glow = 0) {
    const m = new pc.StandardMaterial();
    m.diffuse = new pc.Color().fromString(color);
    m.emissive = m.diffuse.clone().mulScalar(glow);
    m.specular = new pc.Color(0.85, 0.8, 0.73);
    m.gloss = 0.72;
    m.update();
    materials.push(m);
    return m;
  }
  const paint = colors.map((c) => metal(c, 0.8)),
    off = metal("#151414"),
    gold = metal("#e19b42", 0.14),
    body = metal("#413934"),
    shine = metal("#ffcd74", 1.1);
  function rod(parent: pc.Entity, y: number, z: number, w: number, h: number, d: number, m: pc.StandardMaterial, type: "box" | "cylinder" = "box") {
    const obj = new pc.Entity(type);
    obj.addComponent("render", { type, material: m });
    obj.setLocalScale(w, h, d);
    obj.setLocalPosition(0, y, z);
    parent.addChild(obj);
    return obj;
  }
  const reeds = Array.from({ length: 16 }, (_, n) => {
    const [x, y] = point(3, 0, n);
    const base = new pc.Entity("reed");
    app.root.addChild(base);
    base.setPosition(x / 16 - 50, 28.125 - y / 16 - 6.1875, 0);
    rod(base, 0, 0, 0.07, 72, 0.07, gold);
    rod(base, 0, 0, 4.35, 16.5, 4.35, body, "cylinder");
    const slots = paint.map((_, v) => {
      const height = 6.1875 - v * 4.125;
      rod(base, height, 0, 4.45, 3.45, 4.45, off, "cylinder");
      return rod(base, height, 0, 4.52, 1.72, 4.52, gold, "cylinder");
    });
    const ends = [-1, 1].map((side) => {
      const cap = rod(base, side * 12, 0, 4.34, 2.4, 4.34, gold, "cylinder");
      const lip = rod(base, side * 13.2, 0, 4.45, 0.18, 4.45, shine, "cylinder");
      return { cap, lip, side };
    });
    return { slots, ends, base };
  });
  function draw() {
    const phase = beat.phase;
    reeds.forEach(({ slots, ends, base }, n) => {
      const t = (16 + phase - n) % 16;
      const energy = beat.clock.state.value === "playing" ? Math.exp(-t * 1.1) : 0;
      let count = 0;
      slots.forEach((slot, v) => {
        const active = beat.active(v * 16 + n);
        if (active) count++;
        slot.render!.material = active ? paint[v] : body;
      });
      const h = 2 + count * 1.12 + energy * (count ? 2.2 : 0.25);
      base.setLocalEulerAngles(7 * Math.sin((Math.PI * (phase - n)) / 8), 0, 0);
      ends.forEach(({ cap, lip, side }) => {
        cap.setLocalPosition(0, side * (8.25 + h / 2), 0);
        cap.setLocalScale(4.34, h, 4.34);
        lip.setLocalPosition(0, side * (8.25 + h), 0);
        cap.render!.material = energy > 0.5 ? shine : gold;
      });
    });
  }
  app.once("postrender", () => {
    canvas.dataset.ready = "true";
  });
  app.on("update", draw);
  app.start();
  return {
    render() {
      const pixels = resolution(canvas);
      if (canvas.width !== pixels) app.graphicsDevice.setResolution(pixels, Math.round((pixels * height) / width));
    },
    destroy() {
      delete canvas.dataset.ready;
      app.off("update", draw);
      app.destroy();
      for (const m of materials) m.destroy();
    },
  };
}
