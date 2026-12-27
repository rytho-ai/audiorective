import { effect } from "@audiorective/core";
import { MidiInputs, type MidiInputMessageEvent } from "@audiorective/midi/web";
import { attach } from "@audiorective/threejs";
import * as THREE from "three";
import { LOOKS } from "../../glass-kit/src/glass";
import { pictureButton } from "../../glass-kit/src/picture";
import { Human } from "../../glass-kit/src/human";
import man from "../../glass-kit/assets/man.bin?url";
import { serveAgent } from "../../glass-kit/src/agent";
import { agentTools } from "./agent";
import { createSound, mix, type Sound } from "./audio";
import { t } from "./i18n";
import { PIECES } from "./kit-model.js";
import { createDrummer } from "./drummer";
import { createKit } from "./kit";
import type { PieceName } from "./pieces";
import { createPlayer } from "./player";
import { SONGS, songHits, songSeconds, type Song } from "./songs";
import { createStage, type View } from "./stage";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("stage");
const play = $<HTMLButtonElement>("play"),
  choose = $<HTMLSelectElement>("song"),
  tempo = $<HTMLInputElement>("bpm"),
  foot = $<HTMLButtonElement>("foot"),
  midi = $<HTMLButtonElement>("midi");

const stage = createStage(canvas);
const kit = createKit();
const player = createPlayer(kit);
kit.group.traverse((o) => {
  if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
});
stage.scene.add(kit.group, player.group);
const person = await Human.load({ url: man, look: LOOKS.ice });
stage.add(person);
const drummer = createDrummer(person, kit, player);

const NAMES: Record<PieceName, string> = {
  kick: "Kick",
  snare: "Snare",
  sidestick: "Rim",
  hat: "Hi-hat",
  open: "Open hat",
  pedal: "Pedal",
  tomHi: "High tom",
  tomLo: "Low tom",
  floor: "Floor tom",
  crash: "Crash",
  ride: "Ride",
  bell: "Bell",
  sticks: "Sticks",
};
const KEYS: Record<string, PieceName> = {
  Space: "kick",
  KeyF: "snare",
  KeyD: "sidestick",
  KeyJ: "hat",
  KeyK: "open",
  KeyB: "pedal",
  KeyR: "tomHi",
  KeyT: "tomLo",
  KeyG: "floor",
  KeyY: "crash",
  KeyU: "ride",
  KeyI: "bell",
};

let song: Song = SONGS[0]!;
let hits = songHits(song);
let sound: Sound | null = null;
let opening: Promise<Sound> | null = null;
let phase: "stopped" | "playing" | "paused" = "stopped";
/** An instant asked for through window.glass.at, shown until something is played. */
let frozen: number | null = null;
let error: string | null = null;
let footUp = 0;

const say = (text: string) => ($("readout").textContent = text);

function select(next: Song) {
  song = next;
  hits = songHits(song);
  player.load(hits);
  drummer.score(song.bpm, songSeconds(song));
  kit.score(hits);
  stop();
  sound?.load(song);
  tempo.value = String(song.bpm);
  $("speed").textContent = `${song.bpm} BPM`;
}

/** The first gesture opens the audio; later calls return the same graph. */
function open(): Promise<Sound> {
  opening ??= (async () => {
    const context = new AudioContext({ latencyHint: "interactive" });
    void context.resume();
    const made = await createSound(context);
    attach(made.engine, stage.renderer);
    made.load(song);
    made.clock.bpm.value = Number(tempo.value);
    made.pedal(footUp);
    sound = made;
    return made;
  })().catch((e: unknown) => {
    error = String(e);
    opening = null;
    $("hint").textContent = t("Audio could not start. Reload to try again.");
    throw e;
  });
  if (sound && sound.context.state !== "running") void sound.context.resume();
  return opening;
}

function label() {
  play.textContent = t(phase === "playing" ? "Ⅱ Pause" : phase === "paused" ? "▶ Resume" : "▶ Play");
}
function stop() {
  phase = "stopped";
  sound?.clock.stop();
  label();
}
play.onclick = async () => {
  frozen = null;
  const s = await open();
  await s.context.resume();
  if (phase === "playing") {
    s.clock.pause();
    phase = "paused";
  } else if (phase === "paused") {
    s.clock.play();
    phase = "playing";
  } else {
    s.start();
    phase = "playing";
  }
  label();
};
$("restart").onclick = stop;
choose.onchange = () => select(SONGS[choose.selectedIndex]!);
tempo.oninput = () => {
  const bpm = Number(tempo.value);
  $("speed").textContent = `${bpm} BPM`;
  if (sound) sound.clock.bpm.value = bpm;
};
$<HTMLSelectElement>("camera").onchange = (e) =>
  stage.view((["Wide", "Hands", "Feet", "Overhead"] as View[])[(e.target as HTMLSelectElement).selectedIndex]!);
pictureButton($<HTMLButtonElement>("hd"), (p) => stage.picture(p));
$("film").onclick = () => document.querySelector("main")!.classList.add("clean");
$("exit").onclick = () => document.querySelector("main")!.classList.remove("clean");

// ---------- playing by hand ----------
function strike(piece: PieceName, velocity: number, spot?: number, point?: THREE.Vector3) {
  frozen = null;
  // with the foot up, the closed hat is an open one
  const lands: PieceName = piece === "hat" && footUp > 0.5 ? "open" : piece;
  const go = () => {
    sound!.play(piece, velocity, spot);
    player.play({ piece: lands, velocity, point: piece === "hat" || piece === "open" || piece === "sidestick" ? undefined : point });
    kit.strike(piece, velocity, spot, point);
    say(`${t(NAMES[lands])} · ${Math.round(velocity * 100)}%`);
    for (const b of document.querySelectorAll<HTMLButtonElement>(`[data-piece="${piece}"]`)) {
      b.classList.add("hit");
      setTimeout(() => b.classList.remove("hit"), 110);
    }
  };
  if (sound) {
    if (sound.context.state !== "running") void sound.context.resume();
    go();
  } else void open().then(go);
}

/** The left foot: lifted lets the hats ring, putting it down makes them chick. */
function lift(up: boolean) {
  footUp = up ? 1 : 0;
  player.hatFoot = footUp;
  sound?.pedal(footUp);
  foot.setAttribute("aria-pressed", String(up));
  if (!sound) void open();
}
foot.onpointerdown = (e) => {
  e.preventDefault();
  foot.setPointerCapture(e.pointerId);
  lift(true);
};
foot.onpointerup = foot.onpointercancel = () => lift(false);
foot.onkeydown = (e) => {
  if ((e.code === "Enter" || e.code === "Space") && !e.repeat) {
    e.preventDefault();
    e.stopPropagation();
    lift(true);
  }
};
foot.onkeyup = (e) => {
  if (e.code === "Enter" || e.code === "Space") lift(false);
};

for (const b of document.querySelectorAll<HTMLButtonElement>("[data-piece]")) {
  const piece = b.dataset.piece as PieceName;
  // higher up the pad is a harder stroke
  b.onpointerdown = (e) => {
    const box = b.getBoundingClientRect();
    strike(piece, 0.95 - 0.55 * Math.max(0, Math.min(1, (e.clientY - box.top) / box.height)));
  };
  b.onclick = (e) => {
    if (e.detail === 0) strike(piece, 0.75);
  };
}

// Space is the kick: a button that was clicked does not keep it. One reached with Tab does.
document.addEventListener("click", (e) => {
  if (e.detail) (e.target as Element).closest<HTMLElement>("footer button, header button:not([aria-haspopup])")?.blur();
});
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target as HTMLElement;
  if (target.matches("select, input") || document.querySelector("dialog[open]")) return;
  if (e.code === "Space" && target.closest("button, a")) return;
  if (e.code === "KeyV") {
    if (!e.repeat) lift(true);
  } else if (e.code === "KeyP") {
    if (!e.repeat) play.click();
  } else if (e.code in KEYS) {
    e.preventDefault();
    if (!e.repeat) strike(KEYS[e.code]!, e.shiftKey ? 1 : 0.74);
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "KeyV") lift(false);
});
window.addEventListener("blur", () => footUp && lift(false));

// A drum is struck where it is clicked. The speed of the pointer on its way down is the strength of the blow.
const ray = new THREE.Raycaster(),
  pointer = new THREE.Vector2();
let trail: { x: number; y: number; at: number }[] = [];
let pressed = false,
  inside: PieceName | null = null;
function under(e: PointerEvent) {
  const box = canvas.getBoundingClientRect();
  pointer.set(((e.clientX - box.left) / box.width) * 2 - 1, -((e.clientY - box.top) / box.height) * 2 + 1);
  ray.setFromCamera(pointer, stage.camera);
  return kit.pick(ray);
}
function flick(e: PointerEvent) {
  trail.push({ x: e.clientX, y: e.clientY, at: e.timeStamp });
  trail = trail.filter((p) => e.timeStamp - p.at < 90);
  const first = trail[0]!,
    time = Math.max(16, e.timeStamp - first.at);
  // pixels per millisecond: still is a gentle stroke, a fast swipe is a full one
  const speed = Math.hypot(e.clientX - first.x, e.clientY - first.y) / time;
  return Math.min(1, 0.55 + speed * 0.22);
}
canvas.addEventListener("pointermove", (e) => {
  const velocity = flick(e);
  const found = under(e);
  canvas.style.cursor = found ? "pointer" : "default";
  // drumming with a held pointer: each new piece it sweeps onto sounds
  if (pressed && found && found.piece !== inside && velocity > 0.62) strike(found.piece, velocity, found.spot, found.point);
  if (pressed) inside = found?.piece ?? null;
});
canvas.addEventListener("pointerdown", (e) => {
  pressed = true;
  const found = under(e);
  inside = found?.piece ?? null;
  if (found) strike(found.piece, flick(e), found.spot, found.point);
});
window.addEventListener("pointerup", () => (pressed = false));
window.addEventListener("pointercancel", () => (pressed = false));

// ---------- a drum pad over MIDI ----------
let pads: MidiInputs | null = null;
midi.onclick = async () => {
  if (pads) {
    pads.dispose();
    pads = null;
    midi.setAttribute("aria-pressed", "false");
    say(t("MIDI pad off"));
    return;
  }
  void open();
  // the browser may take its time to ask: a second press must not open a second pad
  midi.disabled = true;
  try {
    pads = await MidiInputs.open();
  } catch {
    say(t("This browser gave no MIDI access."));
    return;
  } finally {
    midi.disabled = false;
  }
  midi.setAttribute("aria-pressed", "true");
  effect(() => {
    if (pads) say(pads.inputs.value.length ? (pads.inputs.value[0]!.name ?? "MIDI") : t("No MIDI device yet. Plug one in."));
  });
  pads.addEventListener("midimessage", (event: MidiInputMessageEvent) => {
    const [status = 0, number = 0, value = 0] = event.data;
    if ((status & 0xf0) === 0x90 && value > 0) {
      const piece = PIECES[number] as PieceName | undefined;
      if (piece) strike(piece, value / 127);
    } else if ((status & 0xf0) === 0xb0 && number === 4) {
      // the hi-hat pedal of an electronic kit: 127 is pressed shut
      footUp = 1 - value / 127;
      player.hatFoot = footUp;
      sound?.pedal(footUp);
    }
  });
};

// ---------- the picture ----------
/** The instant of the piece on show, in its own seconds; null when no piece is running. */
function songNow(): number | null {
  if (frozen !== null) return frozen;
  if (phase === "stopped" || !sound) return null;
  return (sound.heardBeat() * 60) / song.bpm;
}
function draw(at: number | null, dt: number) {
  kit.at(at);
  kit.update(dt);
  player.update(dt);
  player.perform(at);
  // a piece that is held still keeps its hands where they are; the person goes on breathing
  held = phase === "paused" ? held + dt : held * Math.exp(-dt * 4);
  drummer.perform(at, dt, frozen === null ? held : 0);
  stage.render(dt);
}
let held = 0;
let last = performance.now();
stage.renderer.setAnimationLoop((now) => {
  const dt = Math.max(0, Math.min(0.1, (now - last) / 1000));
  last = now;
  if (phase === "playing" && sound && sound.clock.beat >= song.beats) stop();
  draw(songNow(), dt);
});

player.load(hits);
drummer.score(song.bpm, songSeconds(song));
kit.score(hits);
play.disabled = false;
$("hint").textContent = t("Click or tap a drum. Flick to hit harder.");

declare global {
  interface Window {
    glass: unknown;
  }
}
window.glass = {
  get duration() {
    return songSeconds(song);
  },
  /** Draws that instant of the chosen piece and returns the contacts. */
  at(seconds: number, camera?: Parameters<typeof stage.place>[0]) {
    if (phase !== "stopped") stop();
    if (camera) stage.place(camera);
    frozen = seconds;
    held = 0;
    draw(seconds, 1);
    return player.contacts(seconds);
  },
  learn(id: string) {
    const i = SONGS.findIndex((s) => s.id === id);
    choose.selectedIndex = i;
    select(SONGS[i]!);
  },
  /** The piece through the whole sound chain, both channels, for a film. */
  mix: async (seconds = songSeconds(song) + 1, lead = 0) => {
    const b = await mix(song, seconds, 48000, lead);
    return [b.getChannelData(0), b.getChannelData(1)];
  },
  status: () => ({
    ready: true,
    phase,
    song: song.id,
    songSeconds: songNow(),
    audio: sound?.context.state ?? "closed",
    level: sound?.channel.cells.level.value ?? 0,
    error,
  }),
};
// the page has no sound before a gesture; an agent needs the context early, to be told so
if (new URLSearchParams(location.search).has("mcp"))
  void open().then((s) =>
    serveAgent(
      s.context,
      agentTools({
        context: s.context,
        async play(next) {
          select(next);
          frozen = null;
          s.start();
          phase = "playing";
          label();
        },
        stop,
        current: () => ({ title: song.name, bpm: song.bpm, phase, seconds: songNow() }),
      }),
    ),
  );
window.addEventListener("pagehide", (e) => {
  if (e.persisted) return;
  pads?.dispose();
  sound?.dispose();
});
