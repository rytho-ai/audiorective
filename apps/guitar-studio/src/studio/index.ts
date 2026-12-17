import "../../../instrument-controls.js";
import * as T from "three";
import { StudioAudio } from "./audio";
import { createGuitar } from "./guitar";
import { createGear } from "./gear";
import { room } from "./room";
import { chords, params, values, tones, riff } from "./music";
import "./style.css";

const $ = (id: string) => document.getElementById(id)!;
const views = ["Studio", "Guitar", "Pedals", "Amp", "Follow Sound"];
$("root").innerHTML = `
<canvas aria-label="Playable guitar, amplifier and pedals"></canvas>
<header><strong>Guitar Studio</strong>
<nav><select aria-label="Camera" id="camera">${views.map((name) => "<option>" + name + "</option>").join("")}</select></nav>
<div class="tools"><button id="guide" title="How to play" aria-label="How to play">How to play</button><button id="controls" aria-expanded="false" title="Playing controls">Controls</button><button id="demo">Play demo</button></div></header>
<footer hidden><div class="tools"><select aria-label="Tone" id="tone">${tones.map((s) => "<option>" + s + "</option>").join("")}</select><select id="chord" aria-label="Chord">${Object.keys(
  chords,
)
  .map((s) => "<option>" + s + "</option>")
  .join("")}</select><button id="strum">Strum</button></div>
<span id="hint"></span><div id="options"></div>
<div class="tools"><button id="clean">Clean view</button><button id="game">Rhythm</button><button id="loop">● Loop</button></div></footer>
<div hidden id="tip"></div><div hidden id="cue"><span></span><meter max="1"></meter></div>
<dialog aria-labelledby="play-title"><h2 id="play-title">How to play Guitar Studio</h2>
<p><b>Play</b> · Tap strings or press 1–6, low to high. Open Controls to choose a chord and press Space to strum. Drag along a fret to slide, up to bend. Hold V for vibrato or M to palm mute. X stops playback.</p>
<p><b>Shape</b> · Select Guitar to move the pickup or change your picking point. Drag knobs vertically, click switches and drag pedal bodies to swap order. In Amp, drag the mic sideways for tone and vertically for distance.</p>
<p><b>Explore</b> · Press Loop, play, then press again to repeat. Press Rhythm and strum on the beat. Follow Sound tracks your next note. Press ? for help. H hides or restores controls. Double-click to return to Studio.</p>
<button id="back">Play guitar</button><a href="?classic">Classic Rig &amp; live input ↗</a></dialog>`;
const canvas = document.querySelector("canvas")!;
const renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.transmissionResolutionScale = 0.5;
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.84;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
const scene = new T.Scene(),
  camera = new T.PerspectiveCamera(26, 1, 0.1, 90);
room(scene, renderer);
const guitar = createGuitar(),
  gear = createGear();
scene.add(guitar.group, gear.group);
renderer.shadowMap.needsUpdate = true;
const audio = new StudioAudio();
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
const tone = $("tone") as HTMLSelectElement;
tone.onchange = () => set("mode", tone.selectedIndex / 2);
const chord = $("chord") as HTMLSelectElement;
const dialog = document.querySelector("dialog")!;
const footer = document.querySelector("footer")!;
$("controls").onclick = () => {
  footer.hidden = !footer.hidden;
  $("controls").setAttribute("aria-expanded", String(!footer.hidden));
};
const helpKey = "audiorective.guitar-studio.guide";
dialog.addEventListener("close", () => {
  try {
    localStorage.setItem(helpKey, "seen");
  } catch {
    /* Private session. */
  }
});
let firstVisit = true;
try {
  firstVisit = !localStorage.getItem(helpKey);
} catch {
  /* Private session. */
}
if (firstVisit) dialog.showModal();
$("guide").onclick = () => dialog.showModal();
$("back").onclick = () => dialog.close();
$("clean").onclick = () => document.body.classList.toggle("clean");
const resetView = () => {
  document.body.classList.remove("clean");
  view(0);
};
canvas.ondblclick = resetView;
window.addEventListener("pagehide", (e) => {
  if (!e.persisted) {
    stop();
    void audio.dispose();
  }
});
let current = 0,
  transparent = false,
  lastString = 2;
const frets = [0, 0, 0, 0, 0, 0];
const names = ["Pickup", "Pluck", "Damping", "Angle", "Distance"];
function view(n: number) {
  current = n;
  footer.hidden = n === 0 || n === 4;
  $("controls").setAttribute("aria-expanded", String(!footer.hidden));
  follow = undefined;
  cameraMenu.selectedIndex = n;
  $("hint").textContent = [
    "Choose a tone and chord, then Strum. Press 1–6 to pick.",
    "Slide along a string to change fret. Drag up to bend.",
    "Drag a pedal to reorder   ·   Drag knobs up or down   ·   Click a switch",
    "Drag the mic sideways for tone or up and down for distance.",
    "Pick a string to follow its sound",
  ][n];
  $("options").replaceChildren();
  for (const name of n === 1 ? names.slice(0, 3) : n === 3 ? names.slice(3) : []) {
    const key = name.toLowerCase();
    const label = document.createElement("label");
    label.innerHTML = name + ' <input id="' + key + '" type="range" min="0" max="1" step=".01" value="' + values[key] + '">';
    $("options").append(label);
    $(key).oninput = (e) => set(key, Number((e.target as HTMLInputElement).value));
  }
  if (n === 3) {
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
  view(cameraMenu.selectedIndex);
  cameraMenu.blur();
};
type Pose = [number, number, number, number, number];
const poses: Pose[] = [
  [0, 2.32, 0, 17.45, 15],
  [-4.45, 3.15, 0, 13.75, 4],
  [-0.5, 0.8, 4.35, 12.2, 60],
  [5.74, 2.91, 0, 12.25, 12],
];
let follow: { start: number; stages: [string, string, Pose][]; trace: Record<string, number>[] } | undefined;
function trace(s: number) {
  if (current !== 4 || follow) return;
  tip.hidden = true;
  follow = {
    start: performance.now(),
    trace: [],
    stages: [
      ["String " + (s + 1), "string" + s, [-2, 3.65 - s * 0.151, 0, 5.6, 6]],
      ["Pickup", "pickup", [-1.21 + values.pickup * 1.68, 3.21, 0, 4.8, 10]],
      ...order.map((id, i): [string, string, Pose] => [id + (on[id] ? "" : " · bypass"), id, [-0.5 + (i - 2.5) * 1.765, 0.85, 4.35, 6.2, 60]]),
      ["Preamp", "amp", [5.74, 4.1, 0, 6.2, 7]],
      ["Valves", "amp", [5.74, 5, 0, 4, 4]],
      ["Speaker", "speaker", [5.74, 2, 0, 5.4, 6]],
      ["Microphone", "mic", [4.5 + values.micX * 2.9, 2, 1, 6.3, 13]],
    ],
  };
}
view(0);
let demo = 0,
  step = 0,
  beat = 0,
  score = 0,
  lastBeat = -1;
let loopTimer = 0,
  recording = false,
  recordStart = 0;
type Note = [number, number, number, number];
const notes: Note[] = [];
const timers = new Set<number>();
function later(fn: () => void, ms: number) {
  const t = window.setTimeout(() => {
    timers.delete(t);
    fn();
  }, ms);
  timers.add(t);
}
function play(s: number, f: number, v = 0.76, manual = true) {
  if (f < 0) return;
  lastString = s;
  frets[s] = f;
  audio.pluck(s, f, v);
  trace(s);
  if (manual && recording) {
    if (!notes.length) recordStart = performance.now();
    notes.push([performance.now() - recordStart, s, f, v]);
  }
  if (manual && beat) {
    const offset = (performance.now() - beat) / 650,
      idx = Math.round(offset);
    if (idx >= 0 && idx < 16 && lastBeat !== idx && Math.abs(offset - idx) < 0.24) {
      lastBeat = idx;
      score++;
    }
  }
}
function strum() {
  chords[chord.value].forEach((f, i) => later(() => play(i, f, 0.68 - i * 0.033), i * 21));
}
function stop() {
  clearInterval(demo);
  clearInterval(loopTimer);
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
  demo = loopTimer = beat = 0;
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
  if (loopTimer) {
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
  const repeat = () => notes.forEach(([t, s, f, v]) => later(() => play(s, f, v, false), t));
  loopTimer = window.setInterval(repeat, Math.max(350, performance.now() - recordStart));
  repeat();
};
$("game").onclick = async () => {
  await start();
  const active = beat;
  stop();
  if (active) return;
  beat = performance.now() + 1300;
  lastBeat = -1;
  score = 0;
  $("game").textContent = "End round";
  for (let i = -2; i < 16; i++)
    later(
      () => {
        chord.value = ["Em", "C", "G", "D"][Math.max(0, Math.floor(i / 4))];
        play(0, [0, 8, 3, 10][Math.max(0, Math.floor(i / 4))], 0.45, false);
      },
      (i + 2) * 650,
    );
};
$("demo").onclick = async () => {
  await start();
  const active = demo;
  stop();
  if (active) return;
  step = 0;
  $("demo").textContent = "■ Stop demo";
  const next = () => {
    // Move low frets to the same pitch one string down, in view of the studio camera.
    let [s, f] = riff[step % riff.length];
    if (s > 0 && f > 0 && f < 5) {
      f += s === 4 ? 4 : 5;
      s--;
    }
    play(s, f, step % 8 === 0 ? 0.92 : step % 2 ? 0.54 : 0.72, false);
    if (step % 16 === 12)
      later(() => {
        frets[s] = f + 1;
        audio.pitch(s, f + 1);
      }, 115);
    step++;
  };
  next();
  demo = window.setInterval(next, 295);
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
  if (e.key === "?") {
    e.preventDefault();
    if (dialog.open) dialog.close();
    else dialog.showModal();
    return;
  }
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
    if (action === "fret" && hit.point.x > -2.95) action = "strum";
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
    if (current === 4 && follow) {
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
  } else if (key === "pickup") set(key, initial + dx / 1.68);
  else if (key in values) set(key, initial - dy / 150);
  else if (key === "fret") {
    const next = Math.max(0, Math.min(22, f + dx * 2 - dy / 42));
    frets[s] = next;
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
  if (Math.hypot(x - e.clientX, y - e.clientY) < 5 && current !== 4) {
    if (key === "guitar") view(1);
    if (key.startsWith("pedal:")) view(2);
    if (key === "amp" || key === "mic") view(3);
  }
  drag = undefined;
  tip.hidden = true;
  renderer.shadowMap.needsUpdate = true;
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
let slowFrames = 0;
let width = 17,
  angle = 13,
  prev = 0;
function resize() {
  slowFrames = 0;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.fov = T.MathUtils.radToDeg(2 * Math.atan(0.41 / camera.aspect));
  camera.updateProjectionMatrix();
}
resize();
window.addEventListener("resize", resize);
function frame(ms: number) {
  const t = ms / 1000;
  if (prev && t - prev > 0.075 && ++slowFrames === 10) renderer.setPixelRatio(Math.min(devicePixelRatio, 0.85));
  const blend = prev ? 1 - Math.exp(-Math.min(t - prev, 0.1) * 5.5) : 1;
  prev = t;
  const levels = ready ? audio.levels() : silent;
  if (vibrato && ready) audio.pitch(lastString, frets[lastString] + 0.27 * Math.sin(t * 33));
  let pose = poses[current] ?? poses[0],
    caption = "",
    inside = transparent;
  meter.hidden = true;
  if (follow) {
    const elapsed = ms - follow.start;
    if (elapsed < 1400 || !follow.trace.length) follow.trace.push(levels);
    const progress = elapsed / 850,
      stage = follow.stages[Math.floor(progress)];
    if (stage) {
      const [text, id, dest] = stage;
      pose = dest;
      caption = text;
      inside = text === "Speaker" || text === "Valves";
      meter.hidden = false;
      const at = Math.floor((progress % 1) * follow.trace.length);
      meter.value = Math.sqrt(follow.trace[at]?.[id] ?? 0);
      traceIndex = at;
    } else follow = undefined;
  }
  if (beat) {
    const b = (ms - beat) / 650;
    caption = (b < 0 ? "Get ready" : b < 16 ? chord.value + " · Strum" : "Round complete") + "   " + score + " / 16";
    meter.hidden = false;
    meter.value = 1 - (b - Math.floor(b));
    if (b >= 18) {
      beat = 0;
      $("game").textContent = "Rhythm";
    }
  }
  cue.hidden = !caption;
  cue.firstElementChild!.textContent = caption;
  const [x, y, z, w, a] = pose;
  target.lerp(focus.set(x, y, z), blend);
  width = T.MathUtils.lerp(width, Math.max(w, (w * camera.aspect) / (current === 2 ? 3.3 : 1.82)), blend);
  angle = T.MathUtils.lerp(angle, a, blend);
  const rad = (angle * Math.PI) / 180;
  camera.position
    .set(0, Math.sin(rad), Math.cos(rad))
    .multiplyScalar(width / 0.82)
    .add(target);
  camera.lookAt(target);
  guitar.update(t, frets, levels, values.pickup, values.pluck, lastString);
  gear.update(t, values, order, on, follow?.trace[traceIndex] ?? levels, inside);
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
