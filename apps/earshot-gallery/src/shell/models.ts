import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { glowTexture, woodTexture } from "./textures";
import { LAYOUT, type ExhibitId } from "./types";

export const EXHIBIT_COLOR: Record<ExhibitId, string> = { radio: "#ff6a3d", bird: "#5fd4c0", fountain: "#8fa2ff" };
export const AMBER = "#e8b04a";

type Std = THREE.MeshStandardMaterial;
const std = (color: string, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.6, metalness: 0, ...o });

function mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0): THREE.Mesh {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

/** Dims an exhibit's standard materials and adds emissive glow while it sounds. */
class Dimmer {
  private mats: { m: Std; color: THREE.Color; emissive: THREE.Color; ei: number }[] = [];
  constructor(root: THREE.Object3D) {
    const seen = new Set<Std>();
    root.traverse((o) => {
      const me = o as THREE.Mesh;
      if (!me.isMesh) return;
      const m = me.material as Std;
      if (!m.isMeshStandardMaterial || seen.has(m)) return;
      seen.add(m);
      this.mats.push({ m, color: m.color.clone(), emissive: m.emissive.clone(), ei: m.emissiveIntensity });
    });
  }
  apply(dim: number, glow: number) {
    for (const e of this.mats) {
      e.m.color.copy(e.color).multiplyScalar(dim);
      const lit = e.emissive.r + e.emissive.g + e.emissive.b > 0;
      e.m.emissiveIntensity = lit ? (e.ei + glow * 0.9) * dim : e.ei;
    }
  }
}

class Rings {
  readonly group = new THREE.Group();
  private meshes: THREE.Mesh[] = [];
  constructor(
    color: string,
    private r0: number,
    private r1: number,
    y: number,
  ) {
    const geo = new THREE.RingGeometry(0.96, 1, 96).rotateX(-Math.PI / 2);
    for (let i = 0; i < 3; i++) {
      const m = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false }),
      );
      m.visible = false;
      this.meshes.push(m);
      this.group.add(m);
    }
    this.group.position.y = y;
  }
  update(t: number, level: number, dim: number) {
    this.meshes.forEach((m, i) => {
      const p = (t * 0.55 + i / 3) % 1;
      const e = 1 - (1 - p) * (1 - p);
      m.scale.setScalar(lerp(this.r0, this.r1, e));
      const fade = Math.min(1, p / 0.08);
      (m.material as THREE.MeshBasicMaterial).opacity = Math.min(1, level * 0.9) * 0.8 * Math.pow(1 - p, 1.4) * fade * dim;
      m.visible = level > 0.01;
    });
  }
}

export interface Exhibit {
  id: ExhibitId;
  object: THREE.Group;
  hit: THREE.Mesh;
  /** zero-size root of the in-scene label (CSS2D anchor) */
  placard: HTMLDivElement;
  /** the paper card inside it */
  card: HTMLElement;
  setInfo(info: ExhibitInfo): void;
  setLevel(level: number): void;
  setMuted(muted: boolean): void;
  setSelected(selected: boolean): void;
  update(t: number, dt: number): void;
}

interface ExhibitOpts {
  id: ExhibitId;
  object: THREE.Group;
  model: THREE.Object3D;
  hit: THREE.Mesh;
  name: string;
  placardAt: [number, number, number];
  ring: [number, number, number]; // r0, r1, y
  light: [number, number, number];
  tick?: (t: number, dt: number, level: number) => void;
}

/** What an exhibit's label says; the app feeds it, the shell only lays it out. */
export interface ExhibitInfo {
  /** what it is, before the distance while not picked ("Stationary") */
  kind: string;
  /** live distance and direction ("2.0 m · Front left 40°") */
  where: string;
  /** one sentence, shown only while picked */
  detail?: string;
  /** link shown only while picked */
  action?: { text: string; onClick: () => void };
  /** quiet text after the action link ("or drag the radio") */
  alt?: string;
}

const el = (tag: string, cls: string, parent?: HTMLElement): HTMLElement => {
  const e = document.createElement(tag);
  e.className = cls;
  parent?.append(e);
  return e;
};
const setText = (e: HTMLElement, text: string) => {
  if (e.textContent !== text) e.textContent = text;
};

/** A cream paper museum label: zero-size root at the anchor, the card floats above it and a thin stem runs down to the point. */
function makePlacard(name: string) {
  const root = el("div", "sg-plac") as HTMLDivElement;
  const card = el("div", "sg-card", root);
  const head = el("div", "sg-card-head", card);
  const title = el("h3", "sg-card-name", head);
  title.textContent = name;
  const meta = el("span", "sg-card-meta", head);
  const line = el("p", "sg-card-line", card);
  const act = el("div", "sg-card-act", card);
  const link = el("button", "sg-card-link", act) as HTMLButtonElement;
  link.type = "button";
  const alt = el("span", "sg-card-alt", act);
  el("i", "sg-stem", root);
  meta.hidden = true;
  act.hidden = true;
  let onClick: (() => void) | undefined;
  link.addEventListener("click", () => onClick?.());
  let info: ExhibitInfo | null = null;
  let selected = false;
  const render = () => {
    if (!info) return;
    root.classList.toggle("is-selected", selected);
    if (selected) {
      setText(meta, info.where);
      setText(line, info.detail ?? "");
      line.hidden = !info.detail;
      meta.hidden = false;
      act.hidden = !info.action;
      setText(link, info.action?.text ?? "");
      setText(alt, info.alt ?? "");
      onClick = info.action?.onClick;
    } else {
      meta.hidden = true;
      act.hidden = true;
      line.hidden = false;
      setText(line, `${info.kind} · ${info.where}`);
    }
  };
  render();
  return {
    root,
    card,
    setInfo(next: ExhibitInfo) {
      info = next;
      render();
    },
    setSelected(s: boolean) {
      selected = s;
      render();
    },
  };
}

function makeExhibit(o: ExhibitOpts): Exhibit {
  const color = EXHIBIT_COLOR[o.id];
  const dimmer = new Dimmer(o.model);
  const rings = new Rings(color, o.ring[0], o.ring[1], o.ring[2]);
  const light = new THREE.PointLight(color, 0, 4.5, 2);
  light.position.set(...o.light);
  const plac = makePlacard(o.name);
  const placard = plac.root;
  const label = new CSS2DObject(placard);
  label.position.set(...o.placardAt);
  o.object.add(rings.group, light, label);

  let level = 0;
  let shown = 0;
  let dim = 1;
  let dimTarget = 1;
  return {
    id: o.id,
    object: o.object,
    hit: o.hit,
    placard,
    card: plac.card,
    setInfo: plac.setInfo,
    setLevel: (l) => void (level = Math.max(0, Math.min(1, l))),
    setMuted: (m) => void (dimTarget = m ? 0.32 : 1),
    setSelected: plac.setSelected,
    update(t, dt) {
      const k = 1 - Math.exp(-dt * 8);
      shown += (level - shown) * k;
      dim += (dimTarget - dim) * k;
      dimmer.apply(dim, shown);
      rings.update(t, shown, dim);
      light.intensity = shown * 2.2 * dim;
      placard.classList.toggle("is-dim", dim < 0.6);
      o.tick?.(t, dt, shown);
    },
  };
}

/* ───────────────────────── radio ───────────────────────── */

export function buildRadio(): Exhibit {
  const g = new THREE.Group();
  g.name = "radio";
  const m = new THREE.Group();
  g.add(m);
  const body = std("#ff6a3d", { roughness: 0.42, emissive: "#ff5a2a", emissiveIntensity: 0.08 });
  const dark = std("#2a130c", { roughness: 0.8 });
  const cream = std("#f1e4c8", { roughness: 0.5, emissive: "#f1e4c8", emissiveIntensity: 0.0 });
  const trim = std("#d9532c", { roughness: 0.5 });

  m.add(mesh(new RoundedBoxGeometry(0.38, 0.23, 0.15, 5, 0.035), body, 0, 0.125, 0));
  for (const x of [-0.14, 0.14]) m.add(mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.015, 12), dark, x, 0.0075, 0));
  const grille = mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.012, 32), dark, -0.085, 0.125, 0.076);
  grille.rotation.x = Math.PI / 2;
  m.add(grille);
  for (let i = -3; i <= 3; i++) m.add(mesh(new THREE.BoxGeometry(0.11, 0.004, 0.004), trim, -0.085, 0.125 + i * 0.016, 0.083));
  m.add(mesh(new THREE.BoxGeometry(0.085, 0.05, 0.006), cream, 0.098, 0.17, 0.077));
  m.add(mesh(new THREE.BoxGeometry(0.075, 0.004, 0.004), dark, 0.098, 0.17, 0.081));
  for (const x of [0.07, 0.13]) {
    const k = mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.018, 20), dark, x, 0.09, 0.08);
    k.rotation.x = Math.PI / 2;
    m.add(k);
    m.add(mesh(new THREE.BoxGeometry(0.004, 0.02, 0.004), cream, x, 0.093, 0.0905));
  }
  const handle = mesh(new THREE.TorusGeometry(0.1, 0.007, 8, 24, Math.PI), dark, 0, 0.24, 0);
  m.add(handle);
  const ant = mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.34, 6), cream, 0.13, 0.4, -0.04);
  ant.rotation.z = -0.5;
  m.add(ant);
  m.add(mesh(new THREE.SphereGeometry(0.012, 10, 8), cream, 0.215, 0.555, -0.04));

  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.35, 0.28), new THREE.MeshBasicMaterial());
  hit.position.y = 0.17;
  hit.visible = false;
  g.add(hit);

  return makeExhibit({
    id: "radio",
    object: g,
    model: m,
    hit,
    name: "Radio",
    placardAt: [0, 0.72, 0],
    ring: [0.28, 1.35, 0.012],
    light: [0, 0.4, 0.2],
  });
}

/* ───────────────────────── bird ───────────────────────── */

export function buildBird() {
  const g = new THREE.Group();
  g.name = "bird";
  const m = new THREE.Group();
  g.add(m);
  const teal = std("#5fd4c0", { roughness: 0.45, emissive: "#37b8a4", emissiveIntensity: 0.55 });
  const deep = std("#2a8f80", { roughness: 0.5, emissive: "#1d7a6c", emissiveIntensity: 0.3 });
  const beak = std("#f1e4c8", { roughness: 0.5, emissive: "#f1e4c8", emissiveIntensity: 0.2 });

  const body = mesh(new THREE.SphereGeometry(1, 20, 14), teal);
  body.scale.set(0.075, 0.07, 0.19);
  m.add(body);
  const head = mesh(new THREE.SphereGeometry(0.055, 16, 12), teal, 0, 0.03, 0.17);
  m.add(head);
  const bk = mesh(new THREE.ConeGeometry(0.018, 0.07, 8), beak, 0, 0.022, 0.24);
  bk.rotation.x = Math.PI / 2;
  m.add(bk);
  const tail = mesh(new THREE.BoxGeometry(0.1, 0.008, 0.16), deep, 0, 0.005, -0.25);
  tail.rotation.x = 0.1;
  m.add(tail);
  const wings: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(s * 0.05, 0.03, 0.02);
    const w = mesh(new THREE.BoxGeometry(0.42, 0.008, 0.2), deep, s * 0.21, 0, 0);
    w.scale.set(1, 1, 1);
    pivot.add(w);
    const tip = mesh(new THREE.BoxGeometry(0.16, 0.007, 0.13), teal, s * 0.46, 0, -0.03);
    pivot.add(tip);
    m.add(pivot);
    wings.push(pivot);
  }
  m.rotation.z = 0.22;
  const owl = new THREE.Group();
  const plum = std("#955fb2", { emissive: "#712981", emissiveIntensity: 0.55 });
  const amber = std("#ffbc47", { emissive: "#ffae22", emissiveIntensity: 0.6 });
  const iris = std("#181326");
  const breast = mesh(new THREE.SphereGeometry(0.146, 20, 16), plum);
  breast.scale.z = 1.35;
  owl.add(breast, mesh(new THREE.SphereGeometry(0.162, 20, 16), plum, 0, 0.082, 0.14));
  for (const side of [-1, 1]) {
    owl.add(mesh(new THREE.ConeGeometry(0.06, 0.125, 8), plum, 0.104 * side, 0.215, 0.13));
    owl.add(mesh(new THREE.SphereGeometry(0.067, 14, 10), amber, 0.07 * side, 0.11, 0.267));
    owl.add(mesh(new THREE.SphereGeometry(0.038, 14, 10), iris, 0.07 * side, 0.122, 0.311));
  }
  owl.visible = false;
  m.add(owl);

  const hit = new THREE.Mesh(new THREE.SphereGeometry(0.55, 12, 8), new THREE.MeshBasicMaterial());
  hit.visible = false;
  g.add(hit);

  const exhibit = makeExhibit({
    id: "bird",
    object: g,
    model: m,
    hit,
    name: "Bird",
    placardAt: [0, 0.62, 0],
    ring: [0.35, 1.6, 0],
    light: [0, 0.3, 0],
    tick(t, _dt, level) {
      const f = Math.sin(t * (9 + level * 4)) * (0.55 + level * 0.3);
      wings[0]!.rotation.z = f;
      wings[1]!.rotation.z = -f;
    },
  });
  return {
    ...exhibit,
    setOwl(on: boolean) {
      owl.visible = on;
      body.visible = head.visible = bk.visible = tail.visible = !on;
      for (const wing of wings)
        for (const feather of wing.children) (feather as THREE.Mesh).material = on ? plum : feather === wing.children[0] ? deep : teal;
    },
  };
}

/* ───────────────────────── fountain ───────────────────────── */

export function buildFountain() {
  const g = new THREE.Group();
  g.name = "fountain";
  const m = new THREE.Group();
  g.add(m);
  const stone = std("#3a342d", { roughness: 0.85 });
  const stoneD = std("#2a2621", { roughness: 0.9 });
  const water = std("#3f4f9a", { roughness: 0.1, metalness: 0.3, emissive: "#3a4bb0", emissiveIntensity: 0.28 });

  m.add(mesh(new THREE.CylinderGeometry(0.95, 1.0, 0.1, 48), stoneD, 0, 0.05, 0));
  const wall = mesh(new THREE.CylinderGeometry(0.86, 0.9, 0.34, 48, 1, true), stone, 0, 0.27, 0);
  (wall.material as Std).side = THREE.DoubleSide;
  m.add(wall);
  const rim = mesh(new THREE.TorusGeometry(0.88, 0.05, 10, 64), stone, 0, 0.44, 0);
  rim.rotation.x = Math.PI / 2;
  m.add(rim);
  m.add(mesh(new THREE.CylinderGeometry(0.8, 0.8, 0.02, 48), water, 0, 0.34, 0));
  const spout = new THREE.Group();
  spout.add(
    mesh(new THREE.CylinderGeometry(0.07, 0.1, 0.72, 16), stone, 0, 0.7, 0),
    mesh(new THREE.CylinderGeometry(0.2, 0.1, 0.08, 24), stone, 0, 1.06, 0),
  );
  m.add(spout);
  const surface = new THREE.RingGeometry(0.001, 0.81, 64, 24).rotateX(-Math.PI / 2);
  const waves = mesh(surface, std("#24798c", { emissive: "#104252", emissiveIntensity: 0.48, roughness: 0.2, side: THREE.DoubleSide }), 0, 0.42, 0);
  waves.visible = false;
  m.add(waves);

  let playable = false,
    surf = false;
  const N = 160;
  const pos = new Float32Array(N * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  const pm = new THREE.PointsMaterial({
    color: "#cfd8ff",
    size: 0.075,
    map: glowTexture(),
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const drops = new THREE.Points(geo, pm);
  drops.frustumCulled = false;
  g.add(drops);

  const hit = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.0, 1.9, 16), new THREE.MeshBasicMaterial());
  hit.position.y = 0.95;
  hit.visible = false;
  g.add(hit);

  const exhibit = makeExhibit({
    id: "fountain",
    object: g,
    model: m,
    hit,
    name: "Fountain",
    placardAt: [0, 1.8, 0],
    ring: [1.0, 2.5, 0.015],
    light: [0, 1.4, 0],
    tick(t, _dt, level) {
      if (waves.visible) {
        const points = surface.attributes.position!;
        for (let i = 0; i < points.count; i++) {
          const phase = points.getZ(i) * 9 + points.getX(i) * 2 - t * 3.1;
          const edge = 1 - THREE.MathUtils.smoothstep(Math.hypot(points.getX(i), points.getZ(i)), 0.53, 0.81);
          points.setY(
            i,
            edge *
              (surf
                ? (0.018 + level * 0.096) * Math.sin(phase)
                : 0.013 * Math.cos(phase + points.getX(i) * 6) * Math.sin(t * 2 + points.getZ(i) * 10)),
          );
        }
        points.needsUpdate = true;
        surface.computeVertexNormals();
        if (surf) return;
      }
      const arms = 6;
      for (let i = 0; i < N; i++) {
        const jet = i % (arms + 1);
        const s = (t * (0.7 + 0.1 * level) + (i / N) * 7.3 + ((i * 0.618) % 1)) % 1;
        const up = 4 * s * (1 - s);
        if (playable) {
          const a = -0.7 + (i % 5) * 0.35;
          const r = 0.78 - 0.26 * s;
          pos[i * 3] = Math.sin(a) * r;
          pos[i * 3 + 1] = 0.41 + up * (0.14 + 0.12 * level);
          pos[i * 3 + 2] = -Math.cos(a) * r;
        } else if (jet === 0) {
          pos[i * 3] = Math.sin(i * 12.9) * 0.03;
          pos[i * 3 + 1] = 1.1 + up * (0.85 + 0.2 * level);
          pos[i * 3 + 2] = Math.cos(i * 7.7) * 0.03;
        } else {
          const a = ((jet - 1) / arms) * Math.PI * 2 + 0.3;
          const r = 0.05 + s * 0.72;
          pos[i * 3] = Math.cos(a) * r;
          pos[i * 3 + 1] = 1.1 + up * 0.55 - s * 0.55 * (1 - s) * 0;
          pos[i * 3 + 2] = Math.sin(a) * r;
        }
      }
      geo.attributes.position!.needsUpdate = true;
    },
  });
  return {
    ...exhibit,
    setPlayable(on: boolean) {
      playable = on;
      g.scale.set(on ? 1.34 : 1, 1, on ? 1.34 : 1);
      hit.position.y = on ? 0.26 : 0.95;
      hit.scale.y = on ? 0.28 : 1;
      waves.visible = on || surf;
      spout.visible = !on && !surf;
      drops.visible = !surf;
    },
    setSurf(on: boolean) {
      surf = on;
      waves.visible = playable || on;
      drops.visible = !on;
      spout.visible = !on && !playable;
    },
  };
}

/* ───────────────── turntable, table, visitor ───────────────── */

export function buildTurntable(): { plinth: THREE.Group; turntable: THREE.Group } {
  const L = LAYOUT.turntable;
  const plinth = new THREE.Group();
  plinth.position.set(L.x, 0, L.z);
  plinth.add(mesh(new THREE.CylinderGeometry(L.radius + 0.1, L.radius + 0.16, 0.16, 64), std("#241f1a", { roughness: 0.7 }), 0, 0.08, 0));

  const turntable = new THREE.Group();
  turntable.name = "turntable";
  turntable.position.set(L.x, 0, L.z);
  const platter = mesh(
    new THREE.CylinderGeometry(L.radius, L.radius, L.platterTop - 0.16, 64),
    std("#332c25", { roughness: 0.45, metalness: 0.15 }),
    0,
    0.16 + (L.platterTop - 0.16) / 2,
    0,
  );
  turntable.add(platter);
  // marks that make the rotation readable
  const markMat = new THREE.MeshBasicMaterial({ color: "#ff9c7a", toneMapped: false, transparent: true, opacity: 0.8 });
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const dot = new THREE.Mesh(new THREE.BoxGeometry(i % 6 === 0 ? 0.05 : 0.02, 0.004, 0.012), markMat);
    dot.position.set(Math.cos(a) * (L.radius - 0.07), L.platterTop + 0.002, Math.sin(a) * (L.radius - 0.07));
    dot.rotation.y = -a;
    turntable.add(dot);
  }
  const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.004, 0.012), markMat);
  spoke.position.set(-0.05, L.platterTop + 0.002, 0);
  turntable.add(spoke);
  turntable.add(
    mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 16), std("#9a917f", { metalness: 0.6, roughness: 0.3 }), 0, L.platterTop + 0.015, 0),
  );
  return { plinth, turntable };
}

export function buildTable(aniso: number): {
  table: THREE.Group;
  tableSpot: THREE.Object3D;
  hint: THREE.Object3D;
  hintMat: THREE.LineDashedMaterial;
  /** the label's card and its one text line */
  card: HTMLElement;
  sub: HTMLElement;
  label: CSS2DObject;
} {
  const T = LAYOUT.table;
  const table = new THREE.Group();
  table.name = "table";
  table.position.set(T.x, 0, T.z);
  const wood = std("#8f7e68", { map: woodTexture(aniso), roughness: 0.62 });
  const woodD = std("#6a4526", { roughness: 0.7 });
  table.add(mesh(new RoundedBoxGeometry(1.3, 0.06, 0.8, 3, 0.012), wood, 0, T.topY - 0.03, 0));
  for (const [x, z] of [
    [-0.58, -0.34],
    [0.58, -0.34],
    [-0.58, 0.34],
    [0.58, 0.34],
  ] as const)
    table.add(mesh(new THREE.BoxGeometry(0.06, T.topY - 0.06, 0.06), woodD, x, (T.topY - 0.06) / 2, z));
  const tableSpot = new THREE.Object3D();
  tableSpot.name = "tableSpot";
  tableSpot.position.set(0, T.topY, 0);
  table.add(tableSpot);

  // dashed amber outline of the empty spot
  const pts = [
    new THREE.Vector3(-0.3, 0, -0.2),
    new THREE.Vector3(0.3, 0, -0.2),
    new THREE.Vector3(0.3, 0, 0.2),
    new THREE.Vector3(-0.3, 0, 0.2),
    new THREE.Vector3(-0.3, 0, -0.2),
  ];
  const lg = new THREE.BufferGeometry().setFromPoints(pts);
  const hintMat = new THREE.LineDashedMaterial({ color: AMBER, dashSize: 0.05, gapSize: 0.045, transparent: true, opacity: 0.7, toneMapped: false });
  const line = new THREE.Line(lg, hintMat);
  line.computeLineDistances();
  line.position.set(0, T.topY + 0.004, 0);
  table.add(line);

  const tp = makePlacard("Table");
  tp.root.classList.add("sg-plac-table");
  const sub = tp.card.querySelector<HTMLElement>(".sg-card-line")!;
  setText(sub, "Drop the radio here");
  const label = new CSS2DObject(tp.root);
  label.position.set(0, T.topY + 0.3, 0);
  table.add(label);
  return { table, tableSpot, hint: line, hintMat, card: tp.card, sub, label };
}

export function buildVisitor(): { visitor: THREE.Group; head: THREE.Object3D; figure: THREE.Group; headMesh: THREE.Group; label: CSS2DObject } {
  const visitor = new THREE.Group();
  visitor.name = "visitor";
  const figure = new THREE.Group();
  visitor.add(figure);
  const skin = std("#ede6d6", { roughness: 0.6, emissive: "#6b6455", emissiveIntensity: 0.4 });
  figure.add(mesh(new THREE.CapsuleGeometry(0.19, 0.98, 6, 16), skin, 0, 0.78, 0));
  const blob = new THREE.Mesh(
    new THREE.CircleGeometry(0.34, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: "#000", transparent: true, opacity: 0.55, depthWrite: false }),
  );
  blob.position.y = 0.012;
  figure.add(blob);
  // view fan on the floor, shows where the visitor faces
  const fan = new THREE.Shape();
  fan.moveTo(0, 0);
  fan.absarc(0, 0, 2.4, Math.PI / 2 - 0.55, Math.PI / 2 + 0.55, false);
  fan.lineTo(0, 0);
  const fanMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(fan, 24).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({
      color: "#ede6d6",
      transparent: true,
      opacity: 0.07,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    }),
  );
  fanMesh.position.y = 0.02;
  figure.add(fanMesh);

  const head = new THREE.Object3D();
  head.name = "head";
  head.position.set(0, LAYOUT.eye, 0);
  visitor.add(head);
  const headMesh = new THREE.Group();
  headMesh.add(mesh(new THREE.SphereGeometry(0.115, 20, 16), skin));
  const nose = mesh(new THREE.ConeGeometry(0.03, 0.08, 10), std("#0c0b0a"), 0, -0.01, -0.14);
  nose.rotation.x = -Math.PI / 2;
  headMesh.add(nose);
  const hp = std("#1a1611", { roughness: 0.5 });
  const band = mesh(new THREE.TorusGeometry(0.125, 0.012, 8, 28, Math.PI), hp, 0, 0, 0);
  headMesh.add(band);
  for (const s of [-1, 1]) {
    const cup = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 18), hp, s * 0.125, 0, 0);
    cup.rotation.z = Math.PI / 2;
    headMesh.add(cup);
  }
  head.add(headMesh);

  const you = document.createElement("div");
  you.className = "sg-plac sg-plac-you";
  you.textContent = "You";
  const label = new CSS2DObject(you);
  label.position.set(0, 0.42, 0);
  head.add(label);

  const glow = new THREE.PointLight("#ffe2b0", 0.9, 6, 2);
  glow.position.set(0, 2.1, 0);
  visitor.add(glow);
  return { visitor, head, figure, headMesh, label };
}
