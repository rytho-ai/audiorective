import { t as translateLabel } from "./i18n";
import { attach as attachThree } from "@audiorective/threejs";
import { loadAudioBuffer, playSound, timeMapOf } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { attachRenderer, openAudio, channel } from "./audio.js";
import { Human } from "@audiorective/glass-kit/human";
import { LOOKS } from "@audiorective/glass-kit/glass";
import { GlassPass, studioLights } from "@audiorective/glass-kit/pass";
import { pictureButton, RESOLUTION } from "@audiorective/glass-kit/picture";
import woman from "@audiorective/glass-kit/assets/woman.bin?url";
import { buildHorn } from "./horn.js";
import { createBackdrop, lightPlayer } from "./light.js";
import { createTrumpeter } from "./trumpeter.js";
import { combos, melodies } from "./score.js";
import { createPerformer, plan, songFrame } from "./motion.js";
const B = await import("three");
const $ = (id) => document.getElementById(id),
  canvas = $("stage"),
  V = B.Vector3;
const { PI, sin, exp, min, max, abs } = Math,
  clamp = (x, a = 0, b = 1) => max(a, min(b, x));
await new Promise((resolve) => setTimeout(resolve, max(0, 440 - performance.now())));
const scene = new B.Scene(),
  camera = new B.PerspectiveCamera(22, 2, 0.02, 40);
const renderer = new B.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.toneMapping = B.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
/** The share of the full resolution, as the HD button says; a picture held for a film is always drawn in full. */
let sharpness = 1;
let frozen = false;
function resize() {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  const ratio = frozen ? min(2, devicePixelRatio) : min(1.6, 2300 / w, devicePixelRatio) * sharpness;
  renderer.setDrawingBufferSize(w, h, ratio);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(canvas);
resize();
const sky = document.createElement("canvas");
sky.width = 1536;
sky.height = 768;
const c = sky.getContext("2d", { willReadFrequently: true });
const gradient = c.createLinearGradient(0, 0, 0, 768);
["#babac9", "#536a89", "#1d2131", "#070913", "#b9bbcd", "#252632", "#060912", "#68452a"].forEach((col, i) => gradient.addColorStop(i / 7, col));
c.fillStyle = gradient;
c.fillRect(0, 0, 1536, 768);
for (let [x, y, w, h, col] of [
  [20, 120, 180, 310, "#ffdcad"],
  [270, 44, 80, 260, "#ffffff"],
  [547, 220, 15, 290, "#fff"],
  [604, 180, 64, 320, "#e8eafa"],
  [1010, 60, 230, 306, "#fff"],
  [1270, 46, 55, 420, "#96d5ff"],
  [1329, 62, 10, 400, "#ffe8bb"],
  [0, 440, 1536, 12, "#ffebc4"],
  [0, 80, 1536, 42, "#fff"],
]) {
  c.fillStyle = col;
  c.fillRect(x, y, w, h);
}
const env = new B.CanvasTexture(sky);
env.mapping = B.EquirectangularReflectionMapping;
env.colorSpace = B.SRGBColorSpace;
scene.environment = env;
scene.add(new B.HemisphereLight(0xd6e6ff, 0x967450, 1.1));
for (let [x, y, z, col, p] of [
  [-4, 5, 5, 0xffdda2, 2.3],
  [4, 3, -4, 0xb3ddff, 3.6],
  [-2, -3, 4, 0xf1b481, 1],
]) {
  const light = new B.DirectionalLight(col, p);
  light.position.set(x, y, z);
  scene.add(light);
}
const backdrop = createBackdrop();
scene.add(backdrop.mesh);
// The trumpet is built in its own units and hung on the player in metres.
const horn = buildHorn();
const { valves, pickable, ripples, bendTube, firstSlide, secondSlide, thirdSlide, bowTube, by, bz } = horn;
scene.add(horn.group);
const human = await Human.load({ url: woman, look: LOOKS.ice });
const trumpeter = createTrumpeter(human, horn);
const followHands = lightPlayer(human, horn);
const pass = new GlassPass(renderer, scene, camera, studioLights(["#fff1da", "#96d5ff", "#ffdcad", "#bfe2ff"]));
pass.add(human);
pictureButton($("hd"), (picture) => {
  sharpness = RESOLUTION[picture];
  pass.picture(picture);
  resize();
});
function seq(n, fn) {
  return Array.from({ length: n }, (_, i) => fn(i));
}
function sqrtSafe(x) {
  return Math.sqrt(max(0, x));
}

const note = (n) => "C C♯ D E♭ E F F♯ G A♭ A B♭ B".split(" ")[n % 12] + (Math.floor(n / 12) - 1);
let ac,
  master,
  meter,
  current,
  transport,
  peak = 0,
  ready,
  attacks = 0,
  noteOn = 0,
  active = "",
  continuous = false,
  playing = false,
  token = 0;
const samples = new Map(),
  wave = new Float32Array(1024),
  valveButtons = [...$("valves").children],
  held = new Map();
async function audio(unlock = true) {
  if (!ac) {
    ac = openAudio();
    attachRenderer(renderer, attachThree);
    const strip = channel();
    master = strip.input;
    meter = ac.createAnalyser();
    master.gain.value = 0.21 + 0.65 * sqrtSafe(force / 100);
    const limiter = ac.createDynamicsCompressor(),
      echo = ac.createDelay(),
      wet = ac.createGain();
    strip.output.connect(limiter).connect(meter).connect(ac.destination);
    echo.delayTime.value = 0.114;
    wet.gain.value = 0.114;
    strip.output.connect(echo).connect(wet).connect(limiter);
    transport = new Clock({ context: ac, bpm: +$("bpm").value, lookAhead: 0.4 }); // longer than a slow frame of the scene
    transport.attach({ schedule });
  }
  if (unlock) ac.resume();
  return (ready ??= Promise.all(
    seq(16, async (i) => {
      const n = 52 + i * 2;
      try {
        const buf = await loadAudioBuffer(ac, "./samples/" + n + ".wav");
        let top = 0.001;
        for (let s of buf.getChannelData(0)) top = max(top, abs(s));
        samples.set(n, { buf, gain: 0.56 / top });
      } catch {}
    }),
  ));
}
function end({ g, s, lfo }, t = ac.currentTime) {
  g.gain.cancelScheduledValues(t);
  g.gain.setTargetAtTime(0, t, 0.031);
  s.stop(t + 0.21);
  lfo?.stop(t + 0.21);
}
function release() {
  if (current) end(current);
  current = null;
  noteOn = 0;
}
const curve = [
  { time: 0, value: -14 },
  { time: 0.046, value: 0 },
];
// Keep vibrato in the written layer so a valve move never resets its phase.
for (let j = 0; j < 1200; j++) {
  const u = j / 60;
  curve.push({ time: 0.21 + u, value: 8 * (1 - Math.exp(-u / 0.12)) * Math.sin(2 * Math.PI * 5.2 * (u + 0.21)) });
}
/** Blows a note at an audio time, with the breath it is blown at, and returns its voice. */
function blow(n, breathing, t = ac.currentTime, accent = 1) {
  attacks++;
  const actual = n - 2,
    k = 2 * Math.round(actual / 2),
    sample = samples.get(k);
  const g = ac.createGain(),
    filter = ac.createBiquadFilter();
  let s, lfo;
  if (sample) {
    const freq = 440 * 2 ** ((k - 69) / 12);
    s = playSound(
      ac,
      sample.buf,
      filter,
      { when: t, pitch: actual - k, velocity: 1, duration: Infinity, expression: { pitch: curve } },
      { loop: true, loopStart: 1.08, loopEnd: 1.08 + Math.round(freq * 1.77) / freq },
    );
  } else {
    s = ac.createOscillator();
    s.type = "sawtooth";
    s.frequency.value = 440 * 2 ** ((actual - 69) / 12);
    s.detune.setValueAtTime(-14, t);
    s.detune.linearRampToValueAtTime(0, t + 0.046);
    lfo = ac.createOscillator();
    const vib = ac.createGain();
    lfo.frequency.value = 5.2;
    vib.gain.setValueAtTime(0, t);
    vib.gain.setTargetAtTime(8, t + 0.21, 0.12);
    lfo.connect(vib).connect(s.detune);
    lfo.start(t);
    s.connect(filter);
    s.start(t);
  }
  filter.frequency.value = sample ? 1200 + 55 * breathing : 1600;
  g.gain.value = 0;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime((sample ? sample.gain : 0.22) * accent, t + 0.024);
  filter.connect(g).connect(master);
  return { s, g, lfo, filter, sample, at: t, base: n };
}
// Interpolate continuously between pitch landmarks, without restarting the voice.
const openNotes = [60, 67, 72, 76, 79, 82, 84],
  drops = [2, 1, 3];
const slider = $("volume"),
  ticks = openNotes.map(() => {
    const tick = document.createElement("span");
    $("steps").append(tick);
    return tick;
  });
const instruction = "Choose Continuous, slide Breath, then hold a valve to change the note.";
const center = (i) => (i * 100) / (openNotes.length - 1);
let force = center(1),
  partial = 1,
  manualForce = force,
  dragId = null,
  direction = 0,
  lastChange = 0;
function pitch() {
  const position = (force * (openNotes.length - 1)) / 100;
  const i = min(openNotes.length - 2, Math.floor(position));
  return openNotes[i] + (position - i) * (openNotes[i + 1] - openNotes[i]);
}
function changeBreath() {
  if (!direction) return;
  const now = performance.now();
  manual(force + direction * min(0.12, (now - lastChange) / 1000) * 35);
  lastChange = now;
}
setInterval(changeBreath, 16);
function lowering(mask) {
  return drops.reduce((n, v, i) => n + (mask.includes(String(i + 1)) ? v : 0), 0);
}
function showForce(value) {
  force = value;
  slider.value = force;
  partial = Math.round((force * (openNotes.length - 1)) / 100);
}
function pressure(value, t) {
  master.gain.setTargetAtTime(value ? 0.21 + 0.65 * sqrtSafe(value / 100) : 0, t, 0.022);
}
function setForce(value, automatic = false) {
  showForce(clamp(value, 0, 100));
  if (!automatic) manualForce = force;
  if (master) pressure(force, ac.currentTime);
  if (current?.sample) current.filter.frequency.setTargetAtTime(1200 + 55 * force, ac.currentTime, 0.04);
}
function sync() {
  const values = [...held.values()];
  active = [1, 2, 3].filter((i) => values.includes(i)).join("");
  const n = pitch() - lowering(active);
  if (!force || !(values.includes(0) || continuous || dragId !== null || mic)) {
    release();
    return;
  }
  if (!current) {
    current = blow(n, force);
    noteOn = n;
    return;
  }
  if (n === noteOn) return;
  const t = ac.currentTime;
  current.bend = (n - current.base) * 100;
  if (current.sample) current.s.express({ pitchCents: current.bend, when: t, ramp: 0.045 });
  else {
    current.s.detune.cancelAndHoldAtTime(t);
    current.s.detune.setTargetAtTime(current.bend, t, 0.032);
  }
  noteOn = n;
}
function manual(value) {
  if (playing) stop();
  if (mic || pending) closeMic();
  setForce(value);
  if (ac) sync();
}
slider.onpointerdown = (e) => {
  if (playing) stop();
  if (mic || pending) closeMic();
  slider.setPointerCapture(e.pointerId);
  dragId = e.pointerId;
  audio();
  sync();
};
slider.oninput = () => manual(+slider.value);
slider.onlostpointercapture = (e) => {
  if (dragId === e.pointerId) {
    dragId = null;
    sync();
  }
};
// The input is metered locally. It is never connected to the speakers.
let mic = null,
  pending = false,
  micRequest = 0;
function closeMic() {
  micRequest++;
  pending = false;
  if (mic) {
    clearInterval(mic.timer);
    mic.input.disconnect();
    mic.stream.getTracks().forEach((t) => t.stop());
    mic = null;
  }
  $("mic").classList.remove("on");
  $("mic").textContent = "Use mic";
  $("hint").textContent = instruction;
  setForce(manualForce);
  if (ac && !playing) sync();
}
$("mic").onclick = async () => {
  if (mic || pending) {
    closeMic();
    return;
  }
  stop();
  audio();
  const id = ++micRequest;
  pending = true;
  $("mic").textContent = "Cancel";
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { autoGainControl: false, noiseSuppression: false, echoCancellation: true } });
    if (id !== micRequest) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    const input = ac.createMediaStreamSource(stream),
      probe = ac.createAnalyser();
    probe.fftSize = 1024;
    input.connect(probe);
    const samples = new Float32Array(probe.fftSize);
    let envelope = 0,
      measuredAt = ac.currentTime;
    mic = {
      stream,
      input,
      timer: setInterval(() => {
        probe.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const x of samples) sum += x * x;
        const rms = sqrtSafe(sum / samples.length);
        const target = rms < 0.008 ? 0 : clamp((20 * Math.log10(rms) + 42) / 30) * 100;
        const now = ac.currentTime;
        envelope += (target - envelope) * (1 - exp(-(now - measuredAt) / (target > envelope ? 0.045 : 0.065)));
        measuredAt = now;
        if (!target) envelope = 0;
        setForce(envelope < 3 ? 0 : envelope, true);
        sync();
      }, 24),
    };
    stream.getAudioTracks()[0].onended = () => {
      if (id === micRequest) closeMic();
    };
    pending = false;
    $("mic").classList.add("on");
    $("mic").textContent = "Mic off";
    $("hint").textContent =
      "Use headphones to prevent feedback. Mic level controls breath. Use 1, 2, 3 for the valves. Room noise can trigger notes.";
  } catch {
    stream?.getTracks().forEach((t) => t.stop());
    if (id !== micRequest) return;
    closeMic();
    $("hint").textContent = "Mic unavailable. Use the breath slider or hold Space.";
  }
};
window.addEventListener("pagehide", () => {
  if (mic || pending) closeMic();
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && (mic || pending)) closeMic();
});
// The player's fingers and breath follow what is heard. A stop takes back what is still waiting.
const waiting = new Set();
function whenHeard(when, show) {
  const drop = timeMapOf(ac).atHeard(when, () => {
    waiting.delete(drop);
    show();
  });
  waiting.add(drop);
  return () => {
    waiting.delete(drop);
    drop();
  };
}
function hold() {
  waiting.forEach((drop) => drop());
  waiting.clear();
  if (!transport || !playing) return;
  transport.stop();
  last = undefined;
  master.gain.cancelScheduledValues(ac.currentTime);
}
function stop() {
  direction = 0;
  token++;
  hold();
  playing = false;
  performer.sniff.drop();
  breathing = 0;
  held.clear();
  continuous = false;
  dragId = null;
  active = "";
  release();
  if (mic || pending) closeMic();
  setForce(manualForce);
  $("air").classList.remove("on");
  $("play").textContent = "▶ Play";
}
let last;
function schedule(window, timing) {
  const { start, end: until } = window.beat;
  let beat = 0;
  melodies[$("song").selectedIndex].forEach(([n, len], step) => {
    const from = beat;
    beat += len;
    if (from < start || from >= until) return;
    const when = max(timing.beatToTime(from), ac.currentTime);
    // A faster tempo can bring this note forward into the end of the last one.
    if (last?.off > when) end(last.voice, when);
    last = undefined;
    if (!n) return;
    const mask = combos[n - 60],
      breathing = center(openNotes.indexOf(n + lowering(mask))),
      off = timing.beatToTime(from + len * (len < 1 ? 0.81 : 0.9)),
      voice = blow(n, breathing, when, step % 4 === 0 ? 1 : 0.84);
    pressure(breathing, when);
    end(voice, off);
    last = { voice, off };
    const shown = [
      whenHeard(when, () => {
        showForce(breathing);
        active = mask;
        noteOn = n;
      }),
      whenHeard(off, () => {
        noteOn = 0;
      }),
    ];
    window.own(
      {
        cancel(time) {
          shown.forEach((drop) => drop());
          end(voice, time);
        },
        onEnded: (done) => (voice.s.playing ? voice.s.playing.subscribe((on) => on || done()) : voice.s.addEventListener("ended", done)),
      },
      when,
    );
  });
  if (beat < start || beat >= until) return;
  const finish = timing.beatToTime(beat);
  window.own({ cancel: whenHeard(finish, stop), onEnded() {} }, finish);
}
function begin() {
  hold();
  playing = true;
  // Queue the first notes now instead of at the next tick, which a slow frame can hold up.
  transport.start(ac.currentTime + 0.05);
  transport.refresh();
  // she has until that note is heard to take her breath
  performer.sniff.due(0.05 + max(0, ac.currentTime - timeMapOf(ac).heard));
}
$("play").onclick = async () => {
  if (playing) {
    stop();
    return;
  }
  stop();
  const id = token;
  $("play").textContent = "Loading…";
  await audio();
  if (token !== id) return;
  begin();
  $("play").textContent = "■ Stop";
};
$("song").onchange = () => {
  if (playing) begin();
};
$("bpm").oninput = () => {
  $("speed").textContent = $("bpm").value + " BPM";
  if (!transport) return;
  transport.bpm.value = +$("bpm").value;
  transport.refresh();
};
async function press(id, value) {
  if (playing) stop();
  if (!value && (mic || pending)) closeMic();
  held.set(id, value);
  ++token;
  audio();
  sync();
}
function lift(id) {
  if (held.delete(id)) {
    if (ac) sync();
  }
}
function bind(el, v) {
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    press(e.pointerId, v);
  };
  el.onlostpointercapture = (e) => lift(e.pointerId);
}
valveButtons.forEach((b, i) => bind(b, i + 1));
bind($("blow"), 0);
$("air").onclick = async () => {
  if (playing) stop();
  if (mic || pending) closeMic();
  continuous = !continuous;
  $("air").classList.toggle("on", continuous);
  ++token;
  audio();
  sync();
};
const ray = new B.Raycaster();
canvas.onpointerdown = (e) => {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera({ x: (2 * (e.clientX - r.left)) / r.width - 1, y: 1 - (2 * (e.clientY - r.top)) / r.height }, camera);
  // from the front one valve stands before the next: the button nearest to the pointer counts
  const off = ({ object }) => ray.ray.distanceToPoint(valves[object.userData.i].localToWorld(new V(0, 1.28, 0)));
  const hit = ray.intersectObjects(pickable, false).sort((a, b) => off(a) - off(b))[0];
  canvas.setPointerCapture(e.pointerId);
  press(e.pointerId, hit ? hit.object.userData.i + 1 : 0);
};
canvas.onlostpointercapture = (e) => lift(e.pointerId);
window.onkeydown = (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  if (e.key === "Escape") {
    document.body.classList.remove("clean");
    return;
  }
  if (["ArrowUp", "ArrowDown"].includes(e.key) && !e.target.matches("select,#bpm")) {
    e.preventDefault();
    if (playing) stop();
    if (mic || pending) closeMic();
    direction = e.key === "ArrowUp" ? 1 : -1;
    lastChange = performance.now() - 16;
    changeBreath();
    return;
  }
  const k = e.key.toLowerCase();
  if (k === " " || /^[123]$/.test(k)) {
    e.preventDefault();
    press(e.code || k, k === " " ? 0 : Number(k));
  }
};
window.onkeyup = (e) => {
  if ((e.key === "ArrowUp" && direction === 1) || (e.key === "ArrowDown" && direction === -1)) {
    changeBreath();
    direction = 0;
  }
  lift(e.code || e.key.toLowerCase());
};
window.onblur = () => {
  if (!playing && !pending) stop();
};
$("film").onclick = () => document.body.classList.add("clean");
$("exit").onclick = () => document.body.classList.remove("clean");
let view = 0,
  breath = 0,
  prior = 0,
  amplitude = 0;
const names = ["Wide", "Lips", "Valves", "Bell"];
function setView(index) {
  view = $("camera").selectedIndex = index;
  canvas.parentElement.dataset.view = names[index]; // the note is shown where she does not stand
}
$("camera").onchange = () => setView($("camera").selectedIndex);
// What each view must hold, and from where (she faces +z, her right is -x): the camera backs off until every point fits.
const at = (x, y, z) => new V(x, y, z);
const box = (x, y, z, rx, ry, rz) => [-1, 1].flatMap((i) => [-1, 1].flatMap((j) => [-1, 1].map((k) => at(x + i * rx, y + j * ry, z + k * rz))));
const VIEWS = [
  {
    from: [-0.83, 0.12, 0.55],
    points: () => [at(0, 1.78, 0.04), at(0, 1.6, -0.12), at(0, 1.18, -0.08), at(-0.22, 1.2, 0.2), at(0, 1.46, 0.66), at(0, 1.32, 0.6)],
    margin: 1.02,
  },
  { from: [-0.9, 0.1, 0.43], points: () => box(0, 1.49, 0.17, 0.02, 0.07, 0.085), margin: 1.05 },
  // from her left and above, where her own arm does not stand before the fingertips; her eyes and brows belong to it
  { from: [0.72, 0.42, 0.62], points: () => [...box(-0.02, 1.46, 0.33, 0.045, 0.075, 0.06), at(0, 1.6, 0.06)], margin: 1.05 },
  { from: [0.46, 0.05, 0.88], points: () => [...box(0, 1.42, 0.61, 0.066, 0.068, 0.02), at(0, 1.665, 0.06), at(-0.05, 1.5, 0.33)], margin: 1.08 },
];
const goal = { position: new V(), target: new V() },
  look = new V();
function aim({ points, from, margin }) {
  const dir = at(...from).normalize(),
    right = at(0, 1, 0).cross(dir).normalize(),
    up = dir.clone().cross(right);
  const all = points();
  const center = new B.Box3().setFromPoints(all).getCenter(goal.target);
  const spread = (axis) => all.map((p) => p.clone().sub(center).dot(axis));
  const mid = (values) => (Math.min(...values) + Math.max(...values)) / 2;
  center.addScaledVector(right, mid(spread(right))).addScaledVector(up, mid(spread(up)));
  const tall = Math.tan(B.MathUtils.degToRad(camera.fov / 2)),
    wide = tall * camera.aspect;
  let distance = 0.1;
  for (const p of all) {
    const r = p.clone().sub(center);
    distance = max(distance, (margin * abs(r.dot(right))) / wide + r.dot(dir), (margin * abs(r.dot(up))) / tall + r.dot(dir));
  }
  goal.position.copy(center).addScaledVector(dir, distance);
}
function framing(dt, shot = VIEWS[view]) {
  aim(shot);
  const k = prior === 0 || dt <= 0 ? 1 : 1 - exp(-7 * dt);
  camera.position.lerp(goal.position, k);
  look.lerp(goal.target, k);
  camera.lookAt(look);
}
// Trace the fitted brass curves. Pulse speed illustrates breath strength.
// drawn over everything, so that the route is seen through her glass and the metal
const traceScene = new B.Scene(),
  trace = new B.Group();
traceScene.add(trace);
trace.matrixAutoUpdate = false;
trace.visible = false;
const glow = new B.MeshBasicMaterial({ color: 0x39faff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
const bead = new B.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
const pulses = seq(23, () => {
  const dot = new B.Mesh(new B.SphereGeometry(0.044, 10, 8), bead);
  trace.add(dot);
  dot.renderOrder = 102;
  return dot;
});
let route,
  lastMask,
  phase = 0;
$("flow").onclick = () => {
  trace.visible = !trace.visible;
  $("flow").classList.toggle("on", trace.visible);
  $("flow").setAttribute("aria-pressed", trace.visible);
};
/** `down`: the valves down in this picture, such as "13". */
function airPath(dt, down) {
  if (!trace.visible) return;
  if (down !== lastMask) {
    lastMask = down;
    const pts = (mesh) => mesh.geometry.parameters.path.points;
    const branch = (i, mesh) => (down.includes(String(i)) ? pts(mesh).slice().reverse() : []);
    const curve = new B.CatmullRomCurve3([
      new V(-3.59, by, bz),
      new V(-1, by, bz),
      ...pts(bendTube),
      new V(-0.13, -0.72, 0.05),
      ...branch(3, thirdSlide),
      new V(-0.13, -0.37, 0.04),
      new V(-0.58, -0.37, 0.04),
      ...branch(2, secondSlide),
      new V(-1.03, -0.37, 0.04),
      ...branch(1, firstSlide),
      ...pts(bowTube),
      new V(2, 0.55, -0.2),
      new V(4, 0.55, -0.2),
    ]);
    if (route) {
      trace.remove(route);
      route.geometry.dispose();
    }
    route = new B.Mesh(new B.TubeGeometry(curve, 360, 0.023, 6), glow);
    route.renderOrder = 101;
    trace.add(route);
  }
  glow.opacity = 0.42 + 0.5 * breath;
  bead.opacity = breath;
  const curve = route.geometry.parameters.path;
  phase = (phase + (dt * breath * 9) / curve.getLength()) % 1;
  pulses.forEach((o, i) => curve.getPointAt((phase + i / pulses.length) % 1, o.position));
}
// ---- the player: the song when a piece plays, her own hands otherwise
const pieces = melodies.map((melody) => plan(melody, (n) => combos[n - 60]));
const performer = createPerformer();
let life = 0;
// She takes her breath while Play is about to be pressed, and again as it goes down: the first note comes at once.
let breathing = 0;
$("play").addEventListener("pointerenter", () => !playing && (breathing = performance.now() + 2500));
$("play").addEventListener("pointerleave", () => (breathing = 0));
$("play").addEventListener("pointerdown", () => !playing && performer.sniff.press());
$("play").addEventListener("keydown", (e) => e.key === "Enter" && !playing && performer.sniff.press());
// a press that was drawn off the button plays nothing
for (const type of ["pointerup", "pointercancel"])
  window.addEventListener(type, () =>
    setTimeout(() => {
      if (!playing && $("play").textContent !== "Loading…") performer.sniff.drop();
    }, 60),
  );
trumpeter.prepare();
/** The song second sounding at audio-context time `context`, while a piece plays. */
function songAt(context) {
  return (transport.timeline.timeToBeat(context) * 60) / +$("bpm").value;
}
const sounding = () => playing && transport?.timeline.state.value === "playing";
function playerFrame(dt, passed) {
  const piece = $("song").selectedIndex;
  life += dt;
  return performer.step(
    {
      song: sounding() ? pieces[piece] : null,
      seconds: sounding() ? songAt(timeMapOf(ac).heard) : 0,
      bpm: +$("bpm").value,
      piece,
      active,
      note: noteOn,
      force,
      about: !playing && performance.now() < breathing,
    },
    dt,
    passed,
  );
}
function draw(frame, dt) {
  trumpeter.pose(frame);
  followHands();
  valves.forEach((m, i) => (m.position.y = -0.31 * frame.depth[i]));
  trace.matrix.copy(horn.group.matrix);
  airPath(dt, seq(3, (i) => (frame.depth[i] > 0.5 ? i + 1 : "")).join(""));
  for (let i = 0; i < 3; i++) {
    const key = valves[i].children.at(-1);
    key.material.emissive.setRGB(0.74, 0.24, 0.023).multiplyScalar(frame.depth[i] * 0.16); // a pressed button warms up
  }
}
/** The rings of sound leaving the bell, `at` their way, `loud` 0 to 1. */
function ring(at, loud) {
  ripples.forEach((o, i) => {
    const u = (at + i * 0.25) % 1;
    o.position.x = 4.03 + u * 1.25;
    o.scale.setScalar(0.986 + u * 0.47);
    o.material.opacity = loud * 0.64 * sin(PI * u);
  });
}
function render() {
  backdrop.place(camera);
  pass.render();
  if (trace.visible) {
    renderer.clearDepth();
    renderer.render(traceScene, camera);
  }
}
function animate(ms) {
  const dt = clamp((ms - prior) * 0.001, 0, 0.1);
  const push = noteOn ? 0.29 + (0.71 * force) / 100 : 0;
  breath += (push - breath) * (1 - exp(-dt * (noteOn ? 32 : 12)));
  if (!frozen) {
    framing(dt);
    draw(playerFrame(dt, (ms - prior) / 1000), dt);
  }
  prior = ms;
  valveButtons.forEach((b, i) => b.classList.toggle("hit", active.includes(String(i + 1))));

  const maskDrop = lowering(active);
  const stamp = force + "-" + active + "-" + partial;
  if ($("steps").dataset.state !== stamp) {
    $("steps").dataset.state = stamp;
    $("amount").textContent = Math.round(force) + "%";
    ticks.forEach((tick, i) => {
      tick.textContent = note(openNotes[i] - maskDrop);
      tick.classList.toggle("current", force > 0 && i === partial);
    });
  }
  $("blow").classList.toggle("hit", !!noteOn);
  const nearest = Math.round(noteOn),
    cents = Math.round((noteOn - nearest) * 100);
  const offset = cents ? " " + (cents > 0 ? "+" : "") + cents + "¢" : "";
  const text = noteOn
    ? translateLabel("Written") +
      " " +
      note(nearest) +
      offset +
      " " +
      translateLabel("Concert") +
      " " +
      note(nearest - 2) +
      " " +
      (active ? translateLabel("Valves") + " " + active : translateLabel("Open"))
    : playing
      ? "Breathing"
      : active
        ? translateLabel("Valves") + " " + active + " " + translateLabel("Waiting for breath")
        : "B♭ / Three-valve trumpet";
  if ($("readout").textContent !== text) $("readout").textContent = text;
  if (meter) {
    meter.getFloatTimeDomainData(wave);
    let power = 0;
    for (const x of wave) {
      peak = max(peak, abs(x));
      power += x * x;
    }
    amplitude += (clamp(sqrtSafe(power / wave.length) * 6) - amplitude) * (1 - exp(-dt * 13));
  }
  if (!frozen) ring(ms * 0.0011, amplitude);
  if (!frozen) render();
  requestAnimationFrame(animate);
}
audio(false);
window.hornStatus = () => ({
  noteOn,
  active,
  breath,
  force,
  partial,
  detune: current?.bend ?? current?.s.detune?.value ?? 0,
  mic: !!mic,
  peak,
  playing,
  attacks,
  view,
  samples: samples.size,
  depth: valves.map((v) => v.position.y),
});
// For looking at her closely and for film: a view by name (or a camera), and any instant of a piece held still.
let shot = 0;
window.people = {
  ready: true,
  views: names,
  get pieces() {
    const spb = 60 / +$("bpm").value;
    return pieces.map((p, i) => ({ title: $("song").options[i].text, seconds: p.beats * spb }));
  },
  show(view) {
    if (typeof view === "string" && !names.includes(view)) throw new Error(`No view "${view}". There are ${names.join(", ")}.`);
    shot = view;
    if (typeof view === "string") setView(names.indexOf(view));
    else if (typeof view === "number") setView(view);
  },
  /** Draws that instant of a piece and holds it; `camera` is `{ from, to, fov }` in metres of the room. */
  at(seconds, cam = typeof shot === "object" ? shot : undefined, piece = 0) {
    frozen = true;
    resize();
    camera.fov = cam?.fov ?? 22;
    camera.updateProjectionMatrix();
    if (cam) {
      camera.position.set(...cam.from);
      look.set(...cam.to);
      camera.lookAt(look);
    } else framing(0, VIEWS[view]);
    const bpm = +$("bpm").value;
    const frame = songFrame(pieces[piece], seconds, bpm);
    // nothing carried over from the pictures before: the light in her, the pulses and the rings all come from the instant
    const blowing = min(1, frame.puff);
    breath = blowing * 0.7;
    phase = (((seconds * 0.9) % 1) + 1) % 1;
    draw(frame, 0);
    ring(seconds * 1.1 + 1000, blowing * 0.45);
    render();
    return { contacts: trumpeter.contacts(frame) };
  },
  release() {
    if (!frozen) return;
    frozen = false;
    camera.fov = 22;
    resize();
  },
  song() {
    return sounding() ? { seconds: songAt(ac.currentTime), context: ac.currentTime } : null;
  },
};
$("play").disabled = false;
$("hint").textContent = instruction;
requestAnimationFrame(animate);
