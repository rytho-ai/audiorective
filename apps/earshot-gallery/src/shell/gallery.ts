import * as THREE from "three";
import { CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { buildRemix } from "./remix-stage";
import { galleryAmbience, maxNotes, notes, layers } from "../remix";
import { HudStore } from "./store";
import { buildBird, buildFountain, buildRadio, buildTable, buildTurntable, buildVisitor, type Exhibit } from "./models";
import { buildRoom } from "./room";
import {
  LAYOUT,
  type CompassItem,
  type DropTarget,
  type ExhibitId,
  type GalleryEvents,
  type GalleryInternal,
  type Pose,
  type ViewMode,
} from "./types";

const TAU = Math.PI * 2;
const PITCH_MAX = THREE.MathUtils.degToRad(30);
const ids: ExhibitId[] = ["radio", "bird", "fountain"];

type Listeners = { [K in keyof GalleryEvents]: Set<GalleryEvents[K]> };

function keyName(e: KeyboardEvent): string {
  if (e.code.startsWith("Key")) return e.code.slice(3).toLowerCase();
  if (e.code.startsWith("Arrow")) return e.code;
  const k = e.key;
  if (k.length === 1) return k.toLowerCase();
  return k.startsWith("Arrow") ? k : e.code || k;
}

/** A focused form control owns the keyboard (a range slider takes the arrows); a button or checkbox does not, so walking keeps working after a click. */
function isTyping(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return (
    el.isContentEditable ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT" ||
    (el.tagName === "INPUT" && !["checkbox", "button"].includes((el as HTMLInputElement).type))
  );
}

export function createGallery(container: HTMLElement): GalleryInternal {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.domElement.className = "sg-canvas";
  const labels = new CSS2DRenderer();
  labels.domElement.className = "sg-labels";
  container.append(renderer.domElement, labels.domElement);
  const aniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#0c0b0a");
  scene.fog = new THREE.FogExp2("#0c0b0a", 0.015);

  const roomParts = buildRoom(aniso);
  const { room } = roomParts;
  scene.add(room);

  const { plinth, turntable } = buildTurntable();
  room.add(plinth);
  scene.add(turntable);
  const recordLight = new THREE.Mesh(
    new THREE.RingGeometry(0.84, 0.89, 64).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: "#ff6651", toneMapped: false }),
  );
  recordLight.position.y = LAYOUT.turntable.platterTop + 0.004;
  recordLight.visible = false;
  turntable.add(recordLight);
  const tb = buildTable(aniso);
  scene.add(tb.table);
  const radio = buildRadio();
  const bird = buildBird();
  const fountain = buildFountain();
  const ex: Record<ExhibitId, Exhibit> = { radio, bird, fountain };
  const L = LAYOUT;
  turntable.add(radio.object);
  radio.object.position.set(L.radioHome.x, L.radioHome.y, L.radioHome.z);
  scene.add(bird.object, fountain.object);
  fountain.object.position.set(L.fountain.x, 0, L.fountain.z);
  const birdGuide = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(
      Array.from(
        { length: 160 },
        (_, i) => new THREE.Vector3(L.bird.cx + Math.cos((i / 160) * TAU) * L.bird.ax, L.bird.y, L.bird.cz + Math.sin((i / 160) * TAU) * L.bird.az),
      ),
    ),
    new THREE.LineDashedMaterial({ color: "#5fd4c0", dashSize: 0.06, gapSize: 0.22, transparent: true, opacity: 0.45, toneMapped: false }),
  );
  birdGuide.computeLineDistances();
  scene.add(birdGuide);

  const v = buildVisitor();
  v.visitor.position.set(L.visitorStart.x, 0, L.visitorStart.z);
  v.visitor.rotation.y = L.visitorStart.yaw;
  scene.add(v.visitor);

  const cameras = {
    firstPerson: new THREE.PerspectiveCamera(62, 1, 0.05, 60),
    remix: new THREE.PerspectiveCamera(42, 1, 0.1, 80),
    topDown: new THREE.PerspectiveCamera(36, 1, 0.1, 80),
  };
  const blendCam = new THREE.PerspectiveCamera(60, 1, 0.05, 80);
  let rendered: THREE.Camera = cameras.firstPerson;

  /* ── events ── */
  const listeners: Listeners = {
    remix: new Set(),
    strike: new Set(),
    clearNotes: new Set(),
    birdCall: new Set(),
    swim: new Set(),
    ambience: new Set(),
    pick: new Set(),
    drop: new Set(),
    toggle: new Set(),
    view: new Set(),
    start: new Set(),
    frame: new Set(),
    afterRender: new Set(),
  };
  const emit: GalleryInternal["emit"] = (event, ...args) => {
    for (const cb of [...listeners[event]] as ((...a: unknown[]) => void)[]) cb(...args);
  };

  const hud = new HudStore();
  container.classList.add("is-entry"); // the entry screen (blurred scene) until setPlaying(true)
  let view: ViewMode = "firstPerson";
  let blend = 1; // 0..1 transition progress; 1 = settled
  let blendFrom: ViewMode = "firstPerson";
  const remix = buildRemix(
    v.visitor,
    (mix) => {
      hud.set({ mix });
      emit("remix", mix);
    },
    (index) => {
      const { recording, noteCount } = hud.get();
      emit("strike", index, recording);
      if (recording) hud.set({ noteCount: noteCount + 1, recording: noteCount + 1 < maxNotes });
    },
    (swimming) => {
      hud.set({ swimming });
      emit("swim", swimming);
    },
    () => api.toggleRecording(),
  );
  scene.add(remix.stage);
  const savedPosition = new THREE.Vector3();
  let radioOnTable = false;
  const tableRotation = new THREE.Quaternion();
  let savedYaw = 0,
    savedPitch = 0;
  let t = 0;
  const removedFrom: Partial<Record<ExhibitId, THREE.Object3D | null>> = {};

  /* ── walking, turning ── */
  const down = new Set<string>();
  const vel = new THREE.Vector2();
  const yawOf = () => v.visitor.rotation.y;
  const clampPitch = () => (v.head.rotation.x = THREE.MathUtils.clamp(v.head.rotation.x, -PITCH_MAX, PITCH_MAX));

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
    const k = keyName(e);
    if (!hud.get().playing) return;
    if (view === "remix") {
      if (k === "h" && !e.repeat) {
        api.setGuide(!hud.get().guide);
        return;
      }
      if (hud.get().guide) return;
      if (!e.repeat && k === "b") {
        api.callBird();
        return;
      }
      if (!e.repeat && k === "p") {
        api.visit("pool");
        return;
      }
      if (!e.repeat && k === "t") {
        api.visit("radio");
        return;
      }
      const n = Number(k) - 5;
      const key = notes[n] !== undefined ? n : layers[Number(k) - 1];
      if (k === " " || key !== undefined) {
        e.preventDefault();
        if (!e.repeat) remix.jump(key);
        return;
      }
      if (k === "l" && !e.repeat) {
        api.toggleRecording();
        return;
      }
      if (k === "r" && !e.repeat) {
        api.resetMix();
        return;
      }
    }
    if (k.startsWith("Arrow")) e.preventDefault();
    if (!e.repeat) {
      if (k === "v") api.setView(view === "firstPerson" ? "topDown" : "firstPerson");
      else if (view !== "remix" && k === "b") carryBack();
    }
    down.add(k);
  };
  const onKeyUp = (e: KeyboardEvent) => void down.delete(keyName(e));
  const onBlur = () => down.clear();

  /* ── radio drag ── */
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const tmp = new THREE.Vector3();
  const dragPoint = new THREE.Vector3();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  type Gesture =
    | { kind: "none" }
    | { kind: "turn"; x: number; y: number; moved: boolean }
    | {
        kind: "press";
        id: ExhibitId;
        x: number;
        y: number;
        moved: boolean;
        radio?: { parent: THREE.Object3D; startLocal: THREE.Vector3; offset: THREE.Vector3; planeY: number };
      };
  let gesture: Gesture = { kind: "none" };
  let dragging = false;
  let dragParent: THREE.Object3D | null = null;
  let returning: { parent: THREE.Object3D; to: THREE.Vector3 } | null = null;
  let dropHint = 0;

  const inScene = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (p === scene) return true;
    return false;
  };
  const setNdc = (e: PointerEvent) => {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, rendered as THREE.PerspectiveCamera);
  };
  const hitExhibit = (e: PointerEvent): ExhibitId | null => {
    setNdc(e);
    const list = ids.filter((id) => inScene(ex[id].hit)).map((id) => ex[id].hit);
    for (const h of list) h.updateWorldMatrix(true, false);
    const hit = raycaster.intersectObjects(list, false)[0];
    return hit ? (ids.find((id) => ex[id].hit === hit.object) ?? null) : null;
  };
  const floorPoint = (e: PointerEvent, y: number, out: THREE.Vector3): boolean => {
    setNdc(e);
    plane.constant = -y;
    return raycaster.ray.intersectPlane(plane, out) !== null;
  };
  const worldPos = (o: THREE.Object3D, out = new THREE.Vector3()) => {
    o.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(o.matrixWorld);
  };
  const setWorld = (o: THREE.Object3D, w: THREE.Vector3) => {
    const p = o.parent;
    if (!p) return;
    p.updateWorldMatrix(true, false);
    o.position.copy(p.worldToLocal(tmp.copy(w)));
    o.updateMatrixWorld(true);
  };
  const homeWorld = () => {
    turntable.updateWorldMatrix(true, false);
    return turntable.localToWorld(new THREE.Vector3(L.radioHome.x, L.radioHome.y, L.radioHome.z));
  };
  const spotWorld = () => worldPos(tb.tableSpot);
  const nearestTarget = (w: THREE.Vector3): DropTarget | null => {
    const s = spotWorld();
    if (Math.hypot(w.x - s.x, w.z - s.z) < L.table.snapRadius) return "table";
    if (Math.hypot(w.x - L.turntable.x, w.z - L.turntable.z) < L.turntable.radius + 0.25) return "turntable";
    return null;
  };

  function carryBack() {
    if (!radio.object.parent) return;
    returning = null;
    setWorld(radio.object, homeWorld());
    emit("drop", "turntable");
  }

  const remixTarget = (e: PointerEvent) => {
    const exhibit = hitExhibit(e);
    if (exhibit === "bird") return exhibit;
    return remix.hit(raycaster) ?? exhibit ?? (raycaster.intersectObject(turntable, true).length ? "radio" : null);
  };
  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (view === "remix") {
      const target = remixTarget(e);
      if (target === "bird") api.callBird();
      else if (target === "fountain") {
        const water = new THREE.Vector3();
        if (floorPoint(e, 0.4, water)) remix.swimTo(water.x, water.z);
      } else if (target === "radio") api.visit("radio");
      else if (target !== null) remix.jump(target);
      return;
    }
    renderer.domElement.setPointerCapture(e.pointerId);
    const id = hitExhibit(e);
    if (!id) {
      gesture = { kind: "turn", x: e.clientX, y: e.clientY, moved: false };
      renderer.domElement.style.cursor = "grabbing";
      return;
    }
    if (id === "radio") {
      const wp = worldPos(radio.object);
      const hp = new THREE.Vector3();
      const offset = new THREE.Vector3();
      if (floorPoint(e, wp.y, hp)) offset.copy(wp).sub(hp);
      gesture = {
        kind: "press",
        id,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        radio: { parent: radio.object.parent!, startLocal: radio.object.position.clone(), offset, planeY: wp.y },
      };
    } else gesture = { kind: "press", id, x: e.clientX, y: e.clientY, moved: false };
  };

  const onPointerMove = (e: PointerEvent) => {
    if (view === "remix") {
      renderer.domElement.style.cursor = remixTarget(e) !== null ? "pointer" : "";
      return;
    }
    const g = gesture;
    if (g.kind === "none") {
      const id = hitExhibit(e);
      renderer.domElement.style.cursor = id === "radio" ? "grab" : id ? "pointer" : "";
      return;
    }
    if (!g.moved && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 5) g.moved = true;
    if (g.kind === "turn") {
      if (!g.moved) return;
      v.visitor.rotation.y += (e.clientX - g.x) * 0.0042;
      v.head.rotation.x += (e.clientY - g.y) * 0.0036;
      clampPitch();
      g.x = e.clientX;
      g.y = e.clientY;
    } else if (g.radio && g.moved) {
      if (!dragging) {
        dragging = true;
        returning = null;
        dragParent = g.radio.parent;
        renderer.domElement.style.cursor = "grabbing";
      }
      if (floorPoint(e, g.radio.planeY, dragPoint)) dragPoint.add(g.radio.offset);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    const g = gesture;
    gesture = { kind: "none" };
    if (renderer.domElement.hasPointerCapture(e.pointerId)) renderer.domElement.releasePointerCapture(e.pointerId);
    renderer.domElement.style.cursor = "";
    if (g.kind === "press" && !dragging) {
      if (!g.moved) emit("pick", g.id);
      return;
    }
    if (g.kind === "press" && dragging && g.radio) {
      dragging = false;
      dropHint = 0;
      const p = radio.object.parent;
      if (!p) return;
      const w = worldPos(radio.object);
      const target = nearestTarget(w);
      if (target === "table") setWorld(radio.object, spotWorld());
      else if (target === "turntable") setWorld(radio.object, homeWorld());
      if (target) emit("drop", target);
      else if (p === g.radio.parent) returning = { parent: p, to: g.radio.startLocal.clone() };
    }
  };

  const onPointerCancel = () => {
    gesture = { kind: "none" };
    dragging = false;
    dropHint = 0;
    renderer.domElement.style.cursor = "";
  };

  renderer.domElement.addEventListener("pointerdown", onPointerDown);
  renderer.domElement.addEventListener("pointermove", onPointerMove);
  renderer.domElement.addEventListener("pointerup", onPointerUp);
  renderer.domElement.addEventListener("pointercancel", onPointerCancel);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);

  /* ── size ── */
  const resize = () => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    labels.setSize(w, h);
    for (const c of [cameras.firstPerson, cameras.topDown, cameras.remix, blendCam]) {
      c.aspect = w / h;
      c.updateProjectionMatrix();
    }
    // keep the room framed on narrow screens
    cameras.topDown.zoom = Math.min(1, w / h / 1.4 + 0.15);
    cameras.topDown.updateProjectionMatrix();
    cameras.remix.zoom = Math.min(1, w / h / 1.32);
    cameras.remix.updateProjectionMatrix();
  };
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  /* ── camera poses ── */
  const topTarget = new THREE.Vector3(0.3, 0.6, -0.7);
  cameras.topDown.position.set(6.4, 9.8, 8.4);
  cameras.topDown.lookAt(topTarget);
  cameras.remix.position.set(0, 5.7, 8.15);
  cameras.remix.lookAt(0, 0.6, 0.5);
  const poseFirst = () => {
    const c = cameras.firstPerson;
    c.position.set(v.visitor.position.x, LAYOUT.eye, v.visitor.position.z);
    c.rotation.set(v.head.rotation.x, yawOf(), 0, "YXZ");
    c.updateMatrixWorld();
  };

  function updateCamera() {
    if (view === "remix") {
      rendered = cameras.remix;
      return;
    }
    poseFirst();
    cameras.topDown.updateMatrixWorld();
    if (blend < 1) {
      const a = blendFrom === "firstPerson" ? cameras.firstPerson : cameras.topDown;
      const b = view === "firstPerson" ? cameras.firstPerson : cameras.topDown;
      const s = blend * blend * (3 - 2 * blend);
      blendCam.position.lerpVectors(a.position, b.position, s);
      blendCam.quaternion.slerpQuaternions(a.quaternion, b.quaternion, s);
      blendCam.fov = THREE.MathUtils.lerp(a.fov, b.fov, s);
      blendCam.zoom = THREE.MathUtils.lerp(a.zoom, b.zoom, s);
      blendCam.updateProjectionMatrix();
      blendCam.updateMatrixWorld();
      rendered = blendCam;
    } else rendered = view === "firstPerson" ? cameras.firstPerson : cameras.topDown;
  }

  /* ── placard declutter ──
   * The bird flies over the other exhibits and the radio sits on the table, so placards (the paper labels) can land on each other, most of all from the top-down camera.
   * After the labels are placed, each exhibit placard in turn (fountain, radio, bird) is lifted by CSS `translate` (which stacks on the
   * renderer's own transform) just far enough to clear everything placed before it. The table's own label stops saying "empty" when the radio is on it. */
  const DODGE = [0, -26, -52, 26, 52, -78, 78, -104, 104, -130, 130, -156, 156];
  const shifts: Partial<Record<ExhibitId, number>> = {};
  const lift: Partial<Record<ExhibitId, number>> = {};
  const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right + 6 && a.right > b.left - 6 && a.top < b.bottom + 4 && a.bottom > b.top - 4;
  const setLineText = (e: HTMLElement, text: string) => {
    if (e.textContent !== text) e.textContent = text;
  };
  function declutterPlacards() {
    const onTable = ex.radio.object.parent === tb.tableSpot;
    setLineText(tb.sub, onTable ? "Radio on table" : "Drop the radio here");
    tb.label.position.x = onTable ? -0.8 : 0; // step aside so the radio's stem does not cross it
    const settled = blend >= 1;
    const bounds = labels.domElement.getBoundingClientRect();
    const mixer = container.parentElement?.querySelector<HTMLElement>(".sg-console-slot");
    const placed: DOMRect[] = Array.from(labels.domElement.querySelectorAll<HTMLElement>(".sg-plac-table .sg-card, .sg-plac-you"))
      .filter((el) => el.offsetParent)
      .map((el) => el.getBoundingClientRect());
    if (mixer && bounds.width < 660) placed.push(mixer.getBoundingClientRect());
    for (const id of ["fountain", "radio", "bird"] as const) {
      const el = ex[id].placard;
      let next = 0;
      if (settled && el.offsetParent) {
        const card = ex[id].card;
        const r = card.getBoundingClientRect();
        const left = r.left - (shifts[id] ?? 0);
        // Keep labels readable near the edge, without pulling off-screen exhibits into view.
        const shift =
          left + r.width > bounds.left && left < bounds.right ? THREE.MathUtils.clamp(left, bounds.left + 8, bounds.right - 8 - r.width) - left : 0;
        if (shift !== (shifts[id] ?? 0)) {
          shifts[id] = shift;
          card.style.translate = shift ? shift + "px" : "";
        }
        r.x = left + shift;
        const cur = lift[id] ?? 0;
        const at = (d: number) => new DOMRect(r.left, r.top - cur + d, r.width, r.height);
        const base = id === "radio" && onTable ? -34 : 0; // on the table the placard rides higher, clear of the model
        const options = DODGE.map((d) => d + base);
        if (bounds.width < 660) options.push(182, 208, 234, 260, 286, 312, 338, 364, 390);
        next =
          options.find((d) => at(d).top >= bounds.top + 4 && at(d).bottom <= bounds.bottom - 4 && !placed.some((o) => overlaps(at(d), o))) ?? base;
        placed.push(at(next));
      }
      if (next !== (lift[id] ?? 0)) {
        lift[id] = next;
        el.style.translate = next ? `0 ${next}px` : "";
      }
    }
  }

  /* ── frame ── */
  const stepDir = new THREE.Vector2();
  const fwd = new THREE.Vector2();
  const right = new THREE.Vector2();
  let birdPhase = L.bird.phase0;
  const birdTarget = new THREE.Vector3();
  let companion = 0;

  function step(dt: number) {
    t += dt;
    turntable.rotation.y = (t / L.turntable.period) * TAU;

    birdPhase = L.bird.phase0 + (t / L.bird.period) * TAU;
    const B = L.bird;
    const follow = view === "remix" && hud.get().following;
    companion = view === "remix" ? THREE.MathUtils.damp(companion, follow ? 1 : 0, 4, dt) : 0;
    birdGuide.visible = hud.get().present.bird && companion < 0.1;
    bird.object.position.set(B.cx + Math.cos(birdPhase) * B.ax, B.y + Math.sin(birdPhase) * B.dy, B.cz + Math.sin(birdPhase) * B.az);
    const listener = v.visitor.position;
    birdTarget.set(listener.x + (listener.x > 2.85 ? -0.57 : 0.57), listener.y + 1.04 + Math.sin(t * 4) * 0.07, listener.z - 0.16);
    bird.object.position.lerp(birdTarget, companion);
    bird.object.scale.setScalar(1 - 0.42 * companion);
    bird.object.rotation.y = (1 - companion) * Math.atan2(-Math.sin(birdPhase) * B.ax, Math.cos(birdPhase) * B.az) - companion * 0.56;

    // head turn
    const turn = (down.has("ArrowLeft") ? 1 : 0) - (down.has("ArrowRight") ? 1 : 0);
    const tilt = (down.has("ArrowUp") ? 1 : 0) - (down.has("ArrowDown") ? 1 : 0);
    if (view !== "remix") v.visitor.rotation.y += turn * 1.7 * dt;
    if (view !== "remix") v.head.rotation.x += tilt * 1.1 * dt;
    clampPitch();

    // walk
    const yaw = yawOf();
    fwd.set(-Math.sin(yaw), -Math.cos(yaw));
    right.set(Math.cos(yaw), -Math.sin(yaw));
    stepDir.set(0, 0);
    if (down.has("w")) stepDir.add(fwd);
    if (down.has("s")) stepDir.sub(fwd);
    if (down.has("d")) stepDir.add(right);
    if (down.has("a")) stepDir.sub(right);
    if (stepDir.lengthSq() > 0) stepDir.normalize().multiplyScalar(view === "remix" ? 3.3 : L.walkSpeed);
    vel.lerp(stepDir, 1 - Math.exp(-dt * 14));
    if (view === "remix") remix.step(dt, t, vel);
    else {
      const lim = L.halfRoom - 0.4;
      v.visitor.position.x = THREE.MathUtils.clamp(v.visitor.position.x + vel.x * dt, -lim, lim);
      v.visitor.position.z = THREE.MathUtils.clamp(v.visitor.position.z + vel.y * dt, -lim, lim);
    }

    // radio drag / return
    if (dragging && radio.object.parent) {
      setWorld(radio.object, dragPoint);
      const n = nearestTarget(dragPoint);
      dropHint = n === "table" ? 1 : n === "turntable" ? 0.5 : 0.25;
      if (dragParent !== radio.object.parent) dragParent = radio.object.parent;
    } else if (returning) {
      if (returning.parent !== radio.object.parent) returning = null;
      else {
        radio.object.position.lerp(returning.to, 1 - Math.exp(-dt * 10));
        if (radio.object.position.distanceTo(returning.to) < 0.002) {
          radio.object.position.copy(returning.to);
          returning = null;
        }
      }
    }
    dropHint *= Math.exp(-dt * (dragging ? 0 : 6));
    tb.hintMat.opacity = 0.55 + 0.4 * Math.sin(t * 2.2) * 0.5 + dropHint * 0.4;

    // figure visibility per view
    const showFigure = view === "topDown" || blend < 1;
    v.figure.visible = showFigure;
    v.headMesh.visible = showFigure;
    v.label.visible = view === "topDown" && blend >= 1;

    if (blend < 1) blend = Math.min(1, blend + dt / 0.75);
    // the two walls between a top-down camera and the room are cut away
    const cut = view === "topDown" ? blend > 0.35 : blend < 0.65 && blendFrom === "topDown";
    room.getObjectByName("wall1")!.visible = !cut && view !== "remix";
    room.getObjectByName("wall3")!.visible = !cut;
    roomParts.update(t);
    for (const id of ids) ex[id].update(t, dt);
    updateCamera();

    emit("frame", dt);
    const { recording, noteCount } = hud.get();
    recordLight.visible = view === "remix" && (recording || noteCount > 0);
    if (view === "remix") {
      recordLight.material.color.set(recording ? "#ff4b39" : "#72ffce");
      remix.updateTape(t, recording, noteCount);
    }
    renderer.render(scene, rendered);
    if (view !== "remix") {
      labels.render(scene, rendered);
      declutterPlacards();
    }
    emit("afterRender");
  }

  let raf = 0;
  let last = performance.now();
  let disposed = false;
  const loop = (now: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(loop);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    step(dt);
  };
  raf = requestAnimationFrame(loop);

  /* ── public API ── */
  const api: GalleryInternal = {
    scene,
    renderer,
    cameras,
    activeCamera: () => rendered,
    objects: {
      room,
      turntable,
      table: tb.table,
      tableSpot: tb.tableSpot,
      radio: radio.object,
      bird: bird.object,
      fountain: fountain.object,
      visitor: v.visitor,
      head: v.head,
    },
    hud,
    setGuide(guide) {
      down.clear();
      vel.set(0, 0);
      hud.set({ guide });
    },
    jumpTo(key) {
      if (view === "remix") remix.jump(key);
    },
    changeSound(id) {
      const a = hud.get().ambience;
      api.setAmbience(id === "bird" ? { ...a, owl: !a.owl } : { ...a, surf: !a.surf });
    },
    setAmbience(ambience) {
      bird.setOwl(ambience.owl);
      fountain.setSurf(ambience.surf);
      hud.set({ ambience });
      emit("ambience", ambience);
    },
    keyLights: remix.keyLights,
    loopDisplay: { phase: 0, notes: [] },
    callBird() {
      if (view === "remix" && hud.get().present.bird) {
        hud.set({ following: !hud.get().following });
        if (hud.get().following) emit("birdCall");
      }
    },
    visit(id) {
      if (view === "remix") remix.jump(id === "pool" && hud.get().swimming ? "shore" : id);
    },
    toggleRecording() {
      const { noteCount, recording } = hud.get();
      if (view === "remix" && noteCount < maxNotes) hud.set({ recording: !recording });
    },
    clearNotes() {
      hud.set({ noteCount: 0, recording: false });
      emit("clearNotes");
    },
    resetMix() {
      if (view === "remix") {
        vel.set(0, 0);
        hud.set({ following: false });
        remix.reset();
        api.clearNotes();
        api.setAmbience(galleryAmbience);
      }
    },
    emit,
    on(event, cb) {
      (listeners[event] as Set<typeof cb>).add(cb);
      return () => void (listeners[event] as Set<typeof cb>).delete(cb);
    },
    setLayerLevel(key, level) {
      remix.levels[key] = level;
    },
    setSounding: (id, level) => ex[id].setLevel(level),
    setMuted: (id, m) => ex[id].setMuted(m),
    setSelected(id) {
      for (const k of ids) ex[k].setSelected(k === id);
    },
    setPresent(id, present) {
      const o = ex[id].object;
      if (present === hud.get().present[id]) return;
      if (present) {
        const p = removedFrom[id] ?? scene;
        p.add(o);
        removedFrom[id] = null;
      } else {
        removedFrom[id] = o.parent;
        o.parent?.remove(o);
      }
      if (id === "bird" && !present) hud.set({ following: false });
      hud.set({ present: { ...hud.get().present, [id]: present } });
    },
    isPresent: (id) => hud.get().present[id],
    setLabel: (id, info) => ex[id].setInfo(info),
    setCompass: (items: CompassItem[]) => hud.set({ compass: items }),
    setLoadPercent(loadPercent) {
      hud.set({ loadPercent });
    },
    setLoading(status) {
      hud.set({ loading: status });
    },
    setPlaying(p) {
      hud.set({ playing: p });
      container.classList.toggle("is-entry", !p);
    },
    setView(mode) {
      if (mode === view) return;
      blendFrom = blend < 1 ? (rendered === cameras.topDown ? "topDown" : "firstPerson") : view;
      view = mode;
      const changingGame = mode === "remix" || blendFrom === "remix";
      if (changingGame) {
        down.clear();
        vel.set(0, 0);
        onPointerCancel();
        const game = mode === "remix";
        labels.domElement.hidden = game;
        remix.visible(game);
        radio.object.visible = !game;
        fountain.setPlayable(game);
        hud.set({ swimming: false, following: false });
        if (game) {
          radioOnTable = radio.object.parent === tb.tableSpot;
          if (radioOnTable) {
            tableRotation.copy(radio.object.quaternion);
            turntable.add(radio.object);
            radio.object.position.set(L.radioHome.x, L.radioHome.y, L.radioHome.z);
            radio.object.rotation.set(0, 0, 0);
          }
          savedPosition.copy(v.visitor.position);
          savedYaw = yawOf();
          savedPitch = v.head.rotation.x;
          v.head.rotation.x = 0;
          remix.reset();
          api.setAmbience(galleryAmbience);
        } else {
          if (radioOnTable) {
            tb.tableSpot.add(radio.object);
            radio.object.position.set(0, 0, 0);
            radio.object.quaternion.copy(tableRotation);
          }
          v.visitor.position.copy(savedPosition);
          v.visitor.rotation.y = savedYaw;
          v.head.rotation.x = savedPitch;
          emit("remix", null);
          api.clearNotes();
          api.setAmbience(galleryAmbience);
        }
      }
      blend = changingGame ? 1 : 0;
      hud.set({ view: mode });
      emit("view", mode);
    },
    getView: () => view,
    pose(): Pose {
      const yaw = yawOf();
      return {
        x: v.visitor.position.x,
        z: v.visitor.position.z,
        yaw,
        pitch: v.head.rotation.x,
        heading: ((((-yaw * 180) / Math.PI) % 360) + 360) % 360,
      };
    },
    time: () => t,
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(raf);
      ro.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      renderer.domElement.removeEventListener("pointerup", onPointerUp);
      renderer.domElement.removeEventListener("pointercancel", onPointerCancel);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      for (const k of Object.keys(listeners) as (keyof Listeners)[]) listeners[k].clear();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const mat of mats) {
          for (const val of Object.values(mat)) if (val && (val as THREE.Texture).isTexture) (val as THREE.Texture).dispose();
          mat.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      labels.domElement.remove();
    },
  };
  return api;
}
