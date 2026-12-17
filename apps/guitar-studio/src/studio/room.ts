import * as T from "three";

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
      const top = 265 + Math.random() * 238;
      c.fillStyle = "#060c16a8";
      c.fillRect(x, top, 48, 820 - top);
      for (let y = top + 15; y < 820; y += 16)
        for (let j = 0; j < 4; j++) {
          if (Math.random() < 0.28) {
            c.fillStyle = Math.random() < 0.4 ? "#ffc77a99" : "#69bdff88";
            c.fillRect(x + 4 + j * 11, y, 5, 7);
          }
        }
    }
    c.fillStyle = "#06080b";
    for (let x = 205; x < 760; x += 134) c.fillRect(x, 0, 14, 834);
    for (let y = 178; y < 840; y += 215) c.fillRect(209, y, 539, 12);
    for (const x of [932, 1660]) {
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
  const wall = new T.Mesh(new T.PlaneGeometry(32, 16), new T.MeshBasicMaterial({ map: backdrop }));
  wall.position.set(0, 6, -6);
  scene.add(wall);
  const grain = surface(2048, 1024, (c) => {
    c.fillStyle = "#552914";
    c.fillRect(0, 0, 2048, 1024);
    for (let i = 0; i < 23000; i++) {
      c.fillStyle = Math.random() > 0.5 ? "#ff963824" : "#15080044";
      c.fillRect(Math.random() * 2460 - 412, Math.random() * 1024, Math.random() * 490, Math.random() * 2);
    }
    for (let y = 0; y < 1024; y += 96) {
      c.fillStyle = "#1d0d08";
      c.fillRect(0, y, 2048, 3);
    }
  });
  grain.anisotropy = 8;
  const desk = new T.Mesh(new T.PlaneGeometry(32, 11), new T.MeshStandardMaterial({ map: grain, bumpMap: grain, bumpScale: 0.035, roughness: 0.38 }));
  desk.rotation.x = -Math.PI / 2;
  desk.position.z = 2.45;
  desk.receiveShadow = true;
  scene.add(desk);
  const shade = surface(128, 128, (c) => glow(c, 64, 64, 64, "black"));
  for (const [x, z, w, d] of [
    [-1, 0.12, 10, 3],
    [5.85, 0, 10, 5],
    [-1, 0.13, 8, 2],
    [-2, 0.15, 6, 1.6],
    [6.38, 2.1, 2.6, 1.8],
    [-0.5, 4.6, 18, 6],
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
  const key = light(0xffdfba, 2.2, -2, 7, 5);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -10, right: 10, top: 9, bottom: -9, near: 0.1, far: 30 });
  key.shadow.normalBias = 0.015;
  key.shadow.bias = -0.00018;
  light(0x70baff, 2.4, -8, 4, -3);
  light(0xff9b4d, 3, 3, 6, -5);
  const warm = new T.PointLight(0xffb578, 20, 10);
  warm.position.set(4, 5, 3);
  scene.add(warm);
  const cool = new T.PointLight(0x9fdaff, 10, 10);
  cool.position.set(-6, 6, 2);
  scene.add(cool);
  const tableGlow = new T.PointLight(0xffa050, 9, 6);
  tableGlow.position.set(7.4, 1.3, 3);
  scene.add(tableGlow);
  const rim = new T.PointLight(0xff9c57, 27, 8);
  rim.position.set(-1, 5, -2);
  scene.add(rim);
  const bulb = new T.PointLight(0xffac5b, 9, 6);
  bulb.position.set(6, 5, 2);
  scene.add(bulb);
  scene.add(new T.HemisphereLight(0xffefe2, 0x4b3030, 0.18));
}
