import "./i18n";
import "./guide";
import { attach } from "@audiorective/threejs";
import { toggleMenu, menusSupported } from "../../instrument-menu";
import { LOOKS } from "../../glass-kit/src/glass";
import { pictureButton } from "../../glass-kit/src/picture";
import man from "../../glass-kit/assets/man-stage.bin?url";
import woman from "../../glass-kit/assets/woman-stage.bin?url";
import { BODIES, createAudio, mix, singSong, type Sung as Finished, type Vowel } from "./audio";
import { agentTools } from "./agent";
import { serveAgent } from "../../glass-kit/src/agent";
import { installInput, openMidi } from "./input";
import { Performer, type Part } from "./performer";
import { SONGS, toNote, type Song } from "./songs";
import { isTyped, readTyped, type TypedSong } from "./typed";
import { createTheatre, VIEWS, type ViewName } from "./theatre";
import { planSong } from "./voice/plan.js";
import type { FaceCurves } from "./voice/face.js";
import type { Body } from "./voice/singer.js";
import { t } from "./i18n";
import { Words } from "./words";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("stage"), play = $<HTMLButtonElement>("play"), hint = $("hint"), readout = $("readout"); // prettier-ignore

const stage = createTheatre(canvas);
const [audio, him, her] = await Promise.all([
  createAudio(),
  Performer.load("man", man, LOOKS.honey, "#ffb765"),
  Performer.load("woman", woman, LOOKS.jade, "#ffd79a"),
]);
const singers: Record<Body, Performer> = { man: him, woman: her };
him.other = her;
her.other = him;
for (const s of [him, her]) {
  stage.add(s.human);
  stage.scene.add(s.air.group);
}
attach(audio.engine, stage.renderer);

// ---------- the piece: planned at once, its faces worked out in a worker each, its sound a breath at a time ----------
interface Ready {
  song: Song;
  parts: Record<Body, Part>;
  sound: Record<Body, Finished>;
  duration: number;
}
let song: Song | TypedSong = SONGS[0]!;
let ready: Ready | undefined;
let job = 0;
/** `held` shows one instant chosen through window.glass. */
let mode: "hand" | "song" | "paused" | "held" = "hand";
let heldAt = 0;
const words = new Words($("words"));
const kept = new Map<string, Ready>();

function faces(plan: Part["plan"]): Promise<FaceCurves> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./face.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => { resolve(data as FaceCurves); worker.terminate(); }; // prettier-ignore
    worker.onerror = (e) => { reject(new Error(e.message || "The faces could not be loaded.")); worker.terminate(); }; // prettier-ignore
    worker.postMessage(plan);
  });
}
/** Start as soon as the piece is learned: set when a change interrupts the song, taken back by Stop and by singing oneself. */
let eager = false;
/** Learns a piece. Resolves to false when another piece was asked for meanwhile or it could not be learned. */
async function learn(next: Song | TypedSong): Promise<boolean> {
  const mine = job + 1;
  try {
    return await rehearse(next);
  } catch (error) {
    if (mine !== job) return false;
    // Play stays a way out: it tries again
    console.error(error);
    ready = undefined;
    play.disabled = false;
    hint.textContent = "The singers could not learn the piece. Press Play to try again.";
    return false;
  }
}
async function rehearse(asked: Song | TypedSong): Promise<boolean> {
  const mine = ++job, key = `${asked.id} ${asked.bpm}`; // prettier-ignore
  stop();
  song = asked;
  play.disabled = true;
  let done = kept.get(key);
  if (!done) {
    const next = isTyped(asked) ? await readTyped(asked) : asked;
    if (mine !== job) return false;
    const plans = Object.fromEntries(BODIES.map((b) => [b, planSong(next.parts[b].map(toNote), { bpm: next.bpm, body: b })])) as Record<
      Body,
      Part["plan"]
    >;
    const total = plans.man.phrases.length + plans.woman.phrases.length;
    let count = 0;
    const say = () => mine === job && (hint.textContent = `The singers are learning the piece: ${count} of ${total}`);
    say();
    const step = () => { count++; say(); }; // prettier-ignore
    const [mf, wf, ms, ws] = await Promise.all([
      faces(plans.man),
      faces(plans.woman),
      singSong(next, plans.man, audio.context.sampleRate, step, () => mine !== job),
      singSong(next, plans.woman, audio.context.sampleRate, step, () => mine !== job),
    ]);
    if (mine !== job) return false;
    done = {
      song: next,
      parts: { man: { song: next, plan: plans.man, face: mf, level: ms.level }, woman: { song: next, plan: plans.woman, face: wf, level: ws.level } },
      sound: { man: ms, woman: ws },
      duration: Math.max(plans.man.duration, plans.woman.duration) + 1,
    };
    kept.set(key, done);
    if (kept.size > 4) kept.delete(kept.keys().next().value!);
  }
  if (mine !== job) return false;
  ready = done;
  audio.clock.bpm.value = asked.bpm;
  audio.parts = done.sound;
  for (const b of BODIES) singers[b].part = done.parts[b];
  words.load(done.song, done.parts);
  play.disabled = false;
  hint.textContent = "Press a singer and move: up is higher, sideways changes the vowel.";
  return true;
}

// ---------- transport ----------
const songSeconds = () => {
  const { clock, engine } = audio, beat = clock.state.value === "playing" ? clock.timeline.timeToBeat(engine.core.time.heard) : clock.beat; // prettier-ignore
  return Math.max(0, (beat * 60) / clock.bpm.value);
};
const label = () => (play.textContent = mode === "song" ? "Ⅱ Pause" : mode === "paused" ? "▶ Resume" : "▶ Play");
function stop() {
  audio.clock.stop();
  mode = "hand";
  document.body.classList.remove("singing");
  words.show(-1);
  label();
}
/** Stop, as someone asks for it: also what was about to start. */
function quit() {
  eager = false;
  stop();
}
function start() {
  eager = false;
  void audio.context.resume();
  input.release();
  audio.clock.stop();
  audio.clock.start(audio.context.currentTime + 0.06);
  mode = "song";
  label();
}
play.onclick = () => {
  void audio.context.resume();
  if (!ready) {
    eager = true;
    return void change(song);
  }
  if (mode === "song") {
    audio.clock.pause();
    mode = "paused";
  } else if (mode === "paused") {
    audio.clock.resume();
    mode = "song";
  } else return start();
  label();
};
$("restart").onclick = quit;

/** A styled drop-down; without the Popover API each press takes the next choice. */
function menu<T>(button: HTMLElement, name: string, items: readonly T[], text: (item: T) => string, current: () => T, choose: (item: T) => void) {
  const show = () => (button.textContent = text(current()));
  const pick = (item: T) => { choose(item); show(); }; // prettier-ignore
  button.onclick = () => {
    if (!menusSupported) return pick(items[(items.indexOf(current()) + 1) % items.length]!);
    toggleMenu(button, t(name), items.map((item) => ({ label: t(text(item)), selected: item === current(), choose: () => pick(item) }))); // prettier-ignore
  };
  show();
  return show;
}
let view: ViewName = "Wide";
const showView = menu($("camera"), "Camera", Object.keys(VIEWS) as ViewName[], (v) => v, () => view, (v) => stage.show((view = v))); // prettier-ignore
const tempo = $<HTMLInputElement>("bpm"), speed = () => ($("speed").textContent = `${tempo.value} BPM`); // prettier-ignore
let base = song;
/** Takes up a piece and plays on when one was playing. */
async function change(next: Song | TypedSong) {
  if (mode === "song") eager = true;
  tempo.value = String(next.bpm);
  speed();
  if ((await learn(next)) && eager) start();
}
const showPiece = menu($("song"), "Piece", SONGS, (s) => s.title, () => base, (next) => { base = next; void change(next); }); // prettier-ignore
tempo.oninput = speed;
tempo.onchange = () => void change({ ...base, bpm: Number(tempo.value) });

let breath = true;
$("breath").onclick = () => {
  breath = !breath;
  $("breath").setAttribute("aria-pressed", String(breath));
  for (const s of [him, her]) s.air.strength = breath ? 1 : 0;
};
pictureButton($<HTMLButtonElement>("hd"), (p) => stage.picture(p));
$("film").onclick = () => document.body.classList.add("clean");
$("exit").onclick = () => document.body.classList.remove("clean");

// ---------- by hand ----------
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];
const SAY: Record<string, string> = { i: "ee", e: "eh", a: "ah", o: "oh", u: "oo" };
function show(body: Body, midi: number, vowel: string, velocity = 0.8) {
  singers[body].note(midi, vowel as Vowel, velocity);
  readout.textContent = `${body === "man" ? "Him" : "Her"} · ${NAMES[midi % 12]}${Math.floor(midi / 12) - 1} · ${SAY[vowel] ?? vowel}`;
}
const input = installInput({
  canvas,
  stage,
  singers,
  begin() {
    eager = false;
    void audio.context.resume();
    if (mode === "song" || mode === "paused") stop();
    mode = "hand";
  },
  on(body, midi, vowel, velocity) {
    audio.noteOn(body, midi, velocity);
    show(body, midi, vowel, velocity);
  },
  off(body, midi, under, vowel) {
    audio.noteOff(body, midi);
    // the voice falls back to the key still held below, and so does the singer
    if (under === undefined) singers[body].release();
    else show(body, under, vowel);
  },
  vowel(vowel) {
    audio.vowel(vowel as Vowel);
    for (const s of [him, her]) s.vowel(vowel);
  },
});
$<HTMLInputElement>("vibrato").oninput = (e) => {
  for (const b of BODIES) audio.voices[b].singer.params.vibrato.value = Number((e.target as HTMLInputElement).value);
};
const midi = $<HTMLButtonElement>("midi");
midi.onclick = async () => {
  void audio.context.resume();
  // asked once: a second set of ears would sing every note twice
  midi.disabled = true;
  try {
    await openMidi(audio.context, input, (n) => {
      $("midi").textContent = n ? `MIDI on · ${n}` : "No MIDI device";
      $("midi").setAttribute("aria-pressed", String(n > 0));
    });
  } catch {
    midi.disabled = false;
    hint.textContent = "MIDI is not available in this browser.";
  }
};

// ---------- the picture ----------
/** Draws song time `at` for both and marks the words. */
function perform(at: number) {
  document.body.classList.add("singing");
  for (const s of [him, her]) s.perform(at);
  words.show(at);
}
let drag: { x: number; y: number } | null = null;
canvas.addEventListener("pointerdown", (e) => { if (!e.defaultPrevented) { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); } }); // prettier-ignore
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  stage.lean((e.clientX - drag.x) * 0.005, (e.clientY - drag.y) * 0.004);
  drag = { x: e.clientX, y: e.clientY };
});
for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => (drag = null));
const halt = stage.run((dt) => {
  if (mode === "held") return;
  if (ready && (mode === "song" || mode === "paused")) {
    const at = songSeconds();
    if (mode === "song" && at > ready.duration) return stop();
    perform(at);
  } else for (const s of [him, her]) s.idle(dt);
});

serveAgent(
  audio.context,
  agentTools({
    audio,
    async sing(next) {
      base = next;
      showPiece();
      eager = true;
      await change(next);
      return mode === "song" && song === next;
    },
    stop: quit,
    current: () => ({ title: song.title, bpm: song.bpm, mode, seconds: Math.round(songSeconds() * 100) / 100 }),
  }),
);

const glass = {
  get duration() {
    return ready?.duration ?? 0;
  },
  /** Draws one instant of the piece and holds it; `camera` moves without gliding. */
  at(seconds: number, camera?: ViewName | { from: [number, number, number]; to: [number, number, number]; fov?: number }) {
    mode = "held";
    heldAt = seconds;
    if (typeof camera === "string") { view = camera; showView(); stage.cut(camera); } else if (camera) stage.place(camera); // prettier-ignore
    perform(seconds);
    stage.render(camera ? 0 : 1);
    return { him: him.state(), her: her.state() };
  },
  /** The finished sound of both singers, before the room: two mono parts. */
  sound: () => ready && { man: ready.sound.man.buffer, woman: ready.sound.woman.buffer, sampleRate: audio.context.sampleRate },
  /** The duet through the whole room, both channels, for a film. */
  mix: async (seconds = ready!.duration + 1.5) => { const b = await mix(ready!.sound, seconds, audio.context.sampleRate); return [b.getChannelData(0), b.getChannelData(1)]; }, // prettier-ignore
  status: () => ({
    ready: !!ready && !play.disabled,
    song: song.id,
    bpm: song.bpm,
    mode,
    view,
    seconds: mode === "held" ? heldAt : songSeconds(),
    audio: audio.context.state,
  }),
  learn: (id: string, bpm?: number) => { const s = SONGS.find((x) => x.id === id)!; base = s; return learn(bpm ? { ...s, bpm } : s); }, // prettier-ignore
  halt,
};
declare global {
  interface Window {
    glass: typeof glass;
  }
}
window.glass = glass;
void learn(song);
