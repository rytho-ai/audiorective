import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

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
export function room(scene: T.Scene, renderer: T.WebGLRenderer) {
  const pmrem = new T.PMREMGenerator(renderer);
  const env = new RoomEnvironment();
  env.rotation.y = 0.53;
  scene.environment = pmrem.fromScene(env, 0.025).texture;
  scene.environmentIntensity = 0.35;
  pmrem.dispose();
  env.dispose();
  scene.background = new T.Color(0x100e0f);
  const backdrop = surface(2048, 1024, (c) => {
    c.fillStyle = "#110e0e";
    c.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 2048; i += 19) {
      c.fillStyle = i % 2 ? "#251714" : "#1c1310";
      c.fillRect(i, 0, 13, 1024);
    }
    glow(c, 961, 551, 463, "#9c4a1d");
    glow(c, 1700, 650, 561, "#83412d");
    c.fillStyle = "#080f17";
    c.fillRect(212, 0, 535, 820);
    glow(c, 512, 541, 409, "#204e74");
    for (let x = 224; x < 730; x += 39 + Math.random() * 23) {
      const top = 340 + Math.random() * 302;
      c.fillStyle = "#060c16a8";
      c.fillRect(x, top, 48, 820 - top);
      for (let y = top + 15; y < 820; y += 16)
        for (let j = 0; j < 4; j++) {
          if (Math.random() < 0.22) {
            c.fillStyle = Math.random() < 0.4 ? "#ffc77a99" : "#69bdff88";
            c.fillRect(x + 4 + j * 11, y, 5, 7);
          }
        }
    }
    c.fillStyle = "#06080b";
    for (let x = 205; x < 760; x += 134) c.fillRect(x, 0, 14, 834);
    for (let y = 178; y < 840; y += 215) c.fillRect(209, y, 539, 12);
    for (const x of [951, 1690]) {
      c.fillRect(x - 3, 0, 6, 463);
      glow(c, x, 478, 129, "#f47415");
      glow(c, x, 478, 42, "#ffb127");
      c.fillStyle = "#fff4c6";
      c.beginPath();
      c.ellipse(x, 478, 7, 16, 0, 0, 7);
      c.fill();
    }
    c.filter = "blur(4px)";
    c.drawImage(c.canvas, 0, 0);
  });
  const wall = new T.Mesh(new T.PlaneGeometry(32, 16), new T.MeshBasicMaterial({ map: backdrop }));
  wall.position.set(0, 6, -6);
  scene.add(wall);
  const grain = surface(2048, 1024, (c) => {
    c.fillStyle = "#2c1710";
    c.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 23000; i++) {
      c.fillStyle = Math.random() > 0.5 ? "#ef99510b" : "#15080024";
      c.fillRect(Math.random() * 2460 - 412, Math.random() * 1024, Math.random() * 490, Math.random() * 2);
    }
    for (let y = 0; y < 1024; y += 96) {
      c.fillStyle = "#1d0d08";
      c.fillRect(0, y, 2048, 3);
    }
  });
  grain.anisotropy = 8;
  const desk = new T.Mesh(new T.PlaneGeometry(32, 18), new T.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 0.035, roughness: 0.46 }));
  desk.rotation.x = -Math.PI / 2;
  desk.receiveShadow = true;
  scene.add(desk);
  const shade = surface(128, 128, (c) => glow(c, 64, 64, 64, "black"));
  for (const [x, z, w, d] of [
    [-1, 0.12, 10, 3],
    [5.2, 0, 9, 4],
    [0, 3.5, 20, 5],
    [-6, -0.2, 9, 3],
  ]) {
    const shadow = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ map: shade, transparent: true, depthWrite: false }));
    shadow.position.set(x, 0.012, z);
    shadow.rotation.x = -Math.PI / 2;
    scene.add(shadow);
  }
  const light = (color: number, power: number, x: number, y: number, z: number) => {
    const l = new T.DirectionalLight(color, power);
    l.position.set(x, y, z);
    scene.add(l);
    return l;
  };
  const key = light(0xffdfba, 1.65, 5, 10, 4);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -10, right: 10, top: 9, bottom: -9, near: 0.1, far: 30 });
  key.shadow.normalBias = 0.015;
  key.shadow.bias = -0.00018;
  light(0x70baff, 2.4, -8, 4, -3);
  light(0xff9b4d, 3, 3, 6, -5);
  const warm = new T.PointLight(0xffae60, 25, 10);
  warm.position.set(4, 5, 3);
  scene.add(warm);
  const cool = new T.PointLight(0x9fdaff, 18, 10);
  cool.position.set(-6, 6, 2);
  scene.add(cool);
  scene.add(new T.HemisphereLight(0xffefe2, 0x4b3030, 0.18));
}
