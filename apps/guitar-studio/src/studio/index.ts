import { installGuide } from "../../../play-guide";
import * as T from "three";
import { StudioAudio } from "./audio";
import { createGuitar } from "./guitar";
import { AMP_SHIFT, createGear } from "./gear";
import { room } from "./room";
import { EIGHTH_SECONDS, ROUND_BEAT_SECONDS, ROUND_BEATS, ROUND_LEAD, type LoopNote, type PlayedNote } from "./player";
import { Human } from "@audiorective/glass-kit/human";
import { LOOKS } from "@audiorective/glass-kit/glass";
import { GlassPass, studioLights } from "@audiorective/glass-kit/pass";
import man from "@audiorective/glass-kit/assets/man.bin?url";
import { createGuitarist, SEAT } from "./guitarist";
import { pictureButton, RESOLUTION } from "@audiorective/glass-kit/picture";
import { createStagehand, PIECES } from "./stagehand";
import { t as say } from "../i18n";
import { BOARD_END, pickupX, UNIT } from "./neck";
import { chords, params, values, tones, pickups } from "./music";
import "./style.css";

const $ = (id: string) => document.getElementById(id)!;
const views = ["Player", "Studio", "Guitar", "Pedals", "Amp", "Follow Sound"];
const human = await Human.load({ url: man, look: LOOKS.ice });
$("root").innerHTML = `
<canvas aria-label="Playable guitar, amplifier and pedals"></canvas>
<header><strong>Guitar Studio</strong>
<nav><select aria-label="Camera" id="camera">${views.map((name) => "<option>" + name + "</option>").join("")}</select></nav>
<div class="tools"><button type="button" id="hd" aria-pressed="true" title="High picture quality" aria-label="High picture quality">HD</button><button id="how" aria-haspopup="dialog" aria-controls="instructions" title="How to play" aria-label="How to play">How to play</button><button id="controls" aria-expanded="false" title="Playing controls">Controls</button><button id="demo">Play demo</button></div></header>
<footer hidden><div class="tools"><select aria-label="Guitar voice" id="voicing"><option>Hollow</option><option selected>Clean DI</option><option>Edge</option></select><select aria-label="Tone" id="tone">${tones.map((s) => "<option>" + s + "</option>").join("")}</select><select id="chord" aria-label="Chord">${Object.keys(
  chords,
)
  .map((s) => "<option>" + s + "</option>")
  .join("")}</select><button id="strum">Strum</button></div>
<span id="hint"></span><div id="options"></div>
<div class="tools"><button id="clean">Clean view</button><button id="game">Rhythm</button><button id="loop">● Loop</button></div></footer>
<div hidden id="tip"></div><div hidden id="cue"><span></span><meter max="1"></meter></div>
<dialog id="instructions" aria-labelledby="play-title"><h2 id="play-title">How to play Guitar Studio</h2>
<svg class="gesture" viewBox="0 0 320 68" aria-hidden="true"><g opacity=".36"><path d="M55 14H265"/></g><g opacity=".36"><path d="M55 22H265"/></g><g opacity=".36"><path d="M55 30H265"/></g><g opacity=".36"><path d="M55 38H265"/></g><g opacity=".36"><path d="M55 46H265"/></g><g opacity=".36"><path d="M55 54H265"/></g><g opacity=".36"><path d="M78 10V58 M114 10V58 M150 10V58 M186 10V58 M222 10V58"/></g><path d="M55 38Q111 38 132 44Q151 38 265 38 M148 28H215L207 21 M215 28L207 35"/><g opacity=".36"><circle cx="132" cy="44" r="11"/></g><circle cx="132" cy="44" r="7"/><g class="touch"><circle cx="132" cy="44" r="3"/></g></svg>
<p><b>Pick</b> · Tap a string or press 1–6. Slide along the neck to change the note.</p>
<p><b>Strum</b> · Open Controls, choose a chord, then press Strum or Space.</p>
<p><b>Shape</b> · Tap a pedal to switch it on. Drag a knob up or down to change the sound.</p>
<form method="dialog"><span>Press ? for help</span><button autofocus>Got it</button></form>
<a href="?classic">Classic Rig &amp; live input ↗</a></dialog>`;
const canvas = document.querySelector("canvas")!;
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.transmissionResolutionScale = 0.5;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.84;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(26, 1, 0.02, 12);
// the instrument and its room are built in their own units; the person and the glass are in metres
const studio = new T.Group();
studio.scale.setScalar(UNIT);
scene.add(studio);
room(scene, studio, renderer, { from: -5.3, to: 3.6, floor: SEAT.floor / UNIT, z: SEAT.z / UNIT });
const guitar = createGuitar(),
  gear = createGear();
studio.add(guitar.group, gear.group);
const guitarist = createGuitarist(human, guitar.group, guitar.outline, guitar.ivory);
scene.add(guitarist.pick);
const pass = new GlassPass(renderer, scene, camera, studioLights(["#fff0d8", "#8fc4ff", "#ffb066", "#a9c8ff"])).add(human);
const hands = createStagehand(guitarist);
const audio = new StudioAudio(renderer);
const order = Object.keys(params);
const on: Record<string, boolean> = { overdrive: false, distortion: false, chorus: true, phaser: false, delay: true, reverb: true };
let pending: Promise<void> | undefined,
  ready = false;
function start() {
  return (pending ??= audio
    .start()
    .then(() => {
      for (const [k, v] of Object.entries(values)) audio.set(k, v);
      for (const id of order) audio.toggle(id, on[id]);
      audio.reorder(order);
      audio.player.onNote = heardNote;
      ready = true;
    })
    .catch((err) => {
      pending = undefined;
      $("hint").textContent = "Audio unavailable · click to retry";
      throw err;
    }));
}
function set(key: string, n: number) {
  values[key] = T.MathUtils.clamp(n, 0, 1);
  if (ready) audio.set(key, values[key]);
  const el = $(key);
  if (el instanceof HTMLInputElement) el.value = String(values[key]);
}
function toggle(id: string) {
  on[id] = !on[id];
  if (ready) audio.toggle(id, on[id]);
}
const voicing = $("voicing") as HTMLSelectElement;
voicing.onchange = () => {
  set("voicing", voicing.selectedIndex / 2);
  set("pickup", pickups[voicing.selectedIndex]);
};
const tone = $("tone") as HTMLSelectElement;
tone.onchange = () => set("mode", tone.selectedIndex / 2);
const chord = $("chord") as HTMLSelectElement;
const dialog = document.querySelector("dialog")!;
const footer = document.querySelector("footer")!;
$("controls").onclick = () => {
  footer.hidden = !footer.hidden;
  $("controls").setAttribute("aria-expanded", String(!footer.hidden));
};
installGuide("guitar-studio", "#demo", "Play demo");
$("clean").onclick = () => document.body.classList.toggle("clean");
const resetView = () => {
  document.body.classList.remove("clean");
  view("Player");
};
canvas.ondblclick = resetView;
window.addEventListener("pagehide", (e) => {
  if (!e.persisted) {
    stop();
    void audio.dispose();
  }
});
let current = "Player",
  transparent = false,
  lastString = 2;
const frets = [0, 0, 0, 0, 0, 0];
const names = ["Pickup", "Pluck", "Damping", "Angle", "Distance"];
function view(name: string) {
  const n = views.indexOf(name);
  current = name;
  footer.hidden = name === "Player" || name === "Studio" || name === "Follow Sound";
  $("controls").setAttribute("aria-expanded", String(!footer.hidden));
  follow = undefined;
  cameraMenu.selectedIndex = n;
  $("hint").textContent = [
    "Choose a tone and chord, then Strum. Press 1–6 to pick.",
    "Choose a tone and chord, then Strum. Press 1–6 to pick.",
    "Slide along a string to change fret. Drag up to bend.",
    "Drag a pedal to reorder   ·   Drag knobs up or down   ·   Click a switch",
    "Drag the mic sideways for tone or up and down for distance.",
    "Pick a string to follow its sound",
  ][n];
  $("options").replaceChildren();
  for (const label_ of name === "Guitar" ? names.slice(0, 3) : name === "Amp" ? names.slice(3) : []) {
    const key = label_.toLowerCase();
    const label = document.createElement("label");
    label.innerHTML = label_ + ' <input id="' + key + '" type="range" min="0" max="1" step=".01" value="' + values[key] + '">';
    $("options").append(label);
    $(key).oninput = (e) => set(key, Number((e.target as HTMLInputElement).value));
  }
  if (name === "Amp") {
    const b = document.createElement("button");
    b.textContent = "Inside";
    b.classList.toggle("active", transparent);
    b.onclick = () => {
      transparent = !transparent;
      b.classList.toggle("active", transparent);
    };
    $("options").append(b);
  }
}
const cameraMenu = $("camera") as HTMLSelectElement;
cameraMenu.onchange = () => {
  view(views[cameraMenu.selectedIndex]);
  cameraMenu.blur();
};
/** Where a camera looks (in the studio's units), how much of the width it holds there, and from how high. */
type Pose = [number, number, number, number, number];
/** A point of the guitar, as it is held, in the studio's units. */
function onGuitar(x: number, y: number, z = 0.5): [number, number, number] {
  return guitar.group
    .localToWorld(new T.Vector3(x, y, z))
    .divideScalar(UNIT)
    .toArray() as [number, number, number];
}
function pose(name: string): Pose {
  if (name === "Guitar") return [...onGuitar(-5.1, 3.5), 13.6, 8];
  if (name === "Pedals") return [-0.5, 0.8, 4.35, 12.2, 60];
  if (name === "Amp") return [5.74 + AMP_SHIFT, 2.91, 0, 12.25, 12];
  if (name === "Studio") return [-0.4, 5.3, 0, Math.max(24, 17.5 * camera.aspect), 17];
  // Player: him from the desk up, the guitar and the pedals
  const narrow = camera.aspect < 0.9;
  return [narrow ? -2.9 : -1.5, narrow ? 5 : 6, 0, Math.max(narrow ? 20 : 20.5, 15.8 * camera.aspect), 12];
}
let follow: { start: number; stages: [string, string, Pose][]; trace: Record<string, number>[] } | undefined;
function trace(s: number) {
  if (current !== "Follow Sound" || follow) return;
  tip.hidden = true;
  const amp = 5.74 + AMP_SHIFT;
  follow = {
    start: performance.now(),
    trace: [],
    stages: [
      ["String " + (s + 1), "string" + s, [...onGuitar(-2, 3.795 - s * 0.151), 5.6, 6]],
      ["Pickup", "pickup", [...onGuitar(pickupX(values.pickup), 3.35), 4.8, 10]],
      ...order.map((id, i): [string, string, Pose] => [id + (on[id] ? "" : " · bypass"), id, [-0.5 + (i - 2.5) * 1.765, 0.85, 4.35, 6.2, 60]]),
      ["Preamp", "amp", [amp, 4.1, 0, 6.2, 7]],
      ["Valves", "amp", [amp, 5, 0, 4, 4]],
      ["Speaker", "speaker", [amp, 2, 0, 5.4, 6]],
      ["Microphone", "mic", [4.5 + AMP_SHIFT + values.micX * 2.9, 2, 1, 6.3, 13]],
    ],
  };
}
view("Player");
let score = 0,
  lastBeat = -1;
let recording = false,
  recordStart = 0;
const notes: LoopNote[] = [];
const waiting = new Set<() => void>();
/** Move the hands and the camera when the listener hears the note, not when it is queued. */
function whenHeard(when: number, show: () => void) {
  const cancel = audio.atHeard(when, () => {
    waiting.delete(cancel);
    show();
  });
  waiting.add(cancel);
}
function fretted(s: number, f: number, shaped = false) {
  lastString = s;
  frets[s] = f;
  // in the demo, a loop and the round the hands know the part already
  const mode = ready ? audio.player.mode.value : "idle";
  if (!shaped && mode === "idle") hands.played(s, f);
  trace(s);
}
function heardNote({ string, fret, when, bend, chord: name }: PlayedNote) {
  whenHeard(when, () => {
    if (name) chord.value = name;
    fretted(string, fret);
  });
  if (bend) whenHeard(bend.when, () => (frets[string] = bend.fret));
}
/** A note from the person playing, `delay` seconds from now. */
function play(s: number, f: number, v = 0.76, delay = 0, shaped = false) {
  if (f < 0) return;
  const when = audio.now + delay;
  audio.pluck(s, f, v, delay ? when : undefined);
  // a hand's own note in the round is shown, the round's are part of what he already plays
  if (!shaped && audio.player.mode.value === "round") hands.played(s, f);
  if (delay) whenHeard(when, () => fretted(s, f, shaped));
  else fretted(s, f, shaped);
  if (recording) {
    if (!notes.length) recordStart = when;
    notes.push({ time: when - recordStart, string: s, fret: f, velocity: v });
  }
  if (audio.player.mode.value === "round") {
    const offset = audio.player.beatAt(audio.heard + delay),
      idx = Math.round(offset);
    if (idx >= 0 && idx < ROUND_BEATS && lastBeat !== idx && Math.abs(offset - idx) < 0.24) {
      lastBeat = idx;
      score++;
    }
  }
}
function strum() {
  hands.strummed(chords[chord.value], 0.021);
  chords[chord.value].forEach((f, i) => play(i, f, 0.68 - i * 0.033, i * 0.021, true));
}
function stop() {
  audio.player?.stop();
  waiting.forEach((cancel) => cancel());
  waiting.clear();
  recording = false;
  follow = undefined;
  audio.mute();
  $("demo").textContent = "Play demo";
  $("loop").textContent = "● Loop";
  $("game").textContent = "Rhythm";
}
$("strum").onclick = () => void start().then(strum);
$("loop").onclick = async () => {
  await start();
  if (audio.player.mode.value === "loop") {
    stop();
    return;
  }
  if (!recording) {
    stop();
    notes.length = 0;
    recording = true;
    $("loop").textContent = "↻ Repeat";
    return;
  }
  if (!notes.length) {
    stop();
    return;
  }
  recording = false;
  $("loop").textContent = "■ Stop loop";
  hands.looped(notes, audio.now - recordStart);
  audio.player.loop(notes, audio.now - recordStart);
};
$("game").onclick = async () => {
  await start();
  const active = audio.player.mode.value === "round";
  stop();
  if (active) return;
  lastBeat = -1;
  score = 0;
  $("game").textContent = "End round";
  audio.player.round();
};
$("demo").onclick = async () => {
  await start();
  const active = audio.player.mode.value === "demo";
  stop();
  if (active) return;
  $("demo").textContent = "■ Stop demo";
  audio.player.demo();
};
let vibrato = false;
function release() {
  vibrato = false;
  set("mute", 0);
  if (ready) frets.forEach((f, i) => audio.pitch(i, f));
}
window.addEventListener("blur", release);
window.addEventListener("keyup", (e) => {
  if (e.code === "KeyV") {
    vibrato = false;
    if (ready) audio.pitch(lastString, frets[lastString]);
  }
  if (e.code === "KeyM") set("mute", 0);
});
window.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || e.target instanceof HTMLSelectElement) return;

  if (dialog.open) return;
  if (e.code === "KeyH") {
    $("clean").click();
    return;
  }
  if (e.code === "Escape") {
    resetView();
    return;
  }
  if (e.code === "KeyX") {
    stop();
    return;
  }
  if (e.code === "KeyV") vibrato = true;
  if (e.code === "KeyM") set("mute", 1);
  if (e.code === "Space") {
    e.preventDefault();
    void start().then(strum);
  }
  if (/^[1-6]$/.test(e.key)) {
    const s = Number(e.key) - 1;
    void start().then(() => play(s, 0));
  }
});
const ray = new T.Raycaster();
ray.params.Line.threshold = 0.024;
function pick(e: PointerEvent) {
  ray.setFromCamera(new T.Vector2((e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2), camera);
  for (const hit of ray.intersectObjects([gear.group, guitar.group])) {
    let action = "",
      visible = true;
    hit.object.traverseAncestors((obj) => {
      if (!obj.visible) visible = false;
      if (!action) action = obj.userData.action;
    });
    if (!visible || !hit.object.visible) continue;
    action = hit.object.userData.action || action;
    if (action === "fret" && guitar.group.worldToLocal(hit.point.clone()).x > BOARD_END - 0.02) action = "strum";
    if (action) return { action, ...guitar.hit(hit.point) };
  }
}
const tip = $("tip");
function show(e: PointerEvent, text: string) {
  tip.hidden = !text || document.body.classList.contains("clean");
  tip.style.left = Math.min(innerWidth - 195, e.clientX + 15) + "px";
  tip.style.top = Math.min(innerHeight - 50, e.clientY + 16) + "px";
  tip.textContent = text;
}
let drag: { key: string; x: number; y: number; initial: number; distance: number; s: number; f: number; slot: number } | undefined;
const keyOf = (a: string) => a.replace(/^knob:/, "");
function label(a: string) {
  const k = keyOf(a),
    id = k.split(":")[1];
  if (a.startsWith("channel:")) return tones[Number(id)];
  if (a.startsWith("switch:")) return id + " · " + (on[id] ? "On" : "Off");
  if (k in values) return k.replace(":", " · ") + "  " + Math.round(values[k] * 100) + "%";
  return (
    (
      { mic: "Mic · drag to position", strum: "Pick a string", fret: "Slide ↔  Bend ↕", guitar: "Guitar", amp: "Amplifier" } as Record<
        string,
        string
      >
    )[k] ?? id + " · drag to move"
  );
}
canvas.onpointerdown = (e) => {
  if (drag) return;
  const hit = pick(e);
  if (!hit) return;
  canvas.setPointerCapture(e.pointerId);
  const { action: a, string: s, fret } = hit,
    key = keyOf(a);
  const f = a === "fret" ? fret : 0;
  drag = {
    key,
    x: e.clientX,
    y: e.clientY,
    initial: values[key === "mic" ? "micX" : key],
    distance: values.distance,
    s,
    f,
    slot: order.indexOf(key.split(":")[1]),
  };
  void start().then(() => {
    if (a === "strum" || a === "fret") play(s, f);
  });
  if (a.startsWith("channel:")) {
    tone.selectedIndex = Number(a.slice(-1));
    set("mode", tone.selectedIndex / 2);
  }
  if (a.startsWith("switch:")) toggle(a.split(":")[1]);
  show(e, label(a));
};
canvas.onpointermove = (e) => {
  if (!drag) {
    if (current === "Follow Sound" && follow) {
      tip.hidden = true;
      return;
    }
    const h = pick(e);
    canvas.style.cursor = h ? "pointer" : "default";
    show(e, h ? label(h.action) : "");
    return;
  }
  const { key, x, y, initial, distance, s, f, slot } = drag;
  const dx = ((e.clientX - x) * width) / innerWidth,
    dy = e.clientY - y;
  if (key === "mic") {
    set("micX", initial + dx / 2.9);
    set("distance", distance + dy / 175);
  } else if (key === "pickup") set(key, initial + dx / (pickupX(1) - pickupX(0)));
  else if (key in values) set(key, initial - dy / 150);
  else if (key === "fret") {
    const next = Math.max(0, Math.min(22, f + dx * 2 - dy / 42));
    frets[s] = next;
    hands.slid(s, next);
    if (ready) audio.pitch(s, next);
  } else if (key === "strum") {
    const hit = pick(e);
    if (hit?.action === "strum" && hit.string !== s && ready) {
      drag.s = hit.string;
      play(hit.string, 0);
    }
  } else if (key.startsWith("pedal:")) {
    const target = Math.min(5, Math.max(0, slot + Math.round(dx / 1.765)));
    const from = order.indexOf(key.split(":")[1]);
    if (target !== from) {
      order.splice(target, 0, ...order.splice(from, 1));
      if (ready) audio.reorder(order);
    }
  }
  show(e, label(key));
};
canvas.onpointerup = (e) => {
  if (!drag) return;
  const { x, y, key } = drag;
  if (Math.hypot(x - e.clientX, y - e.clientY) < 5 && current !== "Follow Sound") {
    if (key === "guitar") view("Guitar");
    if (key.startsWith("pedal:")) view("Pedals");
    if (key === "amp" || key === "mic") view("Amp");
  }
  drag = undefined;
  tip.hidden = true;
};
canvas.onpointercancel = () => {
  drag = undefined;
  tip.hidden = true;
};
canvas.onpointerleave = () => (tip.hidden = true);
const cue = $("cue"),
  meter = cue.querySelector("meter")!;
const target = new T.Vector3();
const focus = new T.Vector3();

const silent: Record<string, number> = {};
let traceIndex = -1;
let width = 0,
  angle = 13,
  prev = 0,
  wide = false;
/** Set by `window.people`: the instant of a piece that is held, and the camera it is seen from. */
let held: { seconds: number; piece: number; camera?: Camera } | undefined;
/** The share of the full resolution, as the HD button says; a held picture is always full. */
let sharpness = 1;
let fov = 26;
function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65, 2300 / innerWidth) * (held ? 1 : sharpness));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = fov = T.MathUtils.radToDeg(2 * Math.atan(0.41 / camera.aspect));
  camera.updateProjectionMatrix();
  if (wide !== camera.aspect >= 0.9) {
    wide = camera.aspect >= 0.9;
    width = 0;
  }
}
resize();
window.addEventListener("resize", resize);
pictureButton($("hd") as HTMLButtonElement, (picture) => {
  sharpness = RESOLUTION[picture];
  pass.picture(picture);
  resize();
});
/** Seconds into what the clock plays at an AudioContext time, and which of the pieces that is (none for a recorded loop). */
function songAt(time: number): { seconds: number; piece?: number } | undefined {
  if (!ready) return;
  const mode = audio.player.mode.value;
  if (mode === "idle") return;
  const beat = audio.player.beatAt(time);
  if (mode === "demo") return { seconds: beat * 2 * EIGHTH_SECONDS, piece: 0 };
  if (mode === "round") return { seconds: (beat + ROUND_LEAD) * ROUND_BEAT_SECONDS, piece: 1 };
  return { seconds: beat * hands.loopSeconds };
}
type Camera = { from: number[]; to: number[]; fov: number };
/** Draws one picture, `dt` seconds after the last; 0 jumps the camera and the player to where they belong. */
function draw(ms: number, dt: number, seen?: Camera) {
  const t = ms / 1000;
  const blend = dt ? 1 - Math.exp(-Math.min(0.1, dt) * 5.5) : 1;
  const levels = ready ? audio.levels() : silent;
  if (vibrato && ready) audio.pitch(lastString, frets[lastString] + 0.27 * Math.sin(t * 33));
  let at = pose(current),
    caption = "",
    inside = transparent;
  meter.hidden = true;
  if (follow) {
    // the picture's own time can be a moment before the note that started this
    const elapsed = Math.max(0, ms - follow.start);
    if (elapsed < 1400 || !follow.trace.length) follow.trace.push(levels);
    const progress = elapsed / 850,
      stage = follow.stages[Math.floor(progress)];
    if (stage) {
      const [text, id, dest] = stage;
      at = dest;
      caption = text;
      inside = text === "Speaker" || text === "Valves";
      meter.hidden = false;
      const i = Math.floor((progress % 1) * follow.trace.length);
      meter.value = Math.sqrt(follow.trace[i]?.[id] ?? 0);
      traceIndex = i;
    } else follow = undefined;
  }
  if (ready && audio.player.mode.value === "round") {
    const b = audio.player.beatAt(audio.heard);
    caption = (b < 0 ? "Get ready" : b < ROUND_BEATS ? chord.value + " · Strum" : "Round complete") + "   " + score + " / 16";
    meter.hidden = false;
    meter.value = 1 - (b - Math.floor(b));
    if (b >= ROUND_BEATS + 2) {
      audio.player.stop();
      $("game").textContent = "Rhythm";
    }
  }
  cue.hidden = !caption;
  cue.firstElementChild!.textContent = caption;
  const [x, y, z, w, a] = at;
  const snap = !width || !dt;
  target.lerp(focus.set(x, y, z).multiplyScalar(UNIT), snap ? 1 : blend);
  const fit = current === "Player" || current === "Studio" ? w : Math.max(w, (w * camera.aspect) / (current === "Pedals" ? 3.3 : 1.82));
  width = T.MathUtils.lerp(width, fit, snap ? 1 : blend);
  angle = T.MathUtils.lerp(angle, a, snap ? 1 : blend);
  const rad = (angle * Math.PI) / 180;
  camera.position
    .set(0, Math.sin(rad), Math.cos(rad))
    .multiplyScalar((width / 0.82) * UNIT)
    .add(target);
  camera.lookAt(target);
  camera.fov = fov;
  if (seen) {
    camera.position.fromArray(seen.from);
    camera.lookAt(focus.fromArray(seen.to));
    camera.fov = seen.fov;
  }
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  let contacts: Record<string, number>;
  if (held !== undefined) {
    contacts = hands.song(held.piece, held.seconds, values.pluck, held.seconds, 0);
  } else {
    const song = songAt(audio.heard);
    contacts = !song
      ? hands.live(t, values.pluck, dt, vibrato)
      : song.piece === undefined
        ? hands.looping(song.seconds, values.pluck, t, dt)
        : song.piece === 1 && hands.byHand
          ? hands.live(t, values.pluck, dt, vibrato)
          : hands.song(song.piece, song.seconds, values.pluck, t, dt);
  }
  // the strings lie where his fingers have just been put
  guitar.update(held?.seconds ?? t, guitarist.pressing(), held ? hands.strings(held.piece, held.seconds) : levels, values.pickup);
  gear.update(held?.seconds ?? t, values, order, on, follow?.trace[traceIndex] ?? levels, inside, held !== undefined);
  pass.render();
  return contacts;
}
function frame(ms: number) {
  // the player needs the real time, also on a machine that draws a few pictures a second: his hands belong to the music
  const dt = prev ? Math.min(1, (ms - prev) / 1000) : 0;
  prev = ms;
  if (held === undefined) draw(ms, dt);
  people.ready = true;
  requestAnimationFrame(frame);
}
const people = {
  ready: false,
  views,
  get pieces() {
    return PIECES.map(({ title, seconds }) => ({ title: say(title), seconds }));
  },
  show(name: string) {
    view(name);
    width = 0;
    draw(performance.now(), 0, held?.camera);
  },
  /** Draws that instant of a piece and holds it; `camera` in metres of the room, else the shown view. */
  at(seconds: number, camera?: Camera, piece = 0) {
    const fresh = !held;
    held = { seconds, piece, camera };
    if (fresh && sharpness < 1) resize();
    return { contacts: draw(performance.now(), 0, camera) };
  },
  release() {
    held = undefined;
    prev = 0;
    width = 0;
  },
  /** The second of the piece that belongs to AudioContext time `context`, while one of them plays. */
  song(): { seconds: number; context: number } | null {
    const context = ready ? audio.now : 0;
    const song = songAt(context);
    return song?.piece === undefined ? null : { seconds: song.seconds, context };
  },
};
window.addEventListener("resize", () => held !== undefined && draw(performance.now(), 0, held.camera));
(window as unknown as { people: typeof people }).people = people;
requestAnimationFrame(frame);
