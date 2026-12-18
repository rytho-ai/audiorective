import * as THREE from "three";

function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(c: HTMLCanvasElement, aniso: number): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

/** Quarter-matched oak. Each pair of planks meets at the same height on the seam. */
export function floorTexture(aniso: number) {
  const c = document.createElement("canvas");
  c.width = c.height = 1024;
  const g = c.getContext("2d")!,
    r = rng(47);
  g.fillStyle = "#55372e";
  g.fillRect(0, 0, 1024, 1024);
  for (let col = 0; col < 4; col++) {
    g.save();
    g.translate(col * 256, 0);
    g.transform(1, col % 2 ? -0.5 : 0.5, 0, 1, 0, col % 2 ? 128 : 0);
    for (let row = -2; row < 16; row++) {
      g.save();
      g.translate(0, row * 64);
      const l = 0.93 + r() * 0.14;
      g.fillStyle = `rgb(${155 * l},${108 * l},${81 * l})`;
      g.fillRect(1, 1, 254, 62.5);
      g.fillStyle = "rgba(255,226,188,.24)";
      g.fillRect(1, 1, 254, 1);
      for (let i = 0; i < 54; i++) {
        const y = 4 + r() * 55;
        g.strokeStyle = r() > 0.5 ? "rgba(255,219,164,.09)" : "rgba(51,21,12,.1)";
        g.lineWidth = r() * 1.6;
        g.beginPath();
        g.moveTo(1, y);
        g.bezierCurveTo(84, y + r() * 7 - 3, 182, y + r() * 7 - 3, 255, y);
        g.stroke();
      }
      g.restore();
    }
    g.restore();
  }
  return canvasTexture(c, aniso);
}

/** Bake the picture lights and the warm wash above the dado into the plaster. */
export function plasterTexture(aniso: number, centres: number[]) {
  const c = document.createElement("canvas");
  c.width = 1536;
  c.height = 672;
  const g = c.getContext("2d")!,
    r = rng(29);
  const paint = g.createLinearGradient(0, 0, 0, 490);
  paint.addColorStop(0, "#14252c");
  paint.addColorStop(0.45, "#315055");
  paint.addColorStop(0.83, "#223940");
  paint.addColorStop(1, "#896146");
  g.fillStyle = paint;
  g.fillRect(0, 0, c.width, c.height);
  for (const x of centres) {
    g.save();
    g.translate((4 + x) * 192, 258);
    g.scale(0.72, 1);
    const wash = g.createRadialGradient(0, 0, 0, 0, 0, 287);
    wash.addColorStop(0, "rgba(255,220,159,.45)");
    wash.addColorStop(1, "rgba(255,229,185,0)");
    g.fillStyle = wash;
    g.fillRect(-288, -288, 576, 576);
    g.restore();
  }
  for (let i = 0; i < 90000; i++) {
    g.fillStyle = r() < 0.5 ? "#fff1" : "#0001";
    g.fillRect(r() * 1536, r() * 490, 1.5, 1.5);
  }
  return canvasTexture(c, aniso);
}

/** Screen prints inspired by the grooves, label and tonearm of a record. */
export function sleeveTexture(aniso: number, index: number, aspect: number) {
  const c = document.createElement("canvas");
  c.height = 512;
  c.width = Math.round(512 * aspect);
  const g = c.getContext("2d")!;
  const [paper, disc, accent] = [
    ["#dbc09a", "#263f42", "#ce6041"],
    ["#1d3039", "#cb7047", "#f7ce86"],
    ["#709c95", "#233643", "#e9af6a"],
  ][index % 3]!;
  g.fillStyle = paper;
  g.fillRect(0, 0, c.width, 512);
  g.translate(c.width * 0.5, 256);
  const size = Math.min(512, c.width);
  g.scale(size, size);

  const circle = (radius: number, color: string) => {
    g.beginPath();
    g.arc(0, 0, radius, 0, Math.PI * 2);
    g.fillStyle = color;
    g.fill();
  };
  if (index === 1 || index === 3 || index === 6) {
    g.translate(0.16, -0.12);
    circle(0.21, accent);
    g.lineWidth = 0.027;
    for (let j = 0; j < 9; j++) {
      const y = 0.025 + j * 0.05;
      g.strokeStyle = disc;
      g.beginPath();
      g.moveTo(-1.2, y);
      g.bezierCurveTo(-0.53, y - 0.7, -0.22, y + 0.38, 1, y - 0.34);
      g.stroke();
    }
    return canvasTexture(c, aniso);
  }
  if (index === 2 || index === 4 || index === 7) {
    g.translate(0, 0.12);
    for (let j = 0; j < 7; j++) {
      const r = 0.415 - j * 0.054;
      g.lineWidth = 0.035;
      g.strokeStyle = j < 4 ? disc : accent;
      g.beginPath();
      g.moveTo(-r, 0.7);
      g.lineTo(-r, 0);
      g.arc(0, 0, r, Math.PI, 2 * Math.PI);
      g.lineTo(r, 0.7);
      g.stroke();
    }
    circle(0.079, disc);
    return canvasTexture(c, aniso);
  }
  g.rotate(index % 2 ? -0.36 : 0.36);
  circle(0.397, disc);
  g.lineWidth = 0.008;
  g.strokeStyle = paper;
  for (let j = 0; j < 8; j++) {
    g.beginPath();
    g.arc(0, 0, 0.174 + j * 0.028, 0.08, Math.PI * 1.47);
    g.stroke();
  }
  circle(0.125, accent);
  circle(0.026, paper);
  g.strokeStyle = accent;
  g.lineWidth = 0.022;
  g.beginPath();
  g.moveTo(0.34, -0.65);
  g.lineTo(0.34, -0.26);
  g.lineTo(0.177, -0.055);
  g.stroke();
  return canvasTexture(c, aniso);
}

export function woodTexture(aniso: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 256;
  const g = c.getContext("2d")!;
  const r = rng(21);
  g.fillStyle = "#a47346";
  g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 70; i++) {
    const y = r() * 256;
    g.strokeStyle = `rgba(${r() > 0.5 ? "60,36,16" : "210,160,100"},${0.05 + r() * 0.12})`;
    g.lineWidth = 0.6 + r() * 2.2;
    g.beginPath();
    g.moveTo(0, y);
    g.bezierCurveTo(170, y + r() * 10 - 5, 340, y + r() * 10 - 5, 512, y + r() * 8 - 4);
    g.stroke();
  }
  return canvasTexture(c, aniso);
}

export function glowTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, "rgba(255,255,255,1)");
  gr.addColorStop(0.35, "rgba(255,255,255,0.45)");
  gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr;
  g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
