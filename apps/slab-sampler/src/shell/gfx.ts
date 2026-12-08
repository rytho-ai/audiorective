import * as THREE from "three";

/** Texture, material and geometry helpers shared by every skin build (all sizes in mm). */
export const C = (hex: number) => new THREE.Color(hex);

export interface Gfx {
  tex(w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, srgb?: boolean): THREE.CanvasTexture;
  plateBump: THREE.Texture;
  plateRough: THREE.Texture;
  shellBump: THREE.Texture;
  knurl: THREE.Texture;
  /** Shared, skin-independent materials. */
  M: Record<"knob" | "knobTop" | "white" | "screw" | "jack" | "hole", THREE.Material>;
}

export function createGfx(renderer: THREE.WebGLRenderer): Gfx {
  const aniso = renderer.capabilities.getMaxAnisotropy();
  const tex: Gfx["tex"] = (w, h, draw, srgb = true) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d")!, w, h);
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = aniso;
    return t;
  };
  const noiseTex = (size: number, amount: number, base: number, repeatX: number, repeatY: number) => {
    const t = tex(
      size,
      size,
      (g, w, h) => {
        const img = g.createImageData(w, h);
        for (let y = 0; y < h; y++)
          for (let x = 0; x < w; x++) {
            const v = base + (Math.random() - 0.5) * amount;
            const i = (y * w + x) * 4;
            img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
            img.data[i + 3] = 255;
          }
        g.putImageData(img, 0, 0);
      },
      false,
    );
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(repeatX, repeatY);
    return t;
  };
  const knurl = tex(
    256,
    16,
    (g, w, h) => {
      for (let x = 0; x < w; x += 4) {
        g.fillStyle = "#fff";
        g.fillRect(x, 0, 2, h);
        g.fillStyle = "#000";
        g.fillRect(x + 2, 0, 2, h);
      }
    },
    false,
  );
  knurl.wrapS = knurl.wrapT = THREE.RepeatWrapping;
  return {
    tex,
    plateBump: noiseTex(512, 70, 128, 3, 5),
    plateRough: noiseTex(512, 60, 120, 2, 3),
    shellBump: noiseTex(512, 160, 128, 6, 6),
    knurl,
    M: {
      knob: new THREE.MeshStandardMaterial({ color: C(0x141416), metalness: 0.15, roughness: 0.5, bumpMap: knurl, bumpScale: 0.5 }),
      knobTop: new THREE.MeshStandardMaterial({ color: C(0x18181a), metalness: 0.3, roughness: 0.35 }),
      white: new THREE.MeshStandardMaterial({ color: C(0xf2f1ed), roughness: 0.4, emissive: C(0x222222) }),
      screw: new THREE.MeshStandardMaterial({ color: C(0xd8d8dc), metalness: 1, roughness: 0.25 }),
      jack: new THREE.MeshStandardMaterial({ color: C(0x8a8a90), metalness: 1, roughness: 0.3 }),
      hole: new THREE.MeshBasicMaterial({ color: C(0x000000) }),
    },
  };
}

const roundedRect = (w: number, d: number, r: number) => {
  const s = new THREE.Shape();
  const x = -w / 2,
    y = -d / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + d - r);
  s.quadraticCurveTo(x + w, y + d, x + w - r, y + d);
  s.lineTo(x + r, y + d);
  s.quadraticCurveTo(x, y + d, x, y + d - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  return s;
};

/** A block w (x) by d (z) by h (y), rounded corners r, bevelled edge b; its bottom sits at y = 0. */
export const block = (w: number, d: number, h: number, r: number, b: number, mat: THREE.Material) => {
  const geo = new THREE.ExtrudeGeometry(roundedRect(w - b * 2, d - b * 2, Math.max(0.3, r - b)), {
    depth: Math.max(0.01, h - b * 2),
    bevelEnabled: b > 0,
    bevelThickness: b,
    bevelSize: b,
    bevelSegments: 4,
    curveSegments: 10,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  geo.translate(0, -geo.boundingBox!.min.y, 0);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
};

export const font = (px: number, weight = 800, italic = false, fam = "Archivo") =>
  `${italic ? "italic " : ""}${weight} ${px}px ${fam}, Arial, sans-serif`;
