import "./i18n";
import "./guide";
import { attach } from "@audiorective/threejs";
import { Human } from "../../glass-kit/src/human";
import { LOOKS } from "../../glass-kit/src/glass";
import woman from "../../glass-kit/assets/woman.bin?url";
import { createBassist } from "./bassist";
import { toggleMenu, menusSupported } from "../../instrument-menu";
import { serveAgent } from "../../glass-kit/src/agent";
import { agentTools } from "./agent";
import { createAudio, mix } from "./audio";
import { createPlayer } from "./player";
import { createStage, VIEWS, type View } from "./stage";
import { installInput, openMidi, type Hands } from "./input";
import { PIECES, plan, type Piece, type Plan } from "./score";
import { OPEN } from "./bass-model.js";
import { t } from "./i18n";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>("stage");
const play = $<HTMLButtonElement>("play");

const audio = await createAudio();
const stage = createStage(canvas);
attach(audio.engine, stage.renderer);
const { bass } = stage;
const human = await Human.load({ url: woman, look: LOOKS.honey });
const bassist = createBassist(human, bass);
stage.add(human, bassist.group);
const player = createPlayer(bass, bassist);
new ResizeObserver(stage.resize).observe(canvas);
stage.resize();

let piece: Piece = PIECES[0]!;
let song: Plan = plan(piece);
let view: View = "Wide";
/** `held` shows one instant chosen through window.glass. */
let mode: "hand" | "song" | "paused" | "held" = "hand";
let heldAt = 0;
/** Seconds spent paused: she goes on breathing and blinking. */
let waited = 0;

function load(next: Plan) {
  song = next;
  player.setSong(song);
  audio.setPlan(song);
}
const songSeconds = () => {
  const { clock, engine } = audio;
  const beat = clock.state.value === "playing" ? clock.timeline.timeToBeat(engine.core.time.heard) : clock.beat;
  return (beat * 60) / song.bpm;
};

// ---------- transport ----------
function label() {
  play.textContent = mode === "song" ? "Ⅱ Pause" : mode === "paused" ? "▶ Resume" : "▶ Play";
}
function stop() {
  audio.clock.stop();
  mode = "hand";
  for (let i = 0; i < 4; i++) bass.setString(i, 0, 0, 0);
  label();
}
play.onclick = () => {
  void audio.context.resume();
  if (mode === "song") {
    audio.clock.pause();
    mode = "paused";
  } else if (mode === "paused") {
    audio.clock.resume();
    mode = "song";
  } else {
    releaseAll();
    audio.clock.start(audio.context.currentTime + 0.05);
    mode = "song";
  }
  label();
};
$("restart").onclick = stop;

/** A styled drop-down; without the Popover API each press takes the next choice. */
function menu<T>(button: HTMLElement, name: string, items: readonly T[], text: (item: T) => string, current: () => T, choose: (item: T) => void) {
  const show = () => (button.textContent = text(current()));
  const pick = (item: T) => {
    choose(item);
    show();
  };
  button.onclick = () => {
    if (!menusSupported) return pick(items[(items.indexOf(current()) + 1) % items.length]!);
    toggleMenu(
      button,
      t(name),
      items.map((item) => ({ label: t(text(item)), selected: item === current(), choose: () => pick(item) })),
    );
  };
  show();
  return show;
}
menu(
  $("camera"),
  "Camera",
  VIEWS,
  (v) => v,
  () => view,
  (v) => (view = v),
);
const tempo = $<HTMLInputElement>("bpm");
const speed = () => ($("speed").textContent = `${tempo.value} BPM`);
const showPiece = menu(
  $("song"),
  "Piece",
  PIECES,
  (p) => p.title,
  () => piece,
  (next) => {
    const playing = mode === "song";
    take(next);
    if (playing) play.click();
  },
);
tempo.oninput = () => {
  speed();
  load(plan(piece, Number(tempo.value)));
};

function take(next: Piece) {
  const line = plan(next);
  stop();
  piece = next;
  tempo.value = String(next.bpm);
  speed();
  showPiece();
  load(line);
}

// ---------- tone ----------
const bind = (id: string, set: (value: number) => void) => {
  const input = $<HTMLInputElement>(id);
  input.oninput = () => set(Number(input.value) / 100);
  input.oninput(new Event("input"));
};
bind("volume", (x) => (audio.channel.params.gain.value = 1.25 * x));
bind("tone", (x) => (audio.strings.params.tone.value = x));
bind("blend", (x) => (audio.strings.params.blend.value = x));

// ---------- by hand ----------
let handPosition = 2;
const down: (number | undefined)[] = [];
const NAMES = ["E", "A", "D", "G"];
/** Until when a paused piece gives way to what someone plays. */
let byHand = 0;
const hands: Hands = {
  press(string, fret, velocity, plucked, glide = 0) {
    void audio.context.resume();
    if (mode === "held") mode = "hand";
    byHand = Infinity;
    if (fret)
      handPosition = Math.max(1, Math.min(17, fret < handPosition || fret > handPosition + 3 ? fret - (fret > handPosition ? 3 : 0) : handPosition));
    // plucking a string still held starts a new note: let go first, so its gate falls and rises again. Anything else is
    // legato under the held finger.
    const restrike = plucked && down[string] !== undefined;
    if (restrike) audio.noteOff(string, down[string]!);
    const midi = OPEN[string]! + fret;
    down[string] = midi;
    audio.noteOn(string, midi, velocity, glide, restrike ? 0.008 : 0);
    if (plucked) bass.pluck(string, velocity, fret);
    else bass.fret(string, fret);
    player.live(string, fret, handPosition, plucked);
    readout(string, fret, player.state.plucking.finger);
  },
  lift(string, fret) {
    const midi = OPEN[string]! + fret;
    audio.noteOff(string, midi);
    if (down[string] === midi) {
      down[string] = undefined;
      bass.release(string);
      if (down.every((m) => m === undefined)) byHand = performance.now() + 900;
    }
  },
  position: () => handPosition,
};
function releaseAll() {
  for (let i = 0; i < 4; i++) if (down[i] !== undefined) hands.lift(i, down[i]! - OPEN[i]!);
}
installInput(canvas, stage.camera, bass, hands);

const midiButton = $<HTMLButtonElement>("midi");
midiButton.onclick = async () => {
  void audio.context.resume();
  midiButton.disabled = true;
  try {
    await openMidi(hands, (n) => {
      midiButton.textContent = n ? `MIDI on · ${n}` : "No MIDI device";
      midiButton.setAttribute("aria-pressed", String(n > 0));
    });
  } catch (error) {
    console.warn(error);
    midiButton.disabled = false;
    $("hint").textContent = "MIDI is not available in this browser.";
  }
};

$("film").onclick = () => document.querySelector("main")!.classList.add("clean");
$("exit").onclick = () => document.querySelector("main")!.classList.remove("clean");

// ---------- picture ----------
let shown = "";
function readout(string: number, fret: number, finger: number) {
  const text = `${NAMES[string]} · ${fret ? `fret ${Math.round(fret)}` : "open"} · ${finger ? "middle" : "index"}`;
  if (text !== shown) $("readout").textContent = shown = text;
}
let last = performance.now();
function frame(now: number) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  const playing = mode === "hand" || (mode === "paused" && now < byHand);
  if (mode === "song") byHand = 0;
  if (!playing && (mode === "song" || mode === "paused")) {
    const s = songSeconds();
    waited = mode === "paused" ? waited + dt : 0;
    if (mode === "song" && s > song.duration) stop();
    else {
      const state = player.perform(s, s + waited);
      handPosition = Math.round(state.fretting.handFret);
      readout(state.plucking.string, state.fretting.fret, state.plucking.finger);
    }
  }
  if (mode !== "held") bass.update(dt);
  if (playing) player.idle(dt, now / 1000);
  stage.draw(view, mode === "held" ? player.perform(heldAt).fretting.handFret : playing ? handPosition : player.state.fretting.handFret, dt);
}

load(song);
speed();
player.perform(0);
player.idle(1, 0);
play.disabled = false;
$("hint").textContent = "Click a string to pluck it. Press on the neck and drag to slide.";
requestAnimationFrame(frame);

serveAgent(
  audio.context,
  agentTools({
    context: audio.context,
    async play(next) {
      take(next);
      play.click();
    },
    stop,
    current: () => ({ title: piece.title, bpm: song.bpm, mode, seconds: mode === "song" ? songSeconds() : 0 }),
  }),
);

const xyz = (v: { x: number; y: number; z: number }) => [v.x, v.y, v.z] as const;
/** Draws the instant `s` of the current piece and returns where the fingers are meant to be, in the bass group's space, and what was reached. */
function at(s: number, camera?: { from: [number, number, number]; to: [number, number, number]; fov?: number }) {
  if (mode === "song" || mode === "paused") stop();
  mode = "held";
  heldAt = s;
  const state = player.perform(s);
  stage.cut();
  if (camera) stage.shoot(camera.from, camera.to, camera.fov ?? 26);
  else stage.draw(view, state.fretting.handFret, 0);
  const { fretting, plucking } = state;
  const { fret, pluck, reach } = bassist.report;
  return {
    fretting: { ...fretting, point: xyz(fretting.point) },
    plucking: { ...plucking, point: xyz(plucking.point), pads: plucking.pads.map(xyz) },
    /** Metres left between the glass pads and their points, and how far an arm or leg falls short. */
    short: { fret, pluck, reach },
    strings: bass.strings.map((x) => ({ fret: x.fret, amplitude: x.amplitude })),
  };
}
Object.assign(window, {
  glass: {
    get duration() {
      return song.duration;
    },
    at,
    learn(id: string) {
      take(PIECES.find((p) => p.id === id)!);
    },
    /** The line through the whole sound chain, both channels, for a film. */
    async mix(seconds = song.duration + 1) {
      const b = await mix(song, seconds);
      return [b.getChannelData(0), b.getChannelData(1)];
    },
    /** Client coordinates of a string where it is plucked (fret 0) or pressed. */
    screenOf(string: number, fret: number) {
      const p = bass.group.localToWorld(fret ? bass.fretPoint(string, fret) : bass.pluckPoint(string)).project(stage.camera);
      const r = canvas.getBoundingClientRect();
      return [r.left + ((p.x + 1) / 2) * r.width, r.top + ((1 - p.y) / 2) * r.height] as const;
    },
    status: () => ({
      piece: piece.id,
      bpm: song.bpm,
      mode,
      view,
      seconds: mode === "held" ? heldAt : mode === "hand" ? 0 : songSeconds(),
      audio: audio.context.state,
      beat: audio.clock.beat,
      held: down.map((m) => m ?? null),
    }),
  },
});
