import * as THREE from "three";
import { C, block, font, type Gfx } from "./gfx";
import type { Skin } from "./skins";
import type { ControlId, KnobId } from "./types";

export interface ControlNode {
  id: ControlId;
  group: THREE.Group;
  /** Resting y on the top assembly. */
  rest: number;
  /** How far it goes down when held. */
  depth: number;
  kind: "pad" | "key" | "encoder";
  /** Footprint (x, z) in mm, for velocity. */
  w: number;
  d: number;
  /** Additive LED overlay, hidden until lit. */
  led: THREE.Mesh | null;
}
export interface KnobNode {
  id: KnobId;
  group: THREE.Group;
}
export interface Device {
  group: THREE.Group;
  controls: ControlNode[];
  knobs: KnobNode[];
  encoder: ControlNode;
  /** Default pointer angle per knob (the original model's hand-set rotations). */
  dispose(): void;
}

/** Initial knob values reproduce the prototype's hand-set pointer angles. */
export const KNOB_DEFAULTS: Record<KnobId, number> = { volume: 0.5, ctrl1: 0.373, ctrl2: 0.564, ctrl3: 0.245 };
export const KNOB_SWEEP = Math.PI * 1.5;
export const knobAngle = (v: number) => (0.5 - v) * KNOB_SWEEP;

const PAD_IDS = Array.from({ length: 16 }, (_, i) => `pad${i + 1}`) as ControlId[];
const FN_IDS: ControlId[] = ["fxbus", "latch", "input", "subpad"];

export interface LedMasks {
  pad: THREE.Texture;
  key: THREE.Texture;
}
export const createLedMasks = (gfx: Gfx): LedMasks => ({
  pad: gfx.tex(
    128,
    96,
    (g, w, h) => {
      g.fillStyle = "rgba(255,255,255,0.14)";
      g.fillRect(0, 0, w, h);
      g.strokeStyle = "#fff";
      g.lineWidth = 6;
      g.shadowColor = "#fff";
      g.shadowBlur = 10;
      g.strokeRect(8, 8, w - 16, h - 16);
    },
    false,
  ),
  key: gfx.tex(
    64,
    16,
    (g, w, h) => {
      const grd = g.createRadialGradient(w / 2, h / 2, 1, w / 2, h / 2, w / 2);
      grd.addColorStop(0, "#fff");
      grd.addColorStop(0.55, "rgba(255,255,255,0.9)");
      grd.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = grd;
      g.fillRect(0, 0, w, h);
    },
    false,
  ),
});

export function buildDevice(P: Skin & { mats: SkinMaterials }, gfx: Gfx, masks: LedMasks): Device {
  const { M, tex } = gfx;
  const { mats } = P;
  const GLOW = P.glow;
  const colored = (hex: number) => new THREE.MeshStandardMaterial({ color: C(hex), roughness: 0.55 });

  // a flat label lying on a surface: w by d mm, drawn at 12 px per mm
  const decal = (w: number, d: number, draw: (g: CanvasRenderingContext2D, w: number, d: number) => void, emissive: boolean) => {
    const ppm = 12;
    const t = tex(Math.round(w * ppm), Math.round(d * ppm), (g) => {
      g.scale(ppm, ppm);
      draw(g, w, d);
    });
    const mat = emissive
      ? new THREE.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, depthWrite: false })
      : new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.6, depthWrite: false });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    return m;
  };
  const glowText = (
    g: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    size: number,
    color: string,
    align: CanvasTextAlign = "center",
    italic = false,
  ) => {
    g.font = font(size, 800, italic);
    g.textAlign = align;
    g.textBaseline = "middle";
    g.shadowColor = color;
    g.shadowBlur = GLOW ? size * 0.35 : 0;
    g.fillStyle = color;
    text.split("\n").forEach((line, i, all) => g.fillText(line, x, y + (i - (all.length - 1) / 2) * size * 1.05));
    g.shadowBlur = 0;
  };

  const device = new THREE.Group();
  const W = 177.5,
    D = 275.8,
    H_FRONT = 42,
    H_BACK = 56;
  const slope = Math.atan2(H_BACK - H_FRONT, D);

  // shell: side profile extruded across the width (wedge: back higher), rounded corners
  {
    const p = new THREE.Shape();
    const r = 10;
    const zf = D / 2,
      zb = -D / 2;
    p.moveTo(zb + r, 0);
    p.lineTo(zf - r, 0);
    p.quadraticCurveTo(zf, 0, zf, r);
    p.lineTo(zf, H_FRONT - r);
    p.quadraticCurveTo(zf, H_FRONT, zf - r, H_FRONT - r * Math.sin(slope));
    p.lineTo(zb + r, H_BACK);
    p.quadraticCurveTo(zb, H_BACK, zb, H_BACK - r);
    p.lineTo(zb, r);
    p.quadraticCurveTo(zb, 0, zb + r, 0);
    const bev = 6;
    const geo = new THREE.ExtrudeGeometry(p, {
      depth: W - bev * 2,
      bevelEnabled: true,
      bevelThickness: bev,
      bevelSize: bev * 0.6,
      bevelSegments: 6,
      curveSegments: 12,
    });
    geo.rotateY(-Math.PI / 2);
    geo.translate((W - bev * 2) / 2, 0, 0);
    const shell = new THREE.Mesh(geo, mats.shell);
    shell.castShadow = true;
    shell.receiveShadow = true;
    device.add(shell);
  }

  // top assembly follows the slope
  const top = new THREE.Group();
  top.position.set(0, (H_FRONT + H_BACK) / 2 + 4.2, 0);
  top.rotation.x = slope;
  device.add(top);
  const PW = 164,
    PD = 260;
  top.add(block(PW, PD, 2.2, 7, 0.8, mats.plate));
  const PY = 2.2; // faceplate top

  // screws
  [
    [-PW / 2 + 5, -PD / 2 + 5],
    [PW / 2 - 5, -PD / 2 + 5],
    [-PW / 2 + 5, PD / 2 - 5],
    [PW / 2 - 5, PD / 2 - 5],
  ].forEach(([x, z]) => {
    const s = new THREE.Mesh(new THREE.SphereGeometry(2.6, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), M.screw);
    s.scale.y = 0.45;
    s.position.set(x!, PY, z!);
    s.castShadow = true;
    top.add(s);
  });

  // knob trough and knobs
  const knobs: KnobNode[] = [];
  {
    const tr = block(152, 24, 0.6, 11, 0.4, mats.trough);
    tr.position.set(0, PY, -99);
    top.add(tr);
    const ids: KnobId[] = ["volume", "ctrl1", "ctrl2", "ctrl3"];
    [-57, -19, 19, 57].forEach((x, i) => {
      const g = new THREE.Group();
      g.position.set(x, PY + 0.6, -99);
      const skirt = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 9, 9, 64, 1), M.knob);
      const uv = skirt.geometry.attributes.uv!.array as Float32Array;
      for (let j = 0; j < uv.length; j += 2) uv[j] = uv[j]! * 24;
      skirt.position.y = 4.5;
      skirt.castShadow = true;
      g.add(skirt);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 8.0, 5, 64), M.knobTop);
      cap.position.y = 11.5;
      cap.castShadow = true;
      g.add(cap);
      const line = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.4, 5), M.white);
      line.position.set(0, 14.1, -3.4);
      g.add(line);
      top.add(g);
      knobs.push({ id: ids[i]!, group: g });
    });
  }

  // display cluster
  {
    const cl = block(152, 54, 0.6, 18, 0.4, mats.trough);
    cl.position.set(0, PY, -59);
    top.add(cl);
    const bezel = new THREE.Mesh(
      new THREE.CylinderGeometry(26, 27, 3, 96),
      new THREE.MeshStandardMaterial({ color: C(0x1d1d20), metalness: 0.2, roughness: 0.4 }),
    );
    bezel.position.set(0, PY + 2.1, -59);
    bezel.castShadow = true;
    top.add(bezel);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(24.5, 1.2, 16, 96),
      new THREE.MeshStandardMaterial({ color: C(0x0a0a0b), roughness: 0.3, metalness: 0.4 }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.set(0, PY + 3.6, -59);
    top.add(ring);
    const screen = new THREE.Mesh(new THREE.CircleGeometry(23.4, 96), new THREE.MeshBasicMaterial({ map: mats.oledTexture, toneMapped: false }));
    screen.rotation.x = -Math.PI / 2;
    screen.position.set(0, PY + 3.65, -59);
    top.add(screen);
    const glass = new THREE.Mesh(
      new THREE.CircleGeometry(23.4, 96),
      new THREE.MeshPhysicalMaterial({
        color: C(0x000000),
        metalness: 0,
        roughness: 0.05,
        transparent: true,
        opacity: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
      }),
    );
    glass.rotation.x = -Math.PI / 2;
    glass.position.set(0, PY + 3.75, -59);
    top.add(glass);
  }

  // keys
  const controls: ControlNode[] = [];
  const addLed = (g: THREE.Group, w: number, d: number, h: number, kind: "pad" | "key") => {
    const mat = new THREE.MeshBasicMaterial({
      map: kind === "pad" ? masks.pad : masks.key,
      color: new THREE.Color(kind === "pad" ? P.padInk : "#ff9f3a"),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      toneMapped: false,
      blending: THREE.AdditiveBlending,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(kind === "pad" ? w - 1.5 : w * 0.7, kind === "pad" ? d - 1.5 : 2.4), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(0, h + 0.07, kind === "pad" ? 0 : -d / 2 + 1.7);
    m.visible = false;
    m.raycast = () => {};
    g.add(m);
    return m;
  };
  const addKey = (
    id: ControlId,
    x: number,
    z: number,
    w: number,
    d: number,
    h: number,
    mat: THREE.Material,
    label: string,
    labelColor: string,
    opts: { r?: number; size?: number; italic?: boolean } = {},
  ) => {
    const g = new THREE.Group();
    g.position.set(x, PY, z);
    g.add(block(w, d, h, opts.r || 2.2, 0.9, mat));
    const lab = decal(
      w - 1.5,
      d - 1.5,
      (c, lw, ld) => glowText(c, label, lw / 2, ld / 2, opts.size || 2.6, labelColor, "center", !!opts.italic),
      P.glow && labelColor !== P.bankInk && labelColor !== P.recInk,
    );
    lab.position.y = h + 0.03;
    g.add(lab);
    const led = addLed(g, w, d, h, "key");
    top.add(g);
    controls.push({ id, group: g, rest: PY, depth: Math.min(1.6, h * 0.35), kind: "key", w, d, led });
  };
  // effect keys around the display
  (["FILTER\n+DRIVE", "RESONANT", "DELAY"] as const).forEach((t, i) =>
    addKey(`fx${i + 1}` as ControlId, -52, -75 + i * 16, 32, 12.5, 5, mats.rubber, t, P.ink, { italic: true, size: 3.1, r: 4 }),
  );
  (["ISOLATE", "STUTTER\nLOOP", "MORE FX"] as const).forEach((t, i) =>
    addKey(`fx${i + 4}` as ControlId, 52, -75 + i * 16, 32, 12.5, 5, mats.rubber, t, P.ink, { italic: true, size: 3.1, r: 4 }),
  );
  // row A
  (
    [
      ["patternSelect", "PATTERN\nSELECT", -72],
      ["patternEdit", "PATTERN\nEDIT", -55],
      ["recSetup", "REC\nSETUP", -38],
    ] as const
  ).forEach(([id, t, x], i) => addKey(id, x, -25, 15, 9.5, 4, mats.rubber, t, i === 2 ? P.inkAlt : P.ink, { size: 2.3 }));
  (
    [
      ["startEnd", "START/\nEND", -17],
      ["pitchSpeed", "PITCH/\nSPEED", 0],
      ["mark", "MARK", 17],
    ] as const
  ).forEach(([id, t, x]) => addKey(id, x, -25, 15, 9.5, 4, mats.rubber, t, P.ink, { size: 2.3 }));

  // push encoder
  const encoderGroup = new THREE.Group();
  encoderGroup.position.set(68, PY, -24);
  {
    const sk = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6, 8, 48), M.knob);
    sk.position.y = 4;
    sk.castShadow = true;
    encoderGroup.add(sk);
    const cp = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 5.6, 2.5, 48), M.knobTop);
    cp.position.y = 9.2;
    cp.castShadow = true;
    encoderGroup.add(cp);
    top.add(encoderGroup);
  }
  const encoder: ControlNode = { id: "encoder", group: encoderGroup, rest: PY, depth: 1.5, kind: "encoder", w: 12, d: 12, led: null };
  controls.push(encoder);

  // row B and C, laid out left to right
  let LOOPX = 0,
    ROLLX = 0;
  interface RowItem {
    id: ControlId;
    t: string;
    w: number;
    mat: THREE.Material;
    ink: string;
  }
  const row = (z: number, items: RowItem[], h: number) => {
    let x = -79;
    items.forEach((it) => {
      const cx = x + it.w / 2;
      addKey(it.id, cx, z, it.w, 8.5, h, it.mat, it.t, it.ink, { size: 2.3 });
      if (it.t === "LOOP") LOOPX = cx;
      if (it.t === "ROLL") ROLLX = cx;
      x += it.w + 2.2;
    });
  };
  const rub = (id: ControlId, t: string, w: number, ink = P.ink): RowItem => ({ id, t, w, mat: mats.rubber, ink });
  row(
    -9,
    [
      rub("del", "DEL", 14.5, P.inkAlt),
      { id: "rec", t: "REC", w: 14.5, mat: colored(P.rec), ink: P.recInk },
      { id: "resample", t: "RESAMPLE", w: 18, mat: colored(P.resample), ink: P.recInk },
      rub("bpmSync", "BPM\nSYNC", 14.5),
      rub("gate", "GATE", 14.5),
      rub("loop", "LOOP", 15.5),
      rub("reverse", "REVERSE", 16.5),
      rub("roll", "ROLL", 14.5),
    ],
    3.8,
  );
  const bank = (id: ControlId, t: string): RowItem => ({ id, t, w: 12.6, mat: colored(P.bank), ink: P.bankInk });
  row(
    6,
    [
      rub("exit", "EXIT", 14.5),
      rub("copy", "COPY", 14.5),
      rub("keep", "KEEP", 14.5),
      bank("bankA", "A/F"),
      bank("bankB", "B/G"),
      bank("bankC", "C/H"),
      bank("bankD", "D/I"),
      bank("bankE", "E/J"),
      rub("shift", "SHIFT", 13.6, P.inkAlt),
    ],
    3.6,
  );

  // pads
  const PADS: { x: number; z: number; alt: string }[] = [];
  {
    const tags = ["BEND+", "BPM+", "BEND+", "BPM+", "BEND−", "BPM−", "BEND−", "BPM−", "◂◂", "SYNC", "◂◂", "SYNC", "▸ ❙❙", "CUE", "▸ ❙❙", "CUE"];
    const alts = [
      "VELOCITY",
      "16 LEVELS",
      "CUE",
      "KEYS",
      "SWAP",
      "RESET",
      "LINK",
      "CHOKE",
      "CLICK",
      "PRE-ROLL",
      "TAP",
      "GAIN",
      "SETUP",
      "FILES",
      "PAD SET",
      "FX SET",
    ];
    const fn = [
      ["FX BUS", "WET ONLY"],
      ["LATCH", "PAUSE"],
      ["INPUT", "MONITOR"],
      ["SECOND\nPAD", "PROJECT"],
    ];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 5; c++) {
        const x = -63 + c * 31.5,
          z = 31 + r * 27;
        const isFn = c === 4;
        const i = r * 4 + c;
        const g = new THREE.Group();
        g.position.set(x, PY, z);
        g.add(block(28, 20.5, 7.2, 2.8, 1.4, mats.pad));
        const lab = decal(
          26,
          18.5,
          (cv, lw, ld) => {
            if (isFn) {
              glowText(cv, fn[r]![0]!, lw / 2, ld / 2 - 2, 4.2, P.padInk);
              return;
            }
            glowText(cv, String(i + 1), lw - 2, 4.4, 6, P.padInk, "right");
            cv.strokeStyle = P.padInk;
            cv.lineWidth = 0.35;
            cv.shadowColor = P.padInk;
            cv.shadowBlur = 1.2;
            cv.strokeRect(2, ld - 6, 9.5, 3.6);
            cv.shadowBlur = 0;
            cv.fillStyle = P.padInk;
            cv.font = font(2.1, 800);
            cv.textAlign = "center";
            cv.textBaseline = "middle";
            cv.fillText(tags[i]!, 6.75, ld - 4.2);
          },
          true,
        );
        lab.position.y = 7.25;
        g.add(lab);
        const led = addLed(g, 28, 20.5, 7.3, "pad");
        top.add(g);
        controls.push({ id: isFn ? FN_IDS[r]! : PAD_IDS[i]!, group: g, rest: PY, depth: 2.2, kind: "pad", w: 28, d: 20.5, led });
        PADS.push({ x, z, alt: isFn ? fn[r]![1]! : alts[i]! });
      }
    }
  }

  // printed legends on the faceplate (after keys and pads, which set the positions)
  {
    const print = decal(
      PW,
      PD,
      (g) => {
        const ink = P.print,
          dim = P.printDim;
        const cx = (x: number) => x + PW / 2,
          cz = (z: number) => z + PD / 2;
        g.textBaseline = "middle";
        g.fillStyle = ink;
        g.font = font(6.5, 800);
        g.textAlign = "left";
        g.fillText("SLAB", cx(-70), cz(-121));
        g.fillStyle = P.model;
        g.font = font(6.5, 800, true);
        g.textAlign = "right";
        g.fillText("PORTA-16", cx(70), cz(-121));
        g.fillStyle = ink;
        g.font = font(3.2, 700);
        g.textAlign = "center";
        ["VOLUME", "CTRL 1", "CTRL 2", "CTRL 3"].forEach((t, i) => g.fillText(t, cx(-57 + i * 38), cz(-113.5)));
        g.fillStyle = dim;
        g.font = font(2.6, 600);
        ["MIN · MAX", "CUTOFF", "RESONANCE", "DRIVE"].forEach((t, i) => g.fillText(t, cx(-57 + i * 38), cz(-84.5)));
        const bracket = (x0: number, x1: number, z: number, name: string) => {
          g.strokeStyle = dim;
          g.lineWidth = 0.3;
          g.beginPath();
          g.moveTo(cx(x0), cz(z + 1.6));
          g.lineTo(cx(x0), cz(z));
          g.lineTo(cx(x1), cz(z));
          g.lineTo(cx(x1), cz(z + 1.6));
          g.stroke();
          g.fillStyle = ink;
          g.font = font(2.6, 700);
          g.textAlign = "left";
          g.fillText(name, cx(x0 + 1), cz(z - 1.6));
        };
        bracket(-80, -30, -33, "PATTERN");
        bracket(-25, 25, -33, "SAMPLE EDIT");
        g.textAlign = "center";
        g.fillStyle = ink;
        g.font = font(2.6, 700);
        g.fillText("PUSH ENTER", cx(68), cz(-34));
        g.fillStyle = dim;
        g.font = font(2.2, 700);
        (
          [
            ["UNDO", -72, -18.2],
            ["CHOP", -17, -18.2],
            ["ENVELOPE", 0, -18.2],
            ["PING-PONG", LOOPX, -2.6],
            ["ROLL SET", ROLLX, -2.6],
            ["PATTERN STOP", -71.75, 12.4],
            ["CURRENT PAD", -39.5, 12.4],
          ] as const
        ).forEach(([t, x, z]) => g.fillText(t, cx(x), cz(z)));
        PADS.forEach((p) => {
          g.strokeStyle = P.box;
          g.lineWidth = 0.25;
          g.strokeRect(cx(p.x - 13.5), cz(p.z + 11.6), 27, 3.2);
          g.fillStyle = P.boxInk;
          g.font = font(2.1, 700);
          g.fillText(p.alt, cx(p.x), cz(p.z + 13.25));
        });
      },
      false,
    );
    print.position.y = PY + 0.05;
    print.raycast = () => {};
    top.add(print);
  }

  // front edge jacks (on the shell's front face)
  {
    const zf = D / 2 + 0.3,
      y = H_FRONT * 0.5;
    const jack = (x: number, r: number) => {
      const n = new THREE.Mesh(new THREE.CylinderGeometry(r + 1.2, r + 1.2, 1.2, 32), M.jack);
      n.rotation.x = Math.PI / 2;
      n.position.set(x, y, zf);
      device.add(n);
      const h = new THREE.Mesh(new THREE.CircleGeometry(r, 32), M.hole);
      h.position.set(x, y, zf + 0.62);
      device.add(h);
    };
    jack(-58, 3.2);
    jack(-44, 1.8);
    jack(64, 3.2);
    const gain = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 5, 32), M.knob);
    gain.rotation.x = Math.PI / 2;
    gain.position.set(10, y, zf + 2.5);
    device.add(gain);
    const sw = new THREE.Mesh(new THREE.BoxGeometry(9, 3.5, 1.5), mats.trough);
    sw.position.set(36, y, zf + 0.6);
    device.add(sw);
    const lab = decal(
      150,
      8,
      (g) => {
        g.fillStyle = "#8c8b87";
        g.font = font(2.6, 700);
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText("PHONES", -51 + 75, 4);
        g.fillText("GAIN", 10 + 75, 4);
        g.fillText("MIC / GUITAR", 36 + 75, 4);
        g.fillText("INPUT", 64 + 75, 4);
      },
      false,
    );
    lab.rotation.x = 0;
    lab.position.set(0, H_FRONT - 7, zf + 0.05);
    device.add(lab);
  }

  device.position.y = 0.5;
  return {
    group: device,
    controls,
    knobs,
    encoder,
    dispose() {
      device.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        const mat = m.material as (THREE.Material & { map?: THREE.Texture | null }) | undefined;
        if (mat && mat.map && mat.map !== mats.oledTexture && mat.map !== masks.pad && mat.map !== masks.key) mat.map.dispose();
      });
    },
  };
}

export interface SkinMaterials {
  plate: THREE.Material;
  shell: THREE.Material;
  trough: THREE.Material;
  rubber: THREE.Material;
  pad: THREE.Material;
  oledTexture: THREE.Texture;
}
