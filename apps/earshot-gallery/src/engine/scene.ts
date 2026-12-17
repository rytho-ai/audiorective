import { galleryAmbience, layers, type Ambience } from "../remix";
import * as THREE from "three";
import { effect } from "@audiorective/core";
import { ListenerAnchor, PannerAnchor, attach } from "@audiorective/threejs";
import { type CompassItem, type DropTarget, type ExhibitId, type ExhibitInfo, type Gallery } from "../shell";
import { EXHIBIT_IDS, getEngine } from "./engine";

/**
 * What must outlive a gallery view: where the radio is parented and whether the bird is in the scene.
 * The shell builds a fresh scene on every mount, so `bindScene` re-applies this.
 */
export const session = {
  radioOn: "turntable" as DropTarget,
  birdPresent: true,
  /** the current gallery, for the agent tools */
  gallery: null as Gallery | null,
  /** the current binding, for the agent tools */
  binding: null as SceneBinding | null,
  /** when set, the bird is held at this world position instead of flying (agent measurement: "bird held still") */
  birdHold: null as [number, number, number] | null,
};

/** Anchor offsets inside each exhibit's own frame (metres): where the sound comes from. */
const SOUND_AT: Record<ExhibitId, [number, number, number]> = {
  radio: [0, 0.125, 0], // the speaker body; the cone faces local +Z, the grille side
  bird: [0, 0, 0],
  fountain: [0, 0.9, 0],
};

/** The radio's world position just before and after a reparent, and the step between them (metres). */
export interface RadioMove {
  before: number[];
  after: number[];
  step: number;
}

export interface SceneBinding {
  anchors: Record<ExhibitId, PannerAnchor>;
  /** The ears: a ListenerAnchor on the head. `snap()` it after a teleport. */
  ears: ListenerAnchor;
  /** Carry the radio to the table or back (the same code the drop event and key B run). */
  moveRadio(target: DropTarget): RadioMove;
  /** The shell's drop: snap the radio onto the target (what the shell does just before it emits `drop`), then the app's own handler. */
  dropRadio(target: DropTarget): RadioMove;
  /** Take the bird out of / put it back into the scene. */
  setBirdPresent(present: boolean): void;
  dispose(): void;
}

/** The words on the in-scene labels. `radio` follows its parent. */
const KIND: Record<ExhibitId, string> = { radio: "On turntable", bird: "Circling above", fountain: "Stationary" };
const DETAIL = {
  radio: {
    turntable: "The sound circles you once every eight seconds.",
    table: "The radio stays in one place on the table.",
  },
  bird: "Follow its call as it flies overhead.",
  fountain: "Walk closer to hear the water.",
};

const dirName = (a: number) => {
  const abs = Math.abs(a);
  if (abs < 15) return "Ahead";
  if (abs > 165) return "Behind";
  return (abs < 90 ? "Front " : "Rear ") + (a < 0 ? "left" : "right");
};

const frac = (x: number) => Math.min(1, Math.max(0, x));
const levelOf = (hold: number) => (hold <= 1e-5 ? 0 : frac((20 * Math.log10(hold) + 54) / 54));

/** Bind one gallery (scene) to the engine: anchors on the exhibits, listener on the head, the move, the bird toggle, UI feeds. */
export function bindScene(g: Gallery): SceneBinding {
  const eng = getEngine();
  const o = g.objects;
  const offs: (() => void)[] = [];

  offs.push(attach(eng, g.renderer));
  offs.push(effect(() => g.setLoadPercent(eng.ui.loadPercent.value)));
  offs.push(g.on("remix", eng.setRemix));
  offs.push(g.on("strike", (index, repeat) => eng.chimes.strike(index, repeat)));
  offs.push(g.on("clearNotes", () => eng.chimes.clear()));
  offs.push(
    g.on("frame", () => {
      if (g.getView() === "remix") eng.chimes.levels(g.keyLights, g.loopDisplay);
    }),
  );
  function ambience({ owl, surf, muted }: Ambience) {
    eng.birdSong.setCall(owl, muted);
    eng.fountainNoise.setWater(surf, muted);
  }
  offs.push(g.on("ambience", ambience));
  offs.push(g.on("birdCall", () => eng.birdSong.answer()));
  offs.push(
    g.on("swim", (swimming) => {
      eng.pool.params.submerged.value = swimming;
      if (swimming) eng.fountainNoise.splash();
    }),
  );

  const ears = new ListenerAnchor(eng);
  o.head.add(ears);

  const anchors = {} as Record<ExhibitId, PannerAnchor>;
  for (const id of EXHIBIT_IDS) {
    const a = new PannerAnchor(eng.spatials[id].panner);
    a.name = `anchor:${id}`;
    a.position.set(...SOUND_AT[id]);
    o[id].add(a);
    anchors[id] = a;
  }

  // restore what the app remembers into the fresh scene
  if (session.radioOn === "table") {
    o.tableSpot.attach(o.radio); // keeps the world pose (the fresh scene starts it on the turntable), so then seat it on the spot
    o.radio.position.set(0, 0, 0);
    anchors.radio.snap();
    eng.ui.radioOn.value = "table";
  }
  let pendingPresent = false;
  if (session.radioOn !== "table") eng.ui.radioOn.value = "turntable";
  if (!session.birdPresent) g.setPresent("bird", false);
  for (const id of EXHIBIT_IDS) g.setMuted(id, eng.strips[id].params.muted.value);
  if (eng.started) g.setPlaying(true);

  const moveRadio = (target: DropTarget): RadioMove => {
    const to = target === "table" ? o.tableSpot : o.turntable;
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    o.radio.getWorldPosition(a);
    if (o.radio.parent !== to) to.attach(o.radio); // keeps the world pose; the shell already snapped the position
    anchors.radio.snap(); // the drop is a jump of up to ~0.9 m, so the sound arrives with the picture instead of gliding
    o.radio.getWorldPosition(b);
    session.radioOn = target;
    eng.ui.radioOn.value = target;
    return { before: a.toArray(), after: b.toArray(), step: a.distanceTo(b) };
  };
  offs.push(g.on("drop", (target) => void moveRadio(target)));

  // For callers with no pointer (the MCP tool): the same two steps a real drop does, the shell's snap and then the app's handler.
  const dropRadio = (target: DropTarget): RadioMove => {
    const w = new THREE.Vector3();
    g.scene.updateMatrixWorld();
    if (target === "table") o.tableSpot.getWorldPosition(w);
    else w.copy(o.turntable.localToWorld(new THREE.Vector3(0.42, 0.24, 0)));
    if (o.radio.parent) o.radio.position.copy(o.radio.parent.worldToLocal(w));
    return moveRadio(target);
  };

  const setBirdPresent = (present: boolean) => {
    session.birdPresent = present;
    g.setPresent("bird", present);
    if (present)
      pendingPresent = true; // un-silence after the first render that re-syncs the panner
    else {
      pendingPresent = false;
      eng.strips.bird.params.present.value = false;
    }
  };
  offs.push(g.on("toggle", (id) => id === "bird" && setBirdPresent(!g.isPresent("bird"))));

  offs.push(
    g.on("start", () => {
      g.setLoading("loading");
      void eng.startListening().then(
        () => {
          g.setLoading("idle");
          g.setPlaying(true);
        },
        () => g.setLoading("failed"),
      );
    }),
  );
  offs.push(
    g.on("frame", () => {
      if (session.birdHold) o.bird.position.set(...session.birdHold); // after the shell moved it, before the render
    }),
  );
  // picking: the shell click writes the engine's cell; the cell drives the placard highlight (also when the console picks)
  offs.push(g.on("pick", (id) => (eng.ui.selected.value = id)));
  offs.push(effect(() => g.setSelected(eng.ui.selected.value)));

  // engine -> shell: muted dimming follows the engine's own state
  for (const id of EXHIBIT_IDS) offs.push(effect(() => g.setMuted(id, eng.strips[id].params.muted.value)));

  const tmpA = new THREE.Vector3();
  const tmpH = new THREE.Vector3();
  const inScene = (id: ExhibitId) => g.isPresent(id) && anchors[id].parent !== null;
  let acc = 0;

  offs.push(
    g.on("afterRender", () => {
      if (pendingPresent) {
        pendingPresent = false;
        eng.strips.bird.params.present.value = true;
      }
      // meters -> rings
      if (g.getView() === "remix") for (const key of layers) g.setLayerLevel(key, eng.meters[key].value[0]?.peak ?? 0);
      for (const id of EXHIBIT_IDS) {
        const lv = eng.started && inScene(id) && !eng.strips[id].params.muted.value ? levelOf(eng.meters[id].value[0]?.hold ?? 0) : 0;
        g.setSounding(id, lv);
      }
      // compass + readout (matrices are fresh here)
      o.head.getWorldPosition(tmpH);
      const heading = g.pose().heading;
      const items: CompassItem[] = EXHIBIT_IDS.map((id) => {
        anchors[id].getWorldPosition(tmpA);
        tmpA.sub(tmpH);
        const bearing = (Math.atan2(tmpA.x, -tmpA.z) * 180) / Math.PI;
        let ang = bearing - heading;
        ang = ((((ang + 180) % 360) + 360) % 360) - 180;
        return { id, angleDeg: ang, distance: tmpA.length(), on: inScene(id) && !eng.strips[id].params.muted.value };
      });
      g.setCompass(items);
      // readout of the picked exhibit: write the cell only when the rounded value changes, so subscribers see calm numbers
      const sel = eng.ui.selected.value;
      const it = items.find((i) => i.id === sel);
      if (it) {
        const next = { id: it.id, distance: Math.round(it.distance * 10) / 10, angle: Math.round(it.angleDeg) };
        const cur = eng.ui.readout.value;
        if (!cur || cur.id !== next.id || cur.distance !== next.distance || cur.angle !== next.angle) eng.ui.readout.value = next;
      }
      // labels: live distance and direction, about 10 Hz
      acc += 1;
      if (acc >= 6) {
        acc = 0;
        const onTable = eng.ui.radioOn.value === "table";
        for (const i of items) {
          const id = i.id;
          const where = `${i.distance.toFixed(1)} m · ${dirName(i.angleDeg)} ${Math.abs(Math.round(i.angleDeg))}°`;
          const info: ExhibitInfo =
            id === "radio"
              ? {
                  kind: onTable ? "On table" : KIND.radio,
                  where,
                  detail: DETAIL.radio[onTable ? "table" : "turntable"],
                  action: {
                    text: onTable ? "Return to turntable →" : "Move to table →",
                    onClick: () => void session.binding?.dropRadio(onTable ? "turntable" : "table"),
                  },
                  alt: "or drag the radio",
                }
              : { kind: KIND[id], where, detail: DETAIL[id] };
          g.setLabel(id, info);
        }
      }
    }),
  );

  session.gallery = g;

  const binding: SceneBinding = {
    anchors,
    ears,
    moveRadio,
    dropRadio,
    setBirdPresent,
    dispose() {
      if (g.getView() === "remix") {
        eng.setRemix(null);
        eng.chimes.clear();
        ambience(galleryAmbience);
      }
      offs.forEach((off) => off());
      for (const id of EXHIBIT_IDS) anchors[id].removeFromParent();
      ears.removeFromParent();
      if (session.gallery === g) session.gallery = null;
      if (session.binding === binding) session.binding = null;
    },
  };
  session.binding = binding;
  return binding;
}
