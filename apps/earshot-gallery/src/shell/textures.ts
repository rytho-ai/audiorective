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

/** 4x4 tiles of 0.5 m; repeat it 4x over the 8 m floor. */
export function floorTexture(aniso: number): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;
  const r = rng(7);
  const n = 4;
  const tile = S / n;
  g.fillStyle = "#070605";
  g.fillRect(0, 0, S, S);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const l = 0.82 + r() * 0.3;
      const base = [82, 72, 60].map((v) => Math.round(v * l));
      g.fillStyle = `rgb(${base[0]},${base[1]},${base[2]})`;
      g.fillRect(x * tile + 3, y * tile + 3, tile - 6, tile - 6);
      // faint veining
      g.strokeStyle = "rgba(237,230,214,0.035)";
      g.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        g.beginPath();
        const sx = x * tile + r() * tile;
        const sy = y * tile + r() * tile;
        g.moveTo(sx, sy);
        g.bezierCurveTo(sx + r() * 90 - 45, sy + r() * 90 - 45, sx + r() * 120 - 60, sy + r() * 120 - 60, sx + r() * 160 - 80, sy + r() * 160 - 80);
        g.stroke();
      }
    }
  }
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
