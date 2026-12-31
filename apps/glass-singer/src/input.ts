/** Singing by hand: pressing a singer, the keys on the page, the computer's keyboard and outside MIDI. All end as one note of one singer. */
import * as THREE from "three";
import { MidiKeyboard } from "@audiorective/midi/web";
import type { Stage } from "../../glass-kit/src/stage";
import type { Performer } from "./performer";
import type { Body, Vowel } from "./voice/singer.js";

export interface Hands {
  canvas: HTMLCanvasElement;
  stage: Stage;
  singers: Record<Body, Performer>;
  /** Called before the first note: the page wakes the sound and leaves the song. */
  begin(): void;
  on(body: Body, midi: number, vowel: Vowel, velocity: number): void;
  /** `under` is the note of the same singer that is still held, if any: the voice falls back to it. */
  off(body: Body, midi: number, under: number | undefined, vowel: Vowel): void;
  vowel(vowel: Vowel): void;
}
export const RANGE: Record<Body, readonly [number, number]> = { man: [45, 64], woman: [57, 77] };
const VOWELS: readonly Vowel[] = ["i", "e", "a", "o", "u"];
const KEYS = "KeyA KeyW KeyS KeyE KeyD KeyF KeyT KeyG KeyY KeyH KeyU KeyJ KeyK KeyO KeyL".split(" ");
const LOW: Record<Body, number> = { man: 48, woman: 60 };
const BLACK = [1, 3, 6, 8, 10];

export type Input = ReturnType<typeof installInput>;

export function installInput(h: Hands) {
  let body: Body = "woman", vowel: Vowel = "a"; // prettier-ignore
  const held: Record<Body, number[]> = { man: [], woman: [] };
  const buttons = new Map<number, HTMLButtonElement>();
  const limit = (b: Body, midi: number) => { const [low, high] = RANGE[b]; while (midi < low) midi += 12; while (midi > high) midi -= 12; return midi; }; // prettier-ignore

  function press(midi: number, velocity = 0.8, who = body): number {
    h.begin();
    midi = limit(who, midi);
    held[who].push(midi);
    h.on(who, midi, vowel, velocity);
    buttons.get(midi - LOW[who])?.classList.add("down");
    return midi;
  }
  function lift(midi: number, who: Body): void {
    const at = held[who].lastIndexOf(midi);
    if (at < 0) return;
    held[who].splice(at, 1);
    // two sources can hold one note: it ends with the last of them
    if (held[who].includes(midi)) return;
    buttons.get(midi - LOW[who])?.classList.remove("down");
    h.off(who, midi, held[who].at(-1), vowel);
  }
  function release(): void {
    for (const b of ["man", "woman"] as const) for (const m of [...held[b]]) lift(m, b);
  }
  function choose(next: Body): void {
    if (next !== body) release();
    body = next;
    for (const b of ["man", "woman"] as const) document.getElementById(b)!.setAttribute("aria-pressed", String(b === body));
    name();
  }
  function say(next: Vowel): void {
    if (next === vowel) return;
    vowel = next;
    h.vowel(vowel);
    document.querySelectorAll<HTMLElement>("[data-vowel]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.vowel === vowel)));
  }
  for (const b of ["man", "woman"] as const) document.getElementById(b)!.onclick = () => choose(b);
  document.querySelectorAll<HTMLElement>("[data-vowel]").forEach((b) => (b.onclick = () => say(b.dataset.vowel as Vowel)));

  // ---------- keys on the page: a finger may slide along them ----------
  const keys = document.getElementById("keys")!;
  const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
  for (let i = 0; i <= 14; i++) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = BLACK.includes(i % 12) ? "black" : "white";
    b.dataset.key = String(i);
    buttons.set(i, b);
    keys.append(b);
    b.addEventListener("keydown", (e) => {
      if ((e.key !== "Enter" && e.key !== " ") || e.repeat) return;
      e.preventDefault();
      const midi = press(LOW[body] + i), who = body, key = e.key; // prettier-ignore
      // the key may come up somewhere else
      const up = (u: KeyboardEvent) => { if (u.key === key) { removeEventListener("keyup", up); lift(midi, who); } }; // prettier-ignore
      addEventListener("keyup", up);
    });
    // a screen reader or voice control presses without a pointer: a short note
    b.addEventListener("click", (e) => {
      if (e.detail) return;
      const midi = press(LOW[body] + i), who = body; // prettier-ignore
      setTimeout(() => lift(midi, who), 700);
    });
  }
  /** The keys say which octave they are: his lie one below hers. */
  function name(): void {
    buttons.forEach((b, i) => b.setAttribute("aria-label", `${NAMES[i % 12]}${Math.floor((LOW[body] + i) / 12) - 1}`));
  }
  name();
  const fingers = new Map<number, { midi: number; who: Body; key: string }>();
  const under = (e: PointerEvent) =>
    (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>("#keys button")?.dataset.key;
  keys.addEventListener("pointerdown", (e) => {
    const key = under(e);
    if (!key) return;
    e.preventDefault();
    keys.setPointerCapture(e.pointerId);
    fingers.set(e.pointerId, { midi: press(LOW[body] + Number(key)), who: body, key });
  });
  keys.addEventListener("pointermove", (e) => {
    const f = fingers.get(e.pointerId), key = f && under(e); // prettier-ignore
    if (!f || !key || key === f.key) return;
    // the new note before the old one ends, so that the voice glides over
    const midi = press(LOW[f.who] + Number(key), 0.8, f.who);
    lift(f.midi, f.who);
    Object.assign(f, { midi, key });
  });
  const up = (e: PointerEvent) => { const f = fingers.get(e.pointerId); if (f) { fingers.delete(e.pointerId); lift(f.midi, f.who); } }; // prettier-ignore
  keys.addEventListener("pointerup", up);
  keys.addEventListener("pointercancel", up);

  // ---------- pressing a singer ----------
  const at = new THREE.Vector3();
  /** Which singer is under the pointer, how high (0 hips, 1 crown) and how far aside (-1..1). */
  function touch(e: PointerEvent, who?: Body) {
    const r = h.canvas.getBoundingClientRect();
    const seen = (["man", "woman"] as const).map((b) => {
      const p = h.singers[b].human, top = p.at("head"), hips = p.at("root"); // prettier-ignore
      const px = (v: THREE.Vector3) => { at.copy(v).project(h.stage.camera); return [r.left + ((at.x + 1) / 2) * r.width, r.top + ((1 - at.y) / 2) * r.height] as const; }; // prettier-ignore
      const [x0, y0] = px(top.setY(top.y + 0.16)), [, y1] = px(hips), size = y1 - y0; // prettier-ignore
      return { b, high: (y1 - e.clientY) / size, aside: (e.clientX - x0) / (size * 0.38) };
    });
    const hit = who ? seen.find((s) => s.b === who)! : seen.filter((s) => Math.abs(s.aside) < 0.85 && s.high > -0.5 && s.high < 1.08).sort((a, b) => Math.abs(a.aside) - Math.abs(b.aside))[0]; // prettier-ignore
    return hit && { who: hit.b, midi: Math.round(THREE.MathUtils.lerp(...RANGE[hit.b], THREE.MathUtils.clamp(hit.high, 0, 1))), vowel: VOWELS[THREE.MathUtils.clamp(Math.floor((hit.aside + 1) * 2.5), 0, 4)]! }; // prettier-ignore
  }
  const pointers = new Map<number, { midi: number; who: Body }>();
  h.canvas.addEventListener("pointerdown", (e) => {
    const s = touch(e);
    if (!s) return;
    e.preventDefault();
    h.canvas.setPointerCapture(e.pointerId);
    choose(s.who);
    say(s.vowel);
    pointers.set(e.pointerId, { midi: press(s.midi, 0.8, s.who), who: s.who });
  });
  h.canvas.addEventListener("pointermove", (e) => {
    const p = pointers.get(e.pointerId), s = touch(e, p?.who); // prettier-ignore
    h.canvas.classList.toggle("sing", !!(p ?? s));
    if (!p || !s) return;
    say(s.vowel);
    if (s.midi === p.midi) return;
    const midi = press(s.midi, 0.8, p.who);
    lift(p.midi, p.who);
    p.midi = midi;
  });
  const leave = (e: PointerEvent) => { const p = pointers.get(e.pointerId); if (p) { pointers.delete(e.pointerId); lift(p.midi, p.who); } }; // prettier-ignore
  h.canvas.addEventListener("pointerup", leave);
  h.canvas.addEventListener("pointercancel", leave);

  // ---------- the computer's keyboard ----------
  const typed = new Map<string, { midi: number; who: Body }>();
  addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const digit = /^(?:Digit|Numpad)([1-5])$/.exec(e.code), i = KEYS.indexOf(e.code); // prettier-ignore
    if (digit) say(VOWELS[Number(digit[1]) - 1]!);
    else if (e.code === "KeyZ") choose("man");
    else if (e.code === "KeyX") choose("woman");
    else if (i >= 0 && !typed.has(e.code)) typed.set(e.code, { midi: press(LOW[body] + i), who: body });
  });
  addEventListener("keyup", (e) => { const k = typed.get(e.code); if (k) { typed.delete(e.code); lift(k.midi, k.who); } }); // prettier-ignore
  addEventListener("blur", () => { typed.clear(); release(); }); // prettier-ignore

  return { press, lift, release, singer: () => body };
}

/** Every MIDI keyboard sings with the chosen singer. Call from a click. */
export async function openMidi(
  context: BaseAudioContext,
  input: Pick<Input, "press" | "lift" | "singer">,
  changed: (inputs: number) => void,
  access?: MIDIAccess,
): Promise<void> {
  const sounding = new Map<number, { midi: number; who: Body }>();
  const midi = await MidiKeyboard.open(context, {
    access,
    instrument: {
      noteOn(note, { velocity = 1 } = {}) {
        const old = sounding.get(note);
        const who = input.singer();
        sounding.set(note, { midi: input.press(note, velocity, who), who });
        if (old) input.lift(old.midi, old.who);
      },
      noteOff(note) {
        const old = sounding.get(note);
        if (!old) return;
        sounding.delete(note);
        input.lift(old.midi, old.who);
      },
    },
  });
  midi.inputs.subscribe((list) => changed(list.length), { immediate: true });
}
