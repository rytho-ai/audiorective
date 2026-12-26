import { attach as attachThree } from "@audiorective/threejs";
import { attachRenderer, heard, openAudio } from "./audio.js";
import { loadAudioBuffer, playSound } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
import { GlassPass, studioLights } from "@audiorective/glass-kit/pass";
import { pictureButton, RESOLUTION } from "@audiorective/glass-kit/picture";
import { DECK, U } from "./motion.js";
import { createBackdrop } from "./glass.js";
import { loadPianist } from "./pianist.js";
import { createRoom } from "./room.js";
import { createPlayer, END } from "./player.js";
import { isBlack } from "./score.js";
const T = await import("three");
const $ = (id) => document.getElementById(id),
  canvas = $("piano");
const scene = new T.Scene(),
  cam = new T.PerspectiveCamera(30, 1, 0.05, 30);
// The piano is drawn in units of one white key; the person and the room are in metres, which is what the glass counts in.
const piano = new T.Group();
piano.scale.setScalar(U);
piano.position.y = DECK;
scene.add(piano);
// Keep the last complete frame on screen while WebGL is resizing or recovering.
// Avoid competing with the cold startup of the browser graphics process.
await new Promise((resolve) => setTimeout(resolve, Math.max(0, 440 - performance.now())));
const surface = document.createElement("canvas");
const display = canvas.getContext("2d", { alpha: false });
const renderer = new T.WebGLRenderer({ canvas: surface, antialias: true, alpha: false });
const gl = renderer.getContext();
let recovering = false;
function present() {
  if (recovering || gl.isContextLost()) return;
  if (canvas.width !== surface.width) canvas.width = surface.width;
  if (canvas.height !== surface.height) canvas.height = surface.height;
  display.drawImage(surface, 0, 0);
}
renderer.autoClear = false;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
let dirty = 10,
  losses = 0,
  attacks = 0;
surface.addEventListener("webglcontextlost", (e) => {
  e.preventDefault();
  losses++;
  recovering = true;
});
surface.addEventListener("webglcontextrestored", () => {
  renderer.autoClear = false;
  recovering = false;
  dirty = 12;
  resize();
});
canvas.addEventListener("contextrestored", () => {
  dirty = 12;
});
const VIEWS = ["Pianist", "Angled", "Overhead", "Wide"];
/** The share of the full resolution, as the HD button says. */
let sharpness = 1;
// an instant and a camera asked for through window.people, held until they are released
let held = null,
  film = null;
let inside = false,
  view = 0,
  visible = true,
  width = 0,
  height = 0;
function resize() {
  dirty = 8;
  width = canvas.clientWidth;
  height = canvas.clientHeight;
  if (!width || !height || recovering) return;
  // a held picture is one for a film: always the full one
  const scale = Math.min(devicePixelRatio, 1.5, 2200 / width) * (held === null ? sharpness : 1);
  if (surface.width !== Math.floor(width * scale) || surface.height !== Math.floor(height * scale))
    renderer.setDrawingBufferSize(width, height, scale);
  aim();
}
/**
 * The concert view: from his right side, where the lid is open, a little in front of the keys and just over the height of his eyes, so that
 * the face, both hands, the keys and the foot on the pedal are seen. `tall` is for a phone held upright.
 */
const CONCERT = {
  wide: { from: [2.75, 1.46, -0.58], to: [0, 0.8, -0.13], fov: 33, aspect: 1.78 },
  tall: { from: [2.5, 1.45, -0.62], to: [0, 0.9, 0.12], fov: 31, aspect: 1.09 },
};
/** Where the camera stands. The close views keep the framing of the keyboard they always had, seen from far through a narrow lens. */
function aim() {
  if (!width || !height) return;
  const aspect = width / height;
  cam.aspect = aspect;
  cam.clearViewOffset();
  if (film) {
    cam.position.set(...film.from);
    cam.lookAt(...film.to);
    cam.fov = film.fov;
  } else if (VIEWS[view] === "Pianist" && !inside) {
    const shot = aspect < 1.35 ? CONCERT.tall : CONCERT.wide;
    cam.position.set(...shot.from);
    cam.lookAt(...shot.to);
    // a narrower picture keeps the width of the one the shot was made for
    cam.fov = (2 * Math.atan(Math.tan((shot.fov * Math.PI) / 360) * Math.max(1, shot.aspect / aspect)) * 180) / Math.PI;
  } else {
    // from the side and from above the low end of the left hand's part needs more room than the middle of the keys gives it
    const bass = !inside && (view === 1 || view === 2) ? 1.6 : 0;
    const w = inside ? Math.max(view === 3 ? 39 : 32, aspect * 14.3) : view === 3 ? 34 : Math.max(23, Math.min(28, aspect * 11.4)) + 2 * bass,
      h = w / aspect;
    const target = new T.Vector3(-bass, 0, 0.25),
      way = new T.Vector3(view === 1 ? -7 : 0, view === 2 ? 34 : 24, view === 2 ? 5 : 23).sub(new T.Vector3(0, 0, 0.25)).normalize();
    cam.position.copy(target).addScaledVector(way, 100).multiplyScalar(U).y += DECK;
    cam.lookAt(target.multiplyScalar(U).add(piano.position));
    cam.fov = (2 * Math.atan(h / 200) * 180) / Math.PI;
    // inside, the mechanism takes the top of the picture, so the keys sit lower
    if (inside) cam.setViewOffset(width, height, 0, -0.18 * height, width, height);
  }
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}
new ResizeObserver(resize).observe(canvas);
resize();
// A softbox above, a warm side light and a cool edge on the lacquer.
// (A backdrop rather than a background colour: the glass is drawn in a second pass, which must not clear the first.)
const backdrop = createBackdrop();
scene.add(backdrop.mesh);
const keyLight = new T.DirectionalLight(0xfff1df, 1.58);
keyLight.position.set(-5, 12, 3);
const rim = new T.DirectionalLight(0x97beff, 1.03);
rim.position.set(6, 6, -11);
const glint = new T.DirectionalLight(0xffd2a0, 0.58);
glint.position.set(-9, 1, 4);
scene.add(new T.HemisphereLight(0xf4f6ff, 0x524235, 0.96), keyLight, rim, glint);
function texture(w, h, paint) {
  const image = document.createElement("canvas");
  image.width = w;
  image.height = h;
  paint(image.getContext("2d", { willReadFrequently: true }), w, h);
  const tex = new T.CanvasTexture(image);
  tex.colorSpace = T.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}
function wash(ctx, w, h, colors, horizontal = false) {
  const g = ctx.createLinearGradient(0, 0, horizontal ? w : 0, horizontal ? 0 : h);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
}
const box = new T.BoxGeometry();
function mat(color, metalness = 0.05, roughness = 0.35) {
  return new T.MeshStandardMaterial({ color, metalness, roughness });
}
function block(parent, x, y, z, w, h, d, m) {
  const mesh = new T.Mesh(box, m);
  mesh.scale.set(w, h, d);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
// The case runs from one key block to the other.
const MID = 2,
  SPAN = 56;
function band(x, y, z, w, h, d, colors, axis = "y") {
  const map = texture(256, 256, (ctx, w, h) => wash(ctx, w, h, colors, axis === "x"));
  return block(piano, x, y, z, w, h, d, new T.MeshBasicMaterial({ map }));
}
// Share softly bevelled keys. Shade the recess and the front lip in local space.
function profile(w, h, d, r, black) {
  const geo = new T.BoxGeometry(w, h, d, 5, 5, 5);
  const p = geo.attributes.position,
    n = geo.attributes.normal,
    colors = [],
    v = new T.Vector3();
  const half = [w / 2, h / 2, d / 2];
  for (let i = 0; i < p.count; i++) {
    const point = [p.getX(i), p.getY(i), p.getZ(i)];
    const anchor = point.map((a, j) => Math.sign(a) * (half[j] - r));
    v.set(...point.map((a, j) => Math.sign(a) * Math.round((Math.abs(a) / half[j]) * 2.5 - 0.5 + 1e-5))).normalize();
    const q = anchor.map((a, j) => a + r * v.getComponent(j));
    p.setXYZ(i, ...q);
    n.setXYZ(i, v.x, v.y, v.z);
    const u = q[2] / d + 0.5;
    const shade = (black ? 0.56 + 0.44 * u : 0.72 + 0.28 * u) * (0.56 + 0.44 * Math.max(0, v.y));
    // Satin black keytops catch a narrow cool highlight on the chamfer.
    const bevel = black ? Math.pow(Math.max(0, v.y), 4) * (Math.max(0, -v.x) * 9 + Math.abs(v.z) * 5 + Math.max(0, v.x) * 3) : 0;
    colors.push(shade + bevel, shade + bevel * 1.25, shade + bevel * 1.54);
  }
  geo.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  return geo;
}
const whiteGeo = profile(0.978, 0.672, 6.92, 0.039, false),
  blackGeo = profile(0.578, 0.61, 3.94, 0.056, true);
const ivory = mat(0xf9f5ed, 0.035, 0.31),
  ebony = mat(0x222834, 0.28, 0.23);
ivory.vertexColors = ebony.vertexColors = true;
// The narrow bevels, seen from the side, would show through what stands before them as a row of dots: pushed back by their steepness.
for (const m of [ivory, ebony]) Object.assign(m, { polygonOffset: true, polygonOffsetFactor: 1 });
const studio = texture(512, 256, (ctx, w, h) => {
  wash(ctx, w, h, ["#1a2333", "#364255", "#090c13", "#121521", "#090c13"]);
  ctx.fillStyle = "#a4c4e0";
  ctx.fillRect(24, 42, 125, 21);
  ctx.fillStyle = "#fff2d6";
  ctx.fillRect(376, 71, 108, 31);
  ctx.fillStyle = "#eff7ff";
  ctx.fillRect(160, 15, 118, 7);
});
studio.mapping = T.EquirectangularReflectionMapping;
ebony.envMap = studio;
ebony.envMapIntensity = 0.68;
ivory.envMap = studio;
ivory.envMapIntensity = 0.34;
const cabinet = mat(0x0b101c, 0.52, 0.23);
block(piano, MID, -1.41, 0, SPAN, 1.08, 9, cabinet);
band(MID, -0.905, 3.53, SPAN, 0.14, 0.86, ["#010307", "#101520", "#25334a", "#151d2c", "#090d14"]);
band(MID, -1.48, 3.99, SPAN, 1.03, 0.12, ["#384a5c", "#121926", "#070912", "#030610", "#141f30"]);
band(MID, -1.025, 4.065, SPAN, 0.028, 0.048, ["#5a3425", "#a67a51", "#ffdda7", "#8d6a44", "#e5bd7b", "#483121"], "x");
band(MID, -2.05, 4.09, SPAN, 0.1, 0.17, ["#cd8e6b", "#495061", "#0d1220", "#437096", "#112640"], "x");
band(MID, -2.73, 4.03, SPAN, 1.3, 0.15, ["#060912", "#101b2a", "#060b14"]);
const felt = texture(1024, 48, (ctx, w, h) => {
  wash(ctx, w, h, ["#450814", "#a50720", "#d11730", "#720519"]);
  for (let i = 0; i < 14000; i++) {
    ctx.fillStyle = i % 2 ? "#ff9a9026" : "#43010244";
    ctx.fillRect((i * 23.786) % w, (i * 7.99) % h, 1, 1.65);
  }
});
block(piano, MID, 0.072, -3.615, SPAN, 0.245, 0.33, new T.MeshBasicMaterial({ map: felt }));
// A subdued reflection of the keyboard on the polished fallboard.
const mirror = texture(4096, 192, (ctx, w, h) => {
  wash(ctx, w, h, ["#09101a", "#0c1221", "#181e2b", "#34394a", "#161928"]);
  ctx.save();
  ctx.transform(1, 0, -0.23, 1, 0, 0);
  for (let i = -23; i < 29; i++) {
    let x = ((i + 25) * w) / SPAN + 44;
    ctx.fillStyle = "#9197a329";
    ctx.fillRect(x, 31, w / SPAN - 2, 161);
    if ([0, 1, 3, 4, 5].includes(((i % 7) + 7) % 7)) {
      ctx.fillStyle = "#02050dd9";
      ctx.fillRect(x + 46, 0, 40, 192);
      ctx.fillStyle = "#a0bdf82b";
      ctx.fillRect(x + 47, 0, 2, 192);
    }
  }
  ctx.restore();
  wash(ctx, w, h, ["#050a12ff", "#050913c9", "#06091857", "#171e3121"]);
  wash(ctx, w, h, ["#110d11bb", "#5d382634", "#08091071", "#111e380c", "#468ce92b", "#01030983"], true);
});
block(piano, MID, 0.78, -4.34, SPAN, 1.45, 1, new T.MeshBasicMaterial({ map: mirror }));
band(MID, 1.52, -6.99, SPAN, 0.18, 6.32, ["#080d17", "#243344", "#0d1620", "#04060c", "#151b27", "#03060c"]);
band(MID, 1.64, -6.31, SPAN, 0.07, 0.1, ["#c59974", "#46465b", "#0d1828", "#446084", "#0f2540"], "x");
band(MID, 1.56, -3.81, SPAN, 0.034, 0.075, ["#764529", "#e3b37d", "#9d6a45", "#f5d69b", "#967b59", "#131521"], "x");
band(MID, 1.65, -3.99, SPAN, 0.05, 0.12, ["#080c13", "#644637", "#162334", "#6f93be", "#12203c"], "x");
block(piano, MID, 2.32, -10.2, SPAN, 1.5, 0.1, cabinet);
const signature = texture(1024, 160, (ctx, w) => {
  ctx.fillStyle = "#efcc93";
  ctx.font = "62px Georgia";
  ctx.textAlign = "center";
  ctx.fillText("G L A S S    É T U D E", w / 2, 90);
  ctx.fillRect(340, 117, 344, 3);
});
const mark = new T.Mesh(new T.PlaneGeometry(4.4, 0.68), new T.MeshBasicMaterial({ map: signature, transparent: true, depthWrite: false }));
mark.position.set(0.65, 0.92, -3.829);
piano.add(mark);
const hitboxes = [],
  keys = new Map(),
  white = [];
const name = (n) => "C C♯ D D♯ E F F♯ G G♯ A A♯ B".split(" ")[n % 12] + (Math.floor(n / 12) - 1);
const shadow = document.createElement("canvas");
shadow.width = shadow.height = 128;
const ctx = shadow.getContext("2d", { willReadFrequently: true }),
  sg = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
sg.addColorStop(0, "#060b19b5");
sg.addColorStop(0.65, "#070a193b");
sg.addColorStop(1, "#00000000");
ctx.fillStyle = sg;
ctx.fillRect(0, 0, 128, 128);
const aoMap = new T.CanvasTexture(shadow);
function contact(w, d, alpha) {
  let sh = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ transparent: true, map: aoMap, opacity: alpha, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2;
  piano.add(sh);
  return sh;
}
let x = -23;
for (let n = 21; n <= 108; n++) {
  let black = isBlack(n),
    u = black ? x - 0.5 : x++;
  const group = new T.Group();
  piano.add(group);
  group.position.set(u - 0.5, 0, -3.6);
  let material = (black ? ebony : ivory).clone();
  const key = new T.Mesh(black ? blackGeo : whiteGeo, material);
  key.position.set(0, black ? 0.208 : -0.338, black ? 1.97 : 3.46);
  group.add(key);
  key.userData.n = n;
  hitboxes.push(key);
  if (black) {
    const shade = contact(1.2, 8.85, 0.89);
    shade.position.set(u - 0.425, 0.013, -1.49);
  } else white.push(n);
  keys.set(n, { group, material, x: u - 0.5, black, d: 0 });
}
const pianist = await loadPianist();
const player = createPlayer(pianist);
const studioColors = ["#fff2d6", "#a4c4e0", "#ffd9b4", "#97beff"];
const lights = studioLights(studioColors);
const room = createRoom(lights);
for (const { material } of pianist.shoes) material.envMap = lights;
scene.add(room.group);
renderer.toneMapping = T.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
const glass = new GlassPass(renderer, scene, cam, lights);
pictureButton($("hd"), (picture) => {
  sharpness = RESOLUTION[picture];
  glass.picture(picture);
  resize();
});
// the room keeps its own colours: only the glass is tone mapped
glass.copy.material.toneMapped = false;
glass.add(pianist.human);
const shadows = [0, 1].map(() => [0, 1, 2, 3, 4].map(() => contact(1.24, 2.4, 0.5)));
// seen from the hall, the keys are a little darker under a whole hand too
const shades = [0, 1].map(() => contact(8.4, 3.6, 0.42));
scene.updateMatrixWorld(true);
const XY = (n) => keys.get(n).x;
let score = [],
  song = 0;
function compose() {
  player.setSong(song);
  score = player.score;
  room.page(score, $("song").options[song].textContent, song === 1);
}
compose();
let ac,
  bus,
  meter,
  peak = 0,
  playing = false,
  manual = false,
  pedal = false,
  pos = 0,
  bpm = 88,
  transport,
  loading;
const voices = new Set(),
  samples = new Map(),
  touches = new Map(),
  pressed = new Map(),
  values = new Float32Array(1024);
function sound() {
  if (!ac) {
    ac = openAudio();
    attachRenderer(renderer, attachThree);
    bus = ac.createDynamicsCompressor();
    meter = ac.createAnalyser();
    bus.connect(meter).connect(ac.destination);
    const d = ac.createDelay(),
      g = ac.createGain();
    d.delayTime.value = 0.116;
    g.gain.value = 0.105;
    bus.connect(d).connect(g).connect(meter);
    // Two score steps to a beat. Queue ahead of the longest expected UI frame, including shader warmup.
    transport = new Clock({ context: ac, bpm, lookAhead: 2.5, lateTolerance: 0.09 });
    transport.attach({ schedule });
  }
  if (ac.state === "suspended") ac.resume();
}
function sampleKey(n) {
  return clamp(3 * Math.round(n / 3), 33, 93);
}
async function preload() {
  sound();
  if (loading) return loading;
  return (loading = Promise.all(
    Array.from({ length: 21 }, async (_, i) => {
      let n = i * 3 + 33;
      try {
        samples.set(n, await loadAudioBuffer(ac, "./samples/" + n + ".mp3"));
      } catch {}
    }),
  ));
}
function strike(n, vol, t, duration = 5.5) {
  attacks++;
  let k = sampleKey(n),
    buf = samples.get(k),
    g = ac.createGain(),
    pan = ac.createStereoPanner();
  pan.pan.value = clamp(XY(n) / 20, -0.7, 0.7);
  g.connect(pan).connect(bus);
  const rec = { n, g, t };
  voices.add(rec);
  function attach(s) {
    rec.source = s;
    s.connect(g);
    s.onended = () => forget(rec);
    s.start(t);
    s.stop(t + Math.min(6, duration + 0.82));
  }
  g.gain.setValueAtTime(vol, t);
  if (buf) {
    rec.source = playSound(ac, buf, g, { when: t, pitch: n - k, velocity: 1, duration: Infinity }, { onFree: () => forget(rec) });
    rec.source.express({ gain: 0, when: t + duration, ramp: 0.36 });
    rec.source.stop(t + Math.min(6, duration + 0.82));
  } else {
    let o = ac.createOscillator();
    o.setPeriodicWave(ac.createPeriodicWave(new Float32Array(8), Float32Array.from([0, 1, 0.5, 0.22, 0.16, 0.09, 0.04, 0.01])));
    o.frequency.value = 440 * 2 ** ((n - 69) / 12);
    g.gain.setValueAtTime(vol * 0.29, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + Math.min(duration, 3.5));
    attach(o);
  }
  if (!buf) g.gain.setTargetAtTime(0, t + duration, 0.092);
  return rec;
}
function forget(rec) {
  voices.delete(rec);
  rec.done?.();
}
function release(v, force = false) {
  if (!v || !ac) return;
  if (pedal && !force) {
    v.held = true;
    return;
  }
  const t = ac.currentTime;
  if (v.t > t) {
    v.source.stop(t);
    v.g.disconnect();
    forget(v);
    return;
  }
  if (v.source.express) {
    v.source.express({ gain: 0, when: t, ramp: force ? 0.04 : 0.27 });
    v.source.stop(t + (force ? 0.04 : 0.27));
    return;
  }
  v.g.gain.cancelScheduledValues(t);
  v.g.gain.setTargetAtTime(0, t, force ? 0.014 : 0.08);
}
function hush() {
  for (let v of voices) release(v, true);
  pressed.clear();
  touches.clear();
}
function schedule(window, timing) {
  for (const a of score) {
    const beat = a.start / 2;
    if (beat >= window.beat.end) break;
    if (beat < window.beat.start) continue;
    const when = Math.max(timing.beatToTime(beat), ac.currentTime),
      rec = strike(a.n, a.vol, when, pedal ? 4.5 : ((a.len + 0.26) * 30) / bpm);
    rec.held = pedal;
    // The clock takes a queued note back when the song moves, stops or is queued again.
    window.own({ cancel: () => release(rec, true), onEnded: (done) => (rec.done = done) }, when);
  }
}
// where the piece was started from: until the listener hears the first note the picture waits there
let startAt = 0;
function restart(p) {
  unhold();
  hush();
  pos = startAt = p;
  if (!playing) return;
  transport.start(ac.currentTime + 0.1, p / 2);
  transport.refresh();
}
function stop() {
  playing = false;
  transport?.stop();
  hush();
  $("play").textContent = "▶ Play";
}
/** Back from a held picture to the living one. */
function unhold() {
  if (held === null && !film) return;
  held = film = null;
  dress();
  resize();
}
let request = 0;
async function run() {
  unhold();
  if (playing) {
    request++;
    stop();
    return;
  }
  const token = ++request;
  manual = false;
  ui();
  $("msg").textContent = "Loading piano…";
  await preload();
  if (token !== request) return;
  playing = true;
  restart(pos >= 127.95 ? 0 : pos);
  $("play").textContent = "Ⅱ Pause";
  ui();
}
function ui() {
  $("own").classList.toggle("on", manual);
  $("msg").textContent = manual
    ? "Glide over the keys or play with A S D F G H J K. Hold Space for sustain."
    : playing
      ? "Watch the hands. Choose Free play to take over."
      : "Press Play for a duet or tap the keys to play.";
}
$("play").onclick = run;
$("back").onclick = () => {
  if (manual) {
    manual = false;
    ui();
  }
  restart(0);
};
$("pos").oninput = (e) => {
  manual = false;
  ui();
  restart(+e.target.value);
};
$("speed").oninput = (e) => {
  const before = 30 / bpm;
  bpm = +e.target.value;
  // (he breathes on evenly: his time is not the piece's)
  idle += pos * (before - 30 / bpm);
  $("bpm").value = bpm + " BPM";
  if (!transport) return;
  transport.bpm.value = bpm;
  transport.refresh();
};
$("song").onchange = (e) => {
  song = e.target.selectedIndex;
  manual = false;
  compose();
  restart(0);
  ui();
};
function setView(i) {
  held = film = null;
  view = i;
  $("view").textContent = VIEWS[view];
  dress();
  resize();
}
/** Whether the whole man and his piano are shown. */
const whole = () => !!film || (VIEWS[view] === "Pianist" && !inside);
/** In the close views only his arms are drawn, so that nothing stands between them and the keys. */
function dress() {
  const all = whole();
  room.group.visible = all;
  backdrop.glow.value = +all;
  pianist.close(!all);
  for (const shoe of pianist.shoes) shoe.visible = visible && all;
  for (const [part, mesh] of Object.entries(pianist.human.meshes)) mesh.visible = visible && (all || part === "skin");
}
$("view").onclick = () => setView((view + 1) % VIEWS.length);
$("hands").onclick = (e) => {
  visible = !visible;
  e.target.classList.toggle("on", visible);
  dress();
  dirty = 8;
};
$("only").onclick = () => {
  document.body.classList.toggle("clean");
  $("only").blur();
};
function setPedal(v) {
  if (v === pedal) return;
  pedal = v;
  $("pedal").classList.toggle("on", v);
  if (!ac) return;
  const now = ac.currentTime;
  for (const rec of voices) {
    if (!v && rec.held && rec.t <= now) release(rec, true);
  }
  // Queue the notes ahead again: the pedal changes how long they ring.
  if (playing) transport.refresh();
}
$("pedal").onclick = () => setPedal(!pedal);
function free() {
  unhold();
  request++;
  if (!manual) {
    stop();
    manual = true;
    ui();
  }
  preload();
}
$("own").onclick = free;
const ray = new T.Raycaster();
function pick(e) {
  const r = canvas.getBoundingClientRect();
  if (inside && e.clientY - r.top < r.height * 0.38) return;
  ray.setFromCamera(new T.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - (2 * (e.clientY - r.top)) / r.height), cam);
  return ray.intersectObjects(hitboxes, false)[0]?.object.userData.n;
}
function playKey(id, n) {
  if (touches.get(id) === n) return;
  lift(id);
  if (!n) return;
  free();
  touches.set(id, n);
  if (!pressed.has(n)) pressed.set(n, strike(n, 0.82, ac.currentTime));
}
function lift(id) {
  const n = touches.get(id);
  touches.delete(id);
  if (n && ![...touches.values()].includes(n)) {
    release(pressed.get(n));
    pressed.delete(n);
  }
}
canvas.onpointerdown = (e) => {
  canvas.setPointerCapture(e.pointerId);
  playKey(e.pointerId, pick(e));
};
canvas.onpointermove = (e) => {
  if (canvas.hasPointerCapture(e.pointerId)) playKey(e.pointerId, pick(e));
};
canvas.onlostpointercapture = (e) => lift(e.pointerId);
// The touch keyboard shares the same voice and sustain handling as the 3D keys.
const keyboard = $("touchKeys");
const touchKeys = new Map();
let natural = 0;
for (let n = 60; n <= 72; n++) {
  const key = document.createElement("button");
  const note = name(n);
  key.dataset.note = String(n);
  key.setAttribute("aria-label", note);
  if (note.includes("♯")) {
    key.className = "sharp";
    key.style.left = natural * 12.5 + "%";
  } else {
    natural++;
    key.textContent = note;
  }
  key.onclick = (e) => {
    if (e.detail === 0) {
      playKey("virtual", n);
      setTimeout(() => lift("virtual"), 220);
    }
  };
  keyboard.append(key);
  touchKeys.set(n, key);
}
function glide(e) {
  const note = document.elementFromPoint(e.clientX, e.clientY)?.dataset.note;
  playKey(e.pointerId, Number(note));
}
keyboard.onpointerdown = (e) => {
  e.preventDefault();
  keyboard.setPointerCapture(e.pointerId);
  glide(e);
};
keyboard.onpointermove = (e) => {
  if (keyboard.hasPointerCapture(e.pointerId)) glide(e);
};
keyboard.onlostpointercapture = (e) => lift(e.pointerId);
const letters = "awsedftgyhujkolp;";
window.onkeydown = (e) => {
  if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.key === "Escape") document.body.classList.remove("clean");
  if (e.code === "Space" && manual) {
    e.preventDefault();
    setPedal(true);
  }
  let i = letters.indexOf(e.key.toLowerCase());
  if (i >= 0) playKey(e.code || e.key, 60 + i);
};
window.onkeyup = (e) => {
  if (e.code === "Space" && manual) setPedal(false);
  lift(e.code || e.key);
};
window.onblur = () => {
  if (manual) {
    setPedal(false);
    hush();
  }
};
let frameTime = 0,
  lastState = "";
// Project a shallow cutaway onto the same back rail as the visible keys.
$("inside").onclick = () => {
  inside = !inside;
  if (inside && view < 2) setView(2);
  dress();
  $("inside").classList.toggle("on", inside);
  document.body.classList.toggle("inside", inside);
  $("inside").setAttribute("aria-pressed", inside);
  $("info").hidden = inside;
  resize();
};
function mechanism(dt, down) {
  const g = display,
    w = canvas.width,
    h = canvas.height * 0.38;
  const at = (x) => ((1 + piano.localToWorld(new T.Vector3(x, 0, -3.6)).project(cam).x) * w) / 2;
  const size = at(1) - at(0);
  g.save();
  g.scale(1, h / 200);
  function bar(x, y, width, height, ...colors) {
    const mat = g.createLinearGradient(x, y, x, y + height);
    colors.forEach((z, i) => mat.addColorStop(i / (colors.length - 1), z));
    g.fillStyle = mat;
    g.fillRect(x, y, width, height);
  }
  function rail(y, height) {
    bar(0, y, w, height, "#130c06", "#edc582", "#965f32", "#442717", "#150d08");
  }
  function pin(x, y, d) {
    g.fillStyle = "#23150b";
    g.beginPath();
    g.ellipse(x, y, d, d * 1.3, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = "#edc37b";
    g.fillRect(x - d * 0.7, y - d * 0.88, d, 0.96 * d);
  }
  bar(0, 0, w, 200, "#27150d", "#ac7740", "#34210c", "#160a0a", "#432520", "#090604");
  rail(0, 11);
  bar(0, 50, w, 26, "#624126", "#f5deb0", "#a38257");
  bar(0, 143, w, 8, "#4e0814", "#ba2035", "#460819");
  for (const [n, k] of keys) {
    const x = at(k.x),
      hit = down.has(n);
    // a held picture has no past
    if (!dt) k.wasDown = true;
    if (!dt) k.rebound = k.ring = 0;
    if (hit && !k.wasDown) k.rebound = 1;
    k.wasDown = hit;
    k.rebound = (k.rebound || 0) * Math.exp(-dt * 9);
    k.ring = hit ? 1 : (k.ring || 0) * Math.exp(-dt * (pedal || n > 88 ? 1 : 24));
    if (x < -size || x > w + size) continue;
    const d = size * 0.47;
    g.save();
    g.translate(x, 0);
    for (let j = -1; j <= 1; j++) {
      const y = 18 + (j + 1) * 7 + 6 * Math.sin(n * 0.24);
      const a = j * d * 0.25;
      g.strokeStyle = k.ring > 0.15 ? "#fff3b1" : "#b5864d";
      g.lineWidth = 0.8;
      g.beginPath();
      g.moveTo(a - 4, y);
      g.lineTo(a, 120);
      g.stroke();
      pin(a - 4, y, Math.min(2, d * 0.19));
    }
    if (k.ring > 0.02) {
      g.globalAlpha = k.ring * 0.44;
      g.fillStyle = n < 60 ? "#ffa83a" : "#bbe4ff";
      g.fillRect(-d * 0.5, 47, d, 145);
      g.globalAlpha = 1;
    }
    if (n <= 88) {
      const y = 54 - 10 * (pedal ? 1 : k.d);
      bar(-d * 0.46, y, d * 0.92, 15, "#331510", "#140e0d", "#8c2022");
    }
    const y = 84 - 20 * k.rebound;
    bar(-d * 0.17, y, d * 0.34, 102 - y, "#fde1ab", "#633315", "#ae6832");
    bar(-d * 0.49, y - 7, d * 0.98, 26, "#744722", "#fef2d4", "#d3ac78", "#704321");
    g.fillStyle = "#3d211690";
    g.fillRect(-d * 0.49, y - 6, d * 0.12, 25);
    const v = 123 - k.d * 8;
    bar(-d * 0.37, v, d * 0.74, 18, "#d4a95f", "#754322", "#1b110d");
    bar(-d * 0.27, v + 19, d * 0.54, 32, "#e2b880", "#5b3420", "#d6a977");
    g.fillStyle = "#bc2636";
    g.fillRect(-d * 0.36, v + 22, d * 0.72, 5);
    pin(0, v + 10, Math.min(2.4, d * 0.19));
    bar(-d * 0.46, 177 - k.d * 7, d * 0.92, 11, "#f2c37f", "#572f1b");
    g.restore();
  }
  rail(42, 7);
  rail(106, 12);
  rail(189, 11);
  for (const x of [w * 0.26, w * 0.69]) {
    bar(x - 5, 10, 10, 96, "#2a160b", "#c09356", "#3d2013");
    bar(x - 6, 118, 12, 70, "#181413", "#413326", "#19110d");
    pin(x, 112, 3);
  }
  g.restore();
}
// ---------- the person, from the song or from the keys that are held ----------
let idle = 0,
  clock = 0,
  touched = -9,
  report = { contacts: [] };
/** How far each key is down. */
const levels = new Map();

/** Poses the piano and the pianist. `dt` 0 draws an instant of the piece on its own. */
function pose(t, dt) {
  const free = manual && held === null,
    sec = 30 / bpm;
  const now = player.pose({
    t,
    dt,
    bpm,
    free,
    pressed,
    down: levels,
    pedal,
    life: held !== null || !dt ? t * sec : free ? clock : t * sec + idle,
    clock,
    touched,
    visible,
  });
  for (const [n, k] of keys) {
    k.d = now.depths.get(n) ?? 0;
    k.group.rotation.x = 0.037 * k.d;
    k.material.emissive.setHex(n < 60 ? 0xff8736 : 0x4098fe);
    k.material.emissiveIntensity = k.d * (k.black ? 0.17 : 0.083);
  }
  now.hands.forEach((hand, h) => {
    shades[h].visible = visible && whole();
    shades[h].position.set(hand.place / U, 0.02, 1.55);
    hand.fingers.forEach((p, f) => {
      const sh = shadows[h][f];
      sh.visible = visible;
      sh.position.set(p.x / U, 0.022, p.z / U);
      sh.material.opacity = (whole() ? 0.55 : 0.4) + 0.38 * p.contact;
    });
  });
  room.pedal(now.foot);
  if (now.report) report = now.report;
}
/** The keys that are down at this moment of the piece, or under the player's hands. */
function sounding() {
  return manual ? new Set(pressed.keys()) : new Set(score.filter((a) => a.start <= pos && pos < a.start + a.len).map((a) => a.n));
}
function draw(dt = 0) {
  glass.render();
  present();
  if (inside && !film && !recovering && !gl.isContextLost()) mechanism(dt, sounding());
}
function frame(ms) {
  const dt = Math.min(0.1, (ms - frameTime) * 0.001);
  frameTime = ms;
  requestAnimationFrame(frame);
  if (playing) {
    // what the listener hears, not what the audio clock has already sent on its way
    pos = Math.max(startAt, transport.timeline.timeToBeat(heard()) * 2);
    if (pos >= END) {
      pos = END;
      stop();
    }
  }
  const state = [pos, manual, visible, view, inside, song, pedal, held, ...pressed.keys()].join(",");
  if (state !== lastState) {
    lastState = state;
    dirty = 15;
  }
  // the pianist breathes, so he is drawn all the time; the keyboard alone only when something changes
  if (recovering || gl.isContextLost() || !width || !height || (dirty <= 0 && !playing && !visible)) return;
  if (held !== null && dirty <= 0) return;
  dirty--;
  const down = sounding();
  for (const [n, button] of touchKeys) button.classList.toggle("down", down.has(n));
  if (held === null) {
    clock += dt;
    if (!playing) idle += dt;
    if (pressed.size) touched = clock;
    pose(pos, dt);
  } else pose(held, 0);
  $("pos").value = pos;
  $("bar").textContent = String(Math.min(16, Math.floor(pos / 8) + 1)).padStart(2, "0") + " / 16";
  $("notes").textContent = [...down].map(name).join(" ") || "—";
  $("info").textContent = manual
    ? "Free play"
    : (samples.size && samples.size < 21 ? "Synth fallback · " : "") + $("song").selectedOptions[0].textContent;
  if (meter) {
    meter.getFloatTimeDomainData(values);
    for (let a of values) peak = Math.max(peak, Math.abs(a));
  }
  draw(held === null ? dt : 0);
}
/** For a film: any instant of a piece from any camera, and where the piece is while it plays. */
window.people = {
  ready: true,
  views: VIEWS.slice(),
  get pieces() {
    return [...$("song").options].map((o) => ({ title: o.textContent, seconds: (END * 30) / bpm }));
  },
  show(name) {
    held = film = null;
    if (inside) $("inside").click();
    setView(Math.max(0, VIEWS.indexOf(name)));
    pose(pos, 0);
    draw();
  },
  /** Draws that instant of a piece, in the shown view or from `camera` ({ from, to, fov }, metres of the room), and holds it. */
  at(seconds, camera, piece = 0) {
    if (playing) run();
    if (manual || song !== piece) {
      manual = false;
      song = piece;
      $("song").selectedIndex = piece;
      compose();
      ui();
    }
    held = pos = Math.max(0, Math.min(END, (seconds * bpm) / 30));
    film = camera ? { fov: 30, ...camera } : null;
    lastState = "";
    dress();
    resize();
    pose(held, 0);
    for (const [n, button] of touchKeys) button.classList.toggle("down", sounding().has(n));
    draw();
    return { contacts: report.contacts.slice() };
  },
  release() {
    unhold();
    lastState = "";
  },
  /** The second of the piece that belongs to the audio-context time `context`, while it plays. */
  song() {
    if (!playing || !transport) return null;
    const context = ac.currentTime;
    return { seconds: (transport.timeline.timeToBeat(context) * 60) / bpm, context };
  },
};
if (import.meta.env.DEV)
  window.people.probe = { player, pianist, keys, piano, cam, draw, pose: (s) => pose((s * bpm) / 30, 0), report: () => report };
window.pianoStatus = () => ({ pos, playing, manual, visible, peak, losses, attacks, samples: samples.size, notes: $("notes").textContent });
dress();
setView(0);
ui();
$("play").disabled = false;
requestAnimationFrame(frame);
