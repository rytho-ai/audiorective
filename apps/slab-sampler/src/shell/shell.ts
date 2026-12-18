import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { buildDevice, createLedMasks, knobAngle, KNOB_DEFAULTS, type ControlNode, type Device, type KnobNode, type SkinMaterials } from "./device";
import { C, createGfx } from "./gfx";
import { ARROW_KEYS, BANK_KEYS, codeOf, KEY_MAP, SPECIAL_KEYS } from "./keyboard";
import { createOled } from "./oled";
import { SKINS } from "./skins";
import type { BankId, BankLetter, ControlId, KnobId, LightState, PressInfo, Shell, ShellOptions, SkinName, ViewName } from "./types";

const VIEWS: Record<ViewName, { pos: [number, number, number]; target: [number, number, number] }> = {
  angle: { pos: [-330, 420, 520], target: [0, 30, 10] },
  top: { pos: [0, 760, 40], target: [0, 30, 0] },
  front: { pos: [0, 120, 640], target: [0, 40, 0] },
  side: { pos: [640, 160, 0], target: [0, 40, 0] },
  screen: { pos: [0, 205, 2], target: [0, 57, -60] },
};

const MIN_DOWN_MS = 90; // a tap still shows the key going down
const KNOB_DRAG_PX = 200; // pointer travel for the full knob range
const ENCODER_STEP_PX = 8; // pointer travel per encoder click

type PressFn = (id: ControlId, info: PressInfo) => void;
type KnobFn = (id: KnobId, value: number) => void;
type EncoderFn = (delta: number) => void;
type BankFn = (bank: BankLetter) => void;

type Pick = { kind: "control"; node: ControlNode; point: THREE.Vector3 } | { kind: "knob"; node: KnobNode };

type Gesture =
  | { kind: "control"; node: ControlNode }
  | { kind: "knob"; node: KnobNode; startY: number; startValue: number }
  | { kind: "encoder"; node: ControlNode; lastY: number; acc: number };

export function createShell(container: HTMLElement, opts: ShellOptions = {}): Shell {
  if (getComputedStyle(container).position === "static") container.style.position = "relative";
  const stage = document.createElement("div");
  stage.style.cssText = "position:absolute;inset:0;overflow:hidden";
  container.appendChild(stage);

  // ---------- renderer, scene, camera ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement;
  canvas.style.cssText = "display:block;width:100%;height:100%;touch-action:none";
  stage.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 5, 5000);

  // The gesture handlers go on before OrbitControls so a press on a control can keep the orbit from starting.
  const ray = new THREE.Raycaster();
  const ptr = new THREE.Vector2();
  const gestures = new Map<number, Gesture>();
  const holders = new Map<ControlId, Set<string>>();

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 200;
  controls.maxDistance = 1800;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.target.set(0, 30, 0);

  // ---------- studio environment for reflections ----------
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.add(new THREE.Mesh(new THREE.BoxGeometry(100, 100, 100), new THREE.MeshBasicMaterial({ color: C(0x2a2a2e), side: THREE.BackSide })));
  const softbox = (w: number, h: number, x: number, y: number, z: number, ry: number, rx: number, c: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: C(c), side: THREE.DoubleSide }));
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    envScene.add(m);
  };
  softbox(60, 20, 0, 49, -10, 0, Math.PI / 2, 0xffffff);
  softbox(30, 40, -49, 10, 0, Math.PI / 2, 0, 0xbfc6d4);
  softbox(30, 30, 49, 15, 20, -Math.PI / 2, 0, 0xffe2c2);
  softbox(80, 10, 0, -10, 49, Math.PI, 0, 0x6a6a70);
  const envTarget = pmrem.fromScene(envScene, 0.04);
  scene.environment = envTarget.texture;

  // ---------- lights (three >= 0.155 has no legacy intensity: x PI keeps the look of the r128 original) ----------
  scene.add(new THREE.HemisphereLight(C(0xdfe4ef), C(0x2a2420), 0.35 * Math.PI));
  const key = new THREE.DirectionalLight(0xffffff, 2.2 * Math.PI);
  key.position.set(-260, 520, 300);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.left = -340;
  key.shadow.camera.right = 340;
  key.shadow.camera.top = 340;
  key.shadow.camera.bottom = -340;
  key.shadow.camera.near = 100;
  key.shadow.camera.far = 1400;
  key.shadow.bias = -0.0004;
  key.shadow.radius = 6;
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xffd9b0, 0.7 * Math.PI);
  rim.position.set(320, 200, -260);
  scene.add(rim);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.ShadowMaterial({ opacity: 0.38 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  // ---------- shared resources ----------
  const gfx = createGfx(renderer);
  const masks = createLedMasks(gfx);
  const oled = createOled();
  const oledTexture = new THREE.CanvasTexture(oled.canvas);
  oledTexture.colorSpace = THREE.SRGBColorSpace;

  // ---------- state ----------
  const knobValues: Record<KnobId, number> = { ...KNOB_DEFAULTS };
  const lights = new Map<ControlId, { state: LightState; color?: string; level: number }>();
  const latchMarks = new Map<ControlId, THREE.Mesh>();
  const BANKS: BankId[] = ["bankA", "bankB", "bankC", "bankD", "bankE"];
  const BANK_LETTERS: BankLetter[] = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"];
  let bankNo = 0; // 0..9: A-E are 0-4, F-J are 5-9; the lit bank key is bankNo % 5
  let bankTarget: number | null = null; // set while `[` `]` press a bank key, so the press selects that exact bank
  const heldAt = new Map<ControlId, number>(); // when a control went down (for the visible minimum)
  const listeners = {
    press: new Set<PressFn>(),
    release: new Set<PressFn>(),
    knob: new Set<KnobFn>(),
    encoder: new Set<EncoderFn>(),
    bank: new Set<BankFn>(),
  };
  const byId = new Map<ControlId, ControlNode>();
  let device: Device | null = null;
  let skin: SkinName = opts.skin ?? "field";
  let encoderAngle = 0;
  let destroyed = false;

  const applyKnob = (k: KnobNode) => {
    k.group.rotation.y = knobAngle(knobValues[k.id]);
  };

  const build = (name: SkinName) => {
    skin = name;
    if (device) {
      scene.remove(device.group);
      device.dispose();
    }
    const k = SKINS[name];
    const mats: SkinMaterials = {
      plate: new THREE.MeshStandardMaterial({
        color: C(k.plate.color),
        metalness: k.plate.metalness,
        roughness: k.plate.roughness,
        roughnessMap: gfx.plateRough,
        bumpMap: gfx.plateBump,
        bumpScale: 0.06,
      }),
      shell: new THREE.MeshStandardMaterial({ color: C(k.shell), metalness: 0, roughness: 0.82, bumpMap: gfx.shellBump, bumpScale: 0.25 }),
      trough: new THREE.MeshStandardMaterial({ color: C(0x0c0c0d), metalness: 0.1, roughness: 0.55 }),
      rubber: new THREE.MeshStandardMaterial({ color: C(k.rubber), metalness: 0, roughness: 0.68 }),
      pad: new THREE.MeshStandardMaterial({ color: C(k.pad), metalness: 0, roughness: 0.72 }),
      oledTexture,
    };
    device = buildDevice({ ...k, mats }, gfx, masks);
    device.knobs.forEach(applyKnob);
    device.encoder.group.rotation.y = encoderAngle;
    byId.clear();
    latchMarks.clear();
    device.controls.forEach((c) => byId.set(c.id, c));
    scene.add(device.group);
    // a control that is down during a rebuild stays visibly down
    for (const id of holders.keys()) heldAt.set(id, heldAt.get(id) ?? performance.now());
  };

  // A thin orange ring around the top of a control that is latched down.
  const makeLatchMark = (c: ControlNode) => {
    const box = new THREE.Box3().setFromObject(c.group);
    const top = c.group.worldToLocal(new THREE.Vector3(0, box.max.y, 0)).y + 0.15;
    const sh = new THREE.Shape();
    const ow = c.w / 2 + 0.9,
      od = c.d / 2 + 0.9,
      iw = c.w / 2 - 0.5,
      id = c.d / 2 - 0.5;
    sh.moveTo(-ow, -od);
    sh.lineTo(ow, -od);
    sh.lineTo(ow, od);
    sh.lineTo(-ow, od);
    const hole = new THREE.Path();
    hole.moveTo(-iw, -id);
    hole.lineTo(-iw, id);
    hole.lineTo(iw, id);
    hole.lineTo(iw, -id);
    sh.holes.push(hole);
    const geo = new THREE.ShapeGeometry(sh);
    geo.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: "#ffb13a", depthTest: false, toneMapped: false }));
    m.position.y = top;
    m.renderOrder = 20;
    c.group.add(m);
    latchMarks.set(c.id, m);
    return m;
  };

  // ---------- events ----------
  const emitPress = (ev: "press" | "release", id: ControlId, info: PressInfo) => listeners[ev].forEach((fn) => fn(id, info));
  const pressControl = (id: ControlId, source: string, velocity: number) => {
    let set = holders.get(id);
    if (!set) {
      set = new Set();
      holders.set(id, set);
    }
    if (set.has(source)) return;
    const first = set.size === 0;
    set.add(source);
    if (!first) return;
    heldAt.set(id, performance.now());
    emitPress("press", id, { velocity });
    const bi = BANKS.indexOf(id as BankId);
    if (bi >= 0) {
      // bank key: selects A-E; the lit key again, or shift + key, goes to the other half (F-J / back to A-E)
      const other = (bankNo + 5) % 10;
      const n = bankTarget ?? (bi === bankNo % 5 ? other : holders.has("shift") ? (bi + (bankNo < 5 ? 5 : 0)) % 10 : bi);
      bankNo = n;
      listeners.bank.forEach((fn) => fn(BANK_LETTERS[n]!));
    }
  };
  const releaseControl = (id: ControlId, source: string) => {
    const set = holders.get(id);
    if (!set || !set.delete(source)) return;
    if (set.size > 0) return;
    holders.delete(id);
    emitPress("release", id, { velocity: 1 });
  };
  const sourceOf = (pointerId: number) => `pointer:${pointerId}`;
  const LATCH = "latch";

  const setRay = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, camera);
  };
  const pick = (e: { clientX: number; clientY: number }): Pick | null => {
    if (!device) return null;
    setRay(e);
    const nodes: Array<{ obj: THREE.Object3D; pick: (hit: THREE.Intersection) => Pick }> = [
      ...device.controls.map((node) => ({ obj: node.group, pick: (hit: THREE.Intersection): Pick => ({ kind: "control", node, point: hit.point }) })),
      ...device.knobs.map((node) => ({ obj: node.group, pick: (): Pick => ({ kind: "knob", node }) })),
    ];
    const hits = ray.intersectObjects(
      nodes.map((n) => n.obj),
      true,
    );
    const hit = hits[0];
    if (!hit) return null;
    let o: THREE.Object3D | null = hit.object;
    while (o) {
      const n = nodes.find((x) => x.obj === o);
      if (n) return n.pick(hit);
      o = o.parent;
    }
    return null;
  };
  const velocityAt = (node: ControlNode, point: THREE.Vector3) => {
    if (node.kind !== "pad") return 1;
    const l = node.group.worldToLocal(point.clone());
    const r = Math.min(1, Math.max(Math.abs(l.x) / (node.w / 2), Math.abs(l.z) / (node.d / 2)));
    return Math.round((1 - 0.6 * r) * 100) / 100;
  };
  const setKnobValue = (id: KnobId, v: number, emit: boolean) => {
    const value = Math.min(1, Math.max(0, v));
    if (value === knobValues[id]) return;
    knobValues[id] = value;
    device?.knobs.forEach((k) => k.id === id && applyKnob(k));
    if (emit) listeners.knob.forEach((fn) => fn(id, value));
  };
  const turnEncoder = (delta: number) => {
    encoderAngle -= delta * 0.35;
    if (device) device.encoder.group.rotation.y = encoderAngle;
    listeners.encoder.forEach((fn) => fn(delta));
  };

  const onPointerDown = (e: PointerEvent) => {
    const latchClick = e.pointerType === "mouse" && (e.button === 2 || (e.button === 0 && e.altKey));
    if (e.button !== 0 && e.pointerType === "mouse" && !latchClick) return;
    const p = pick(e);
    if (!p) return; // empty space: leave it to OrbitControls
    if (latchClick) {
      // right button or Alt+click: hold the control down until it is clicked again
      if (p.kind !== "control") return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (holders.get(p.node.id)?.has(LATCH)) releaseControl(p.node.id, LATCH);
      else pressControl(p.node.id, LATCH, velocityAt(p.node, p.point));
      return;
    }
    e.stopImmediatePropagation();
    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
    if (p.kind === "knob") {
      gestures.set(e.pointerId, { kind: "knob", node: p.node, startY: e.clientY, startValue: knobValues[p.node.id] });
    } else if (p.node.kind === "encoder") {
      gestures.set(e.pointerId, { kind: "encoder", node: p.node, lastY: e.clientY, acc: 0 });
      pressControl("encoder", sourceOf(e.pointerId), 1);
      releaseControl("encoder", LATCH); // a plain click on a latched control lets it go on release
    } else {
      gestures.set(e.pointerId, { kind: "control", node: p.node });
      pressControl(p.node.id, sourceOf(e.pointerId), velocityAt(p.node, p.point));
      releaseControl(p.node.id, LATCH);
    }
  };
  const endGesture = (e: PointerEvent) => {
    const g = gestures.get(e.pointerId);
    if (!g) return;
    gestures.delete(e.pointerId);
    if (g.kind !== "knob") releaseControl(g.node.id, sourceOf(e.pointerId));
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    const g = gestures.get(e.pointerId);
    if (!g) {
      if (e.pointerType === "mouse") {
        const p = pick(e);
        canvas.style.cursor = p ? "pointer" : "";
      }
      return;
    }
    if (g.kind === "knob") {
      setKnobValue(g.node.id, g.startValue + (g.startY - e.clientY) / KNOB_DRAG_PX, true);
    } else if (g.kind === "encoder") {
      g.acc += g.lastY - e.clientY;
      g.lastY = e.clientY;
      while (Math.abs(g.acc) >= ENCODER_STEP_PX) {
        const step = Math.sign(g.acc);
        g.acc -= step * ENCODER_STEP_PX;
        turnEncoder(step);
      }
    }
    // a pressed control stays held until pointerup, even when the pointer leaves it
  };
  const onWheel = (e: WheelEvent) => {
    const p = pick(e);
    if (!p) return;
    if (p.kind === "knob") {
      e.stopImmediatePropagation();
      e.preventDefault();
      setKnobValue(p.node.id, knobValues[p.node.id] - e.deltaY * 0.0008, true);
    } else if (p.node.kind === "encoder") {
      e.stopImmediatePropagation();
      e.preventDefault();
      turnEncoder(e.deltaY < 0 ? 1 : -1);
    }
  };
  canvas.addEventListener("pointerdown", onPointerDown, { capture: true });
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", onWheel, { capture: true, passive: false });
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endGesture);
  canvas.addEventListener("pointercancel", endGesture);
  canvas.addEventListener("lostpointercapture", endGesture);

  const keyHeld = new Map<string, ControlId>();
  const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    const code = codeOf(e);
    const arrow = ARROW_KEYS[code];
    if (arrow !== undefined) {
      e.preventDefault();
      turnEncoder(arrow * (e.shiftKey || holders.has("shift") ? 10 : 1));
      return;
    }
    if (e.repeat) {
      if (code in KEY_MAP || code in SPECIAL_KEYS || code in BANK_KEYS) e.preventDefault();
      return;
    }
    let id: ControlId | undefined = KEY_MAP[code] ?? (SPECIAL_KEYS as Record<string, ControlId>)[code];
    const dir = BANK_KEYS[code];
    let target: number | null = null;
    if (dir !== undefined) {
      target = (bankNo + dir + 10) % 10;
      id = BANKS[target % 5];
    }
    if (!id) return;
    e.preventDefault();
    keyHeld.set(code, id);
    bankTarget = target;
    pressControl(id, `key:${code}`, 1);
    bankTarget = null;
  };
  const onKeyUp = (e: KeyboardEvent) => {
    const code = codeOf(e);
    const id = keyHeld.get(code);
    if (!id) return;
    keyHeld.delete(code);
    releaseControl(id, `key:${code}`);
  };
  const releaseAll = () => {
    for (const [code, id] of keyHeld) releaseControl(id, `key:${code}`);
    keyHeld.clear();
    for (const [pid, g] of gestures) if (g.kind !== "knob") releaseControl(g.node.id, sourceOf(pid));
    gestures.clear();
  };
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", releaseAll);

  // ---------- views ----------
  let tween: { from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; start: number; dur: number } | null = null;
  const go = (name: ViewName, instant = false) => {
    const v = VIEWS[name];
    if (instant) {
      camera.position.set(...v.pos);
      controls.target.set(...v.target);
      controls.update();
      return;
    }
    tween = {
      from: camera.position.clone(),
      to: new THREE.Vector3(...v.pos),
      tFrom: controls.target.clone(),
      tTo: new THREE.Vector3(...v.target),
      start: performance.now(),
      dur: 700,
    };
  };
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ---------- size ----------
  const resize = () => {
    const w = stage.clientWidth || 1;
    const h = stage.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w < 640 ? 42 : 30;
    camera.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  // ---------- go ----------
  build(skin);
  go(opts.view ?? "angle", true);
  resize();
  // The faceplate print is drawn on canvases: draw it again once the fonts are in.
  const fontsReady = Promise.all([
    document.fonts.load("800 40px Archivo"),
    document.fonts.load("italic 800 40px Archivo"),
    document.fonts.load("700 20px Archivo"),
    document.fonts.load("600 20px Archivo"),
  ])
    .then(() => document.fonts.ready)
    .then(() => {
      if (!destroyed) build(skin);
    })
    .catch(() => {});
  void fontsReady;

  let raf = 0;
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    if (tween) {
      const k = Math.min(1, (now - tween.start) / tween.dur);
      const e = reduce ? 1 : 1 - Math.pow(1 - k, 3);
      camera.position.lerpVectors(tween.from, tween.to, e);
      controls.target.lerpVectors(tween.tFrom, tween.tTo, e);
      if (k >= 1) tween = null;
    }
    const blinkOn = Math.floor(now / 220) % 2 === 0;
    for (const c of device!.controls) {
      const down = holders.has(c.id) || now < (heldAt.get(c.id) ?? 0) + MIN_DOWN_MS;
      const goal = c.rest - (down ? c.depth : 0);
      c.group.position.y += (goal - c.group.position.y) * 0.45;
      if (!down && Math.abs(c.group.position.y - c.rest) < 0.01) c.group.position.y = c.rest;
      const latched = !!holders.get(c.id)?.has(LATCH);
      if (latched || latchMarks.has(c.id)) {
        let m = latchMarks.get(c.id);
        if (!m) m = makeLatchMark(c);
        m.visible = latched;
      }
      if (c.led) {
        const l = lights.get(c.id);
        const st = l?.state ?? "off";
        const opacity =
          st === "on"
            ? 1
            : st === "dim"
              ? 0.3
              : st === "blink"
                ? blinkOn
                  ? 1
                  : 0.08
                : st === "level"
                  ? l!.level <= 0
                    ? 0
                    : 0.12 + 0.88 * l!.level
                  : 0;
        c.led.visible = opacity > 0;
        const m = c.led.material as THREE.MeshBasicMaterial;
        m.opacity = opacity;
        if (l?.color) m.color.set(l.color);
        else m.color.set(c.kind === "pad" ? SKINS[skin].padInk : "#ff9f3a");
      }
    }
    if (oled.tick(now)) oledTexture.needsUpdate = true;
    controls.update();
    renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(loop);

  function on(ev: "press" | "release", fn: PressFn): () => void;
  function on(ev: "bank", fn: BankFn): () => void;
  function on(ev: "knob", fn: KnobFn): () => void;
  function on(ev: "encoder", fn: EncoderFn): () => void;
  function on(ev: "press" | "release" | "bank" | "knob" | "encoder", fn: PressFn | BankFn | KnobFn | EncoderFn): () => void {
    const set = listeners[ev] as Set<unknown>;
    set.add(fn);
    return () => void set.delete(fn);
  }

  return {
    on,
    controlBounds(id) {
      const node = byId.get(id);
      if (!node) return null;
      const point = node.group.getWorldPosition(new THREE.Vector3()).project(camera);
      if (Math.abs(point.z) > 1) return null;
      const rect = canvas.getBoundingClientRect();
      const x = rect.left + ((1 + point.x) * rect.width) / 2;
      const y = rect.top + ((1 - point.y) * rect.height) / 2;
      return new DOMRect(x - 13, y - 13, 26, 26);
    },
    screen: oled.api,
    light(id, state, color, level = 1) {
      if (state === "off") lights.delete(id);
      else lights.set(id, { state, color, level: Math.min(1, Math.max(0, Number.isFinite(level) ? level : 0)) });
    },
    setBank(bank) {
      const n = BANK_LETTERS.indexOf(String(bank).toUpperCase() as BankLetter);
      if (n < 0) return;
      bankNo = n;
      BANKS.forEach((b, i) => lights.set(b, { state: i === n % 5 ? "on" : "dim", color: n >= 5 ? "#4cc9ff" : undefined, level: 1 }));
      oled.setTopBank(BANK_LETTERS[n]!);
    },
    setKnob(id, value) {
      setKnobValue(id, value, false);
    },
    setSkin(name) {
      if (SKINS[name] && name !== skin) build(name);
    },
    view(name) {
      go(name);
    },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", releaseAll);
      canvas.removeEventListener("pointerdown", onPointerDown, { capture: true });
      canvas.removeEventListener("wheel", onWheel, { capture: true });
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", endGesture);
      canvas.removeEventListener("pointercancel", endGesture);
      canvas.removeEventListener("lostpointercapture", endGesture);
      controls.dispose();
      device?.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
      stage.remove();
      Object.values(listeners).forEach((s) => s.clear());
    },
  };
}
