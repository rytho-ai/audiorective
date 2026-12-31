/** Playing by hand: the pointer on the strings, the computer keyboard and outside MIDI. Each ends as a note on a string. */
import * as THREE from "three";
import { MidiKeyboard } from "@audiorective/midi/web";
import { fretX, stringY, FRET_COUNT, SCALE, type Bass } from "./bass";
import { OPEN } from "./bass-model.js";
import { place } from "./fingering";

export interface Hands {
  /** Sound and show a note. `glide` in seconds slides from the note the string already holds. */
  press(string: number, fret: number, velocity: number, plucked: boolean, glide?: number): void;
  lift(string: number, fret: number): void;
  /** The fret under the index finger right now. */
  position(): number;
}

const GHOST_VELOCITY = 0.14;
const NECK_FROM = fretX(FRET_COUNT) - 0.004;
const fretAt = (x: number) => {
  if (x >= SCALE || x < NECK_FROM) return 0;
  for (let n = 1; n <= FRET_COUNT; n++) if (fretX(n) <= x) return n;
  return FRET_COUNT;
};

export function installInput(canvas: HTMLCanvasElement, camera: THREE.Camera, bass: Bass, hands: Hands) {
  // ---------- pointer ----------
  const ray = new THREE.Raycaster();
  const held = new Map<number, { string: number; fret: number }>();
  const origin = new THREE.Vector3(),
    direction = new THREE.Vector3();
  function locate(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
    origin.copy(ray.ray.origin);
    direction.copy(ray.ray.origin).add(ray.ray.direction);
    bass.group.worldToLocal(origin);
    bass.group.worldToLocal(direction).sub(origin);
    const k = (0.022 - origin.z) / direction.z;
    return k > 0 ? { x: origin.x + direction.x * k, y: origin.y + direction.y * k } : null;
  }
  canvas.addEventListener("pointerdown", (e) => {
    const p = locate(e);
    if (!p || p.x < -0.03 || p.x > SCALE + 0.01) return;
    let string = 0;
    for (let i = 1; i < 4; i++) if (Math.abs(p.y - stringY(i, p.x)) < Math.abs(p.y - stringY(string, p.x))) string = i;
    if (Math.abs(p.y - stringY(string, p.x)) > 0.016) return;
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const fret = fretAt(p.x) || typed();
    held.set(e.pointerId, { string, fret });
    hands.press(string, fret, 0.82, true);
  });
  canvas.addEventListener("pointermove", (e) => {
    const h = held.get(e.pointerId);
    if (!h || !h.fret) return;
    const p = locate(e);
    if (!p) return;
    const fret = fretAt(p.x);
    if (!fret || fret === h.fret) return;
    // the finger stays down and runs along the string: a slide
    hands.press(h.string, fret, 0.8, false, 0.07);
    hands.lift(h.string, h.fret);
    h.fret = fret;
  });
  const up = (e: PointerEvent) => {
    const h = held.get(e.pointerId);
    if (!h) return;
    held.delete(e.pointerId);
    hands.lift(h.string, h.fret);
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);

  // ---------- computer keyboard ----------
  const PLUCK = ["KeyA", "KeyS", "KeyD", "KeyF"];
  const MUTE = ["KeyZ", "KeyX", "KeyC", "KeyV"];
  const digits = new Map<string, number>(); // held number keys, latest last
  const strings = new Map<string, { string: number; fret: number; ghost: boolean }>();
  function typed() {
    return [...digits.values()].pop() ?? 0;
  }
  function refret() {
    const fret = typed();
    for (const s of strings.values()) {
      if (s.ghost || s.fret === fret) continue;
      hands.press(s.string, fret, 0.7, false);
      hands.lift(s.string, s.fret);
      s.fret = fret;
    }
  }
  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
    if (digit) {
      e.preventDefault();
      if (e.repeat) return;
      digits.delete(e.code);
      digits.set(e.code, Math.min(FRET_COUNT, (Number(digit[1]) || 10) + (e.shiftKey ? 10 : 0)));
      refret();
      return;
    }
    const pluck = PLUCK.indexOf(e.code);
    const mute = MUTE.indexOf(e.code);
    const string = Math.max(pluck, mute);
    if (string < 0) return;
    e.preventDefault();
    if (e.repeat || strings.has(e.code)) return;
    const s = { string, fret: typed(), ghost: mute >= 0 };
    strings.set(e.code, s);
    hands.press(string, s.fret, s.ghost ? GHOST_VELOCITY : 0.82, true);
  });
  addEventListener("keyup", (e) => {
    if (digits.delete(e.code)) refret();
    const s = strings.get(e.code);
    if (s) {
      strings.delete(e.code);
      hands.lift(s.string, s.fret);
    }
  });
  addEventListener("blur", () => {
    digits.clear();
    for (const s of [...strings.values(), ...held.values()]) hands.lift(s.string, s.fret);
    strings.clear();
    held.clear();
  });
}

/** Every MIDI keyboard or controller: each note goes to the string and fret nearest the hand. Call from a click. */
export async function openMidi(context: BaseAudioContext, hands: Hands, changed: (inputs: number) => void, access?: MIDIAccess) {
  const sounding = new Map<number, { string: number; fret: number }>();
  const noteOff = (note: number) => {
    const old = sounding.get(note);
    if (!old) return;
    sounding.delete(note);
    hands.lift(old.string, old.fret);
  };
  const midi = await MidiKeyboard.open(context, {
    access,
    instrument: {
      noteOn(note, { velocity = 1 } = {}) {
        noteOff(note);
        // fold what a bass cannot reach into its range by octaves
        let m = note;
        while (m < OPEN[0]!) m += 12;
        while (m > OPEN[3]! + FRET_COUNT) m -= 12;
        const s = place(m, hands.position(), new Set([...sounding.values()].map((x) => x.string)));
        sounding.set(note, s);
        hands.press(s.string, s.fret, velocity, true);
      },
      noteOff,
    },
  });
  midi.inputs.subscribe((list) => changed(list.length), { immediate: true });
}
