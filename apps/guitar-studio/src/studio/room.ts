import * as T from "three";
import { UNIT } from "./neck";

/** Chance that falls the same way every time: the city and the grain of the desk are the same on every load of the page. */
function chance(seed: number) {
  let at = seed;
  return () => (at = (at * 48271) % 2147483647) / 2147483647;
}
function surface(w: number, h: number, paint: (c: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  paint(canvas.getContext("2d")!);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  return map;
}
function glow(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, color);
  g.addColorStop(1, "transparent");
  c.fillStyle = g;
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
}
/** The backdrop: its middle in the studio's units, how wide and high the painted part is, and the pixels of a unit in it. */
const WALL = { y: 5.5, z: -19, wide: 56, high: 28, pixels: 2048 / 56 };
/** The curtain and the light on it, in the pixels of the painted part. It goes on past its edges on all sides. */
function curtain(c: CanvasRenderingContext2D, left: number, top: number, right: number, bottom: number) {
  c.fillStyle = "#110e0e";
  c.fillRect(left, top, right - left, bottom - top);
  for (let k = Math.floor(left / 19); k * 19 < right; k++) {
    c.fillStyle = k % 2 ? "#251714" : "#1c1310";
    c.fillRect(k * 19, top, 13, bottom - top);
  }
  glow(c, 961, 551, 463, "#9c4a1d");
  glow(c, 1700, 650, 561, "#83412d");
}
/** The curtain goes on round the room: straight behind the painted wall, round the corner on both sides, then toward the viewer, ever darker. */
function surround(floor: number): T.Mesh {
  const ROUND = 14,
    ALONG = 34,
    corner = (ROUND * Math.PI) / 2,
    half = WALL.wide / 2,
    reach = half + corner + ALONG,
    height = 46,
    scale = 0.4;
  const px = (u: number) => (u + half) * WALL.pixels,
    py = (y: number) => (WALL.y + WALL.high / 2 - y) * WALL.pixels;
  const map = surface(2 * reach * WALL.pixels * scale, (height - floor) * WALL.pixels * scale, (c) => {
    c.scale(scale, scale);
    c.translate(-px(-reach), -py(height));
    curtain(c, px(-reach), py(height), px(reach), py(floor));
    for (const s of [-1, 1]) {
      const dark = c.createLinearGradient(px(s * (half + 2)), 0, px(s * (reach - 6)), 0);
      dark.addColorStop(0, "#05080b00");
      dark.addColorStop(0.45, "#05080bb0");
      dark.addColorStop(1, "#05080b");
      c.fillStyle = dark;
      c.fillRect(s < 0 ? px(-reach) : px(half), py(height), (reach - half) * WALL.pixels, (height - floor) * WALL.pixels);
    }
    const up = c.createLinearGradient(0, py(WALL.y + WALL.high / 2 - 3), 0, py(height - 4));
    up.addColorStop(0, "#05080b00");
    up.addColorStop(1, "#05080b");
    c.fillStyle = up;
    c.fillRect(px(-reach), py(height), px(reach) - px(-reach), py(0) - py(height));
  });
  const STEPS = 60,
    position: number[] = [],
    uv: number[] = [],
    index: number[] = [];
  for (let i = 0; i <= STEPS; i++) {
    const u = -reach + (2 * reach * i) / STEPS,
      side = Math.sign(u),
      over = Math.abs(u) - half;
    const a = Math.min(Math.max(over, 0), corner) / ROUND;
    const x = over <= 0 ? u : side * (half + ROUND * Math.sin(a)),
      z = WALL.z - 0.06 + (over <= 0 ? 0 : ROUND * (1 - Math.cos(a)) + Math.max(0, over - corner));
    for (const y of [floor, height]) {
      position.push(x, y, z);
      uv.push(i / STEPS, y === height ? 1 : 0);
    }
    if (i < STEPS) index.push(2 * i, 2 * i + 2, 2 * i + 1, 2 * i + 1, 2 * i + 2, 2 * i + 3);
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setIndex(index);
  return new T.Mesh(g, new T.MeshBasicMaterial({ map }));
}
/** `studio` is the group everything is built in, in its own units (see neck.ts); `bay` is where the player sits, in the same. */
export function room(scene: T.Scene, studio: T.Group, renderer: T.WebGLRenderer, bay: { from: number; to: number; floor: number; z: number }) {
  const pmrem = new T.PMREMGenerator(renderer);
  // Shape chrome reflections with long strip lights and window panes.
  const env = new T.Scene();
  env.background = new T.Color(0.028, 0.017, 0.014);
  function panel(x: number, y: number, z: number, w: number, h: number, r: number, g: number, b: number) {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(r, g, b), side: T.DoubleSide }));
    m.position.set(x, y, z);
    m.lookAt(0, 0, 0);
    env.add(m);
  }
  panel(0, 5, 0, 6, 2, 1.8, 1.4, 1.15);
  panel(-0.1, -1.15, 5, 2.4, 0.68, 0.85, 0.54, 0.34);
  panel(2, 1, 4, 0.1, 5, 17, 7, 2.5);
  panel(-3, 1, 3, 0.22, 6, 0.6, 12, 28);
  panel(-2, 1, -4, 0.2, 8, 3, 8, 20);
  panel(3, -1, -3, 0.36, 6, 14, 5, 1);
  panel(0, -4, -1, 6, 0.5, 1.45, 0.65, 0.15);
  panel(2, 3, -5, 10, 0.22, 18, 8, 3);
  panel(4, -1, -3, 0.3, 8, 14, 6, 2);
  panel(4, 1, 4, 0.25, 5, 12, 8, 5);
  panel(-3, 0, -4, 0.42, 8, 2, 11, 20);
  panel(-4, 3, 2, 0.28, 5, 3, 7, 10);
  panel(-1, -3, 5, 6, 0.24, 3, 1.5, 0.8);
  panel(-1, 2, 4, 3, 1.3, 1.1, 0.75, 0.49);
  for (let x = 0; x < 3; x++) for (let y = 0; y < 3; y++) panel(-5, y * 1.41 - 0.4, 1.6 + x * 1.14, 0.94, 1.25, 0.42, 1.9, 3.3);
  scene.environment = pmrem.fromScene(env, 0.015).texture;
  scene.environmentIntensity = 0.64;
  pmrem.dispose();
  env.traverse((obj) => {
    if (obj instanceof T.Mesh) {
      obj.geometry.dispose();
      obj.material.dispose();
    }
  });
  const backdrop = surface(2048, 1024, (c) => {
    const random = chance(12);
    curtain(c, 0, 0, 2048, 1024);
    c.fillStyle = "#080f17";
    c.fillRect(212, 0, 535, 820);
    glow(c, 512, 541, 409, "#204e74");
    for (let x = 224; x < 730; x += 39 + random() * 23) {
      const top = 265 + random() * 238;
      c.fillStyle = "#060c16a8";
      c.fillRect(x, top, 48, 820 - top);
      for (let y = top + 15; y < 820; y += 16)
        for (let j = 0; j < 4; j++) {
          if (random() < 0.28) {
            c.fillStyle = random() < 0.4 ? "#ffc77a99" : "#69bdff88";
            c.fillRect(x + 4 + j * 11, y, 5, 7);
          }
        }
    }
    c.fillStyle = "#06080b";
    for (let x = 205; x < 760; x += 134) c.fillRect(x, 0, 14, 834);
    for (let y = 178; y < 840; y += 215) c.fillRect(209, y, 539, 12);
    // the lamps hang beside the player, not behind his face
    for (const x of [800, 1660]) {
      c.fillStyle = "#06080b";
      c.fillRect(x - 3, 0, 6, 531);
      glow(c, x, 544, 129, "#f47415");
      glow(c, x, 544, 42, "#ffb127");
      c.fillStyle = "#fff4c6";
      c.beginPath();
      c.ellipse(x, 544, 9, 17, 0, 0, 7);
      c.fill();
    }
    for (let j = 0; j < 6; j++) {
      c.fillStyle = "#251b17";
      c.beginPath();
      c.roundRect(215 + j * 79, 635, 82, 240, 24);
      c.fill();
      glow(c, 234 + j * 79, 662, 56, "#5b311965");
    }
    c.filter = "blur(2px)";
    c.drawImage(c.canvas, 0, 0);
  });
  const wall = new T.Mesh(new T.PlaneGeometry(WALL.wide, WALL.high), new T.MeshBasicMaterial({ map: backdrop }));
  wall.position.set(0, WALL.y, WALL.z);
  studio.add(wall, surround(bay.floor));
  const grain = surface(2048, 1024, (c) => {
    const random = chance(5);
    c.fillStyle = "#552914";
    c.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 23000; i++) {
      c.fillStyle = random() > 0.5 ? "#ff963824" : "#15080044";
      c.fillRect(random() * 2460 - 412, random() * 1024, random() * 490, random() * 2);
    }
    for (let y = 0; y < 1024; y += 96) {
      c.fillStyle = "#1d0d08";
      c.fillRect(0, y, 2048, 3);
    }
  });
  grain.anisotropy = 8;
  // the desk, with a bay cut out of its far edge for the person behind it (the shape's y is -z)
  const top = new T.Shape();
  top.moveTo(-16, -7.95);
  top.lineTo(16, -7.95);
  top.lineTo(16, 3.05);
  top.lineTo(bay.to + 0.8, 3.05);
  top.quadraticCurveTo(bay.to, 3.05, bay.to, 2.25);
  // deep enough that the lower edge of his guitar stays clear of the boards
  top.lineTo(bay.to, -0.25);
  top.quadraticCurveTo(bay.to, -1.05, bay.to - 0.8, -1.05);
  top.lineTo(bay.from + 0.8, -1.05);
  top.quadraticCurveTo(bay.from, -1.05, bay.from, -0.25);
  top.lineTo(bay.from, 2.25);
  top.quadraticCurveTo(bay.from, 3.05, bay.from - 0.8, 3.05);
  top.lineTo(-16, 3.05);
  const boards = new T.ExtrudeGeometry(top, { depth: 0.4, bevelEnabled: false });
  const at = boards.attributes.position,
    uv = boards.attributes.uv;
  for (let i = 0; i < at.count; i++) uv.setXY(i, (at.getX(i) + 16) / 32, (at.getY(i) + 7.95) / 11);
  const desk = new T.Mesh(boards, new T.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 0.035 * UNIT, roughness: 0.38 }));
  desk.rotation.x = -Math.PI / 2;
  desk.position.y = -0.4;
  desk.receiveShadow = true;
  studio.add(desk);
  // the front under the boards, so that nothing shows there on a tall screen: a little behind their edge, for two faces in one place flicker
  const apron = new T.Mesh(new T.PlaneGeometry(32, -bay.floor), new T.MeshStandardMaterial({ color: 0x1c100b, roughness: 0.6 }));
  apron.position.set(0, bay.floor / 2, 7.85);
  studio.add(apron);
  // the stool he sits on, and the floor under it
  const wood = new T.MeshStandardMaterial({ color: 0x241511, roughness: 0.5 });
  const seat = new T.Mesh(new T.CylinderGeometry(3.1, 3.1, 0.8, 40), wood);
  seat.position.set((bay.from + bay.to) / 2, -4.6, bay.z - 0.4);
  seat.receiveShadow = true;
  studio.add(seat);
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2,
      leg = new T.Mesh(new T.CylinderGeometry(0.22, 0.22, -5 - bay.floor, 12), wood);
    leg.position.set(seat.position.x + Math.cos(a) * 2.3, (bay.floor - 5) / 2, seat.position.z + Math.sin(a) * 2.3);
    studio.add(leg);
  }
  const floor = new T.Mesh(new T.PlaneGeometry(86, 54), new T.MeshStandardMaterial({ color: 0x140d0b, roughness: 0.8 }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, bay.floor, 7);
  floor.receiveShadow = true;
  studio.add(floor);
  const shade = surface(128, 128, (c) => glow(c, 64, 64, 64, "black"));
  for (const [x, z, w, d] of [
    [8.5, 0, 9, 5],
    [7.98, 2.1, 2.6, 1.8],
    [-0.5, 4.6, 18, 6],
  ]) {
    const shadow = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false }));
    shadow.position.set(x, 0.012, z);
    shadow.rotation.x = -Math.PI / 2;
    studio.add(shadow);
  }
  const light = (color: number, power: number, x: number, y: number, z: number) => {
    const l = new T.DirectionalLight(color, power);
    l.position.set(x, y, z);
    studio.add(l);
    return l;
  };
  const key = light(0xffdfba, 2.2, -2, 7, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -13 * UNIT, right: 13 * UNIT, top: 14 * UNIT, bottom: -12 * UNIT, near: 0.1 * UNIT, far: 34 * UNIT });
  key.shadow.normalBias = 0.015 * UNIT;
  key.shadow.bias = -0.00018;
  light(0x70baff, 2.4, -8, 4, -3);
  light(0xff9b4d, 3, 3, 6, -5);
  // a point light falls off with distance: in a studio measured in units it is made as much weaker and shorter
  const point = (color: number, power: number, reach: number) => {
    const l = new T.PointLight(color, power * UNIT * UNIT, reach * UNIT);
    studio.add(l);
    return l;
  };
  const warm = point(0xffb578, 20, 10);
  warm.position.set(4, 5, 3);
  const cool = point(0x9fdaff, 10, 10);
  cool.position.set(-6, 6, 2);
  const tableGlow = point(0xffa050, 9, 6);
  tableGlow.position.set(7.4, 1.3, 3);
  const rim = point(0xff9c57, 27, 8);
  rim.position.set(-1, 5, -2);
  const bulb = point(0xffac5b, 9, 6);
  bulb.position.set(6, 5, 2);
  studio.add(new T.HemisphereLight(0xffefe2, 0x4b3030, 0.18));
}
