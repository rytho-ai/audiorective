import { scratch } from "./scratch.js";
import { library } from "./library.js";
import { effects } from "./fx.js";
import { paintDrops } from "./boot";
import { t } from "./i18n";

import { AudioEngine, loadAudioBuffer } from "@audiorective/core";
import { LivePlayer } from "@audiorective/player";
const { stage } = await (document.createElement("canvas").getContext("webgl2") ? import("./stage") : import("./flat"));
const $ = (s) => document.querySelector(s),
  canvas = $("canvas"),
  view = stage(canvas);
const play = $("#play"),
  seek = $("#seek"),
  hint = $("#hint"),
  file = $("input[type=file]");
// Name, liquid color, fallback hue, spring speed, damping and flow speed.
const materials = [
  ["Water", "#45dfff", 193, 1, 2.8, 1],
  ["Honey", "#ffb22f", 36, 0.42, 4.2, 0.48],
  ["Mercury", "#dbe7f6", 213, 1.65, 3.7, 1.3],
  ["Lava", "#ff5635", 12, 0.62, 2.4, 0.73],
  ["Plasma", "#c584ff", 277, 1.27, 1.65, 1.52],
];
let m;
materials.forEach((a, i) => {
  const b = document.createElement("button");
  b.disabled = true;
  b.innerHTML =
    '<i data-id="' + i + '" style="--c:' + a[1] + '"></i>' + a[0] + "<small>" + ["Clean", "Wobble", "Metallic", "Crunch", "Echo"][i] + "</small>";
  $("nav").append(b);
  b.onclick = () => {
    fx.choose(i);
    m = a;
    document.body.style.setProperty("--wash", a[1] + "24");
    document.body.style.setProperty("--ink", a[1]);
    for (const el of $("nav").children) el.setAttribute("aria-pressed", el === b);
    if (buffer) hint.textContent = guide;
  };
});
paintDrops();
const guide = "Hold to stop · Scratch sideways · Pull up or down";
const engine = new AudioEngine(),
  ctx = engine.context;
const player = engine.register(new LivePlayer(ctx, { keylock: false }));
const jog = scratch(player, canvas, engine);
const fx = await effects(ctx, (n) => engine.register(n)).catch((error) => {
  hint.textContent = "Audio unavailable. Open over HTTPS or localhost.";
  throw error;
});
player.connect(fx.bus);
fx.master.connect(ctx.destination);
window.addEventListener("pagehide", (e) => {
  if (!e.persisted) engine.dispose();
});
$("#vol").oninput = (e) => fx.master.params.gain.setTargetAtTime(+e.target.value, ctx.currentTime, 0.02);
let buffer,
  rate = 1,
  wave = [],
  loading = 0;
for (const b of $("nav").children) b.disabled = false;
$("nav button").click();
const clock = (s) => Math.floor(s / 60) + ":" + String(Math.floor(s % 60)).padStart(2, "0");
function icon() {
  play.setAttribute("aria-label", player.cells.playing.value ? "Pause" : "Play");
  play.innerHTML = '<svg viewBox="0 0 20 20"><path d="' + (player.cells.playing.value ? "M4 2h4v16H4zM12 2h4v16h-4z" : "M5 2v16l13-8z") + '"/></svg>';
}
icon();
function stop() {
  player.pause();
  icon();
}
async function start() {
  if (!buffer) return;
  await engine.resume();
  player.params.rate.value = rate;
  player.play();
  icon();
}
play.onclick = () => (player.cells.playing.value ? stop() : start());
seek.oninput = () => {
  if (buffer) player.seek(+seek.value * player.duration);
};
document.onkeydown = (e) => {
  if (!document.querySelector("dialog[open]") && e.code === "Space" && !e.repeat && e.target.tagName !== "BUTTON") {
    e.preventDefault();
    play.click();
  }
};
async function load(data, name, filename, cue = 0) {
  const id = ++loading;
  hint.style.opacity = 1;
  hint.textContent = "Loading audio…";
  try {
    const [audio] = await Promise.all([data, player.ready]);
    if (id !== loading) return;
    const pcm = audio.getChannelData(0),
      peaks = [];
    for (let i = 0; i < 1800; i++) {
      let sum = 0,
        n = 0;
      for (let j = Math.floor((i * pcm.length) / 1800); j < ((i + 1) * pcm.length) / 1800; j += 4) {
        sum += pcm[j] ** 2;
        n++;
      }
      peaks.push(Math.sqrt(sum / n));
    }
    const max = Math.max(0.001, ...peaks);
    wave = peaks.map((v) => v / max);
    const resume = player.cells.playing.value;
    release(true);
    stop();
    await player.load(audio);
    if (id !== loading) return;
    player.setLoop({ start: 0, end: audio.duration });
    if (cue > 0 && cue < audio.duration) player.seek(cue);
    buffer = audio;
    play.disabled = false;
    catalog.mark(filename);
    if (resume) await start();
    $("#track").textContent = name;
    $("#end").textContent = clock(audio.duration);
    hint.textContent = guide;
  } catch {
    if (id === loading) hint.textContent = "Could not load audio. Try another track.";
  }
}
const select = ({ file, title, cue }) => load(loadAudioBuffer(ctx, file), title, file, cue);
const catalog = await library(select, file);
select(catalog.initial);
function openLocalSong(song) {
  if (!song) return;
  load(
    song.arrayBuffer().then((bytes) => ctx.decodeAudioData(bytes)),
    song.name.replace(/\.[^.]*$/, ""),
  );
}
file.onchange = () => {
  openLocalSong(file.files[0]);
  file.value = "";
};
window.addEventListener("dragover", (event) => {
  if (event.dataTransfer.types.includes("Files")) event.preventDefault();
});
window.addEventListener("drop", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  const song = event.dataTransfer.files[0];
  if (!song) return;
  document.querySelector("dialog[open]")?.close();
  openLocalSong(song);
});
const N = 96,
  arr = () => new Float64Array(N + 1),
  y = arr(),
  v = arr(),
  water = arr(),
  speed = arr();
let slide = 0,
  W,
  H,
  L,
  D,
  R,
  hand = null,
  activeIndex = 48,
  power = 0;
function resize() {
  W = canvas.clientWidth;
  H = canvas.clientHeight;
  const dpr = Math.min(2, devicePixelRatio);
  view.resize(W, H, dpr, document.documentElement.dataset.style);
  L = Math.min(W * 0.145, Math.max(70, W * 0.113));
  D = W - 2 * L;
  R = Math.min(H * 0.15, Math.max(23, W * 0.049));
}
const styles = [...document.querySelectorAll("[data-view]")];
const storageKey = "audiorective.pluck.style";
function selectStyle(style) {
  document.documentElement.dataset.style = style;
  for (const b of styles) b.setAttribute("aria-pressed", String(b.dataset.view === style));
  resize();
}
for (const b of styles)
  b.onclick = () => {
    selectStyle(b.dataset.view);
    try {
      localStorage.setItem(storageKey, b.dataset.view);
    } catch {
      /* Storage may be disabled. */
    }
  };
let initial = "pixel";
try {
  initial = localStorage.getItem(storageKey) || initial;
} catch {
  /* Use the default. */
}
if (new URLSearchParams(location.search).has("pure")) initial = "pure";
selectStyle(styles.some((b) => b.dataset.view === initial) ? initial : "pixel");
new ResizeObserver(resize).observe(canvas);
const clamp = (x, l, h) => Math.max(l, Math.min(h, x));
function drag(e) {
  const box = canvas.getBoundingClientRect();
  const idx = clamp(Math.round(((e.clientX - box.left - L) / D) * N), 6, N - 6);
  const height = clamp(e.clientY - box.top - H / 2, -H * 0.47 + R, H * 0.47 - R);
  if (!hand) {
    if (!buffer || !e.isPrimary || e.button !== 0) return;
    if (Math.abs(height - y[idx]) > R + 24) return;
    canvas.setPointerCapture(e.pointerId);
    activeIndex = idx;
    hand = { id: e.pointerId, idx, offset: height - y[idx] };
    jog.begin(e, D);
  }
  if (hand.id !== e.pointerId) return;
  hand.target = clamp(height - hand.offset, -H * 0.47 + R, H * 0.47 - R);
  jog.move(e, hand);
}
canvas.onpointerdown = drag;
canvas.onpointermove = (e) => {
  if (hand) drag(e);
};
function release(cancel) {
  if (!hand) return;
  hand = null;
  jog.end(cancel);
  icon();
}
canvas.onpointerup = (e) => {
  if (hand?.id === e.pointerId) release(false);
};
canvas.onpointercancel = canvas.onlostpointercapture = (e) => {
  if (hand?.id === e.pointerId) release(true);
};
window.addEventListener("blur", () => release(true));
document.addEventListener("visibilitychange", () => {
  if (document.hidden) release(true);
});
function physics(dt) {
  const k = m[3],
    d = m[4],
    fluid = m[5];
  for (let i = 1; i < N; i++) {
    const spring = (y[i - 1] + y[i + 1] - 2 * y[i]) * 18500 - 32 * y[i];
    v[i] += (spring * k * k - v[i] * (d + (hand ? 7 : 0))) * dt;
    const pull = (water[i - 1] + water[i + 1] - 2 * water[i]) * 3200 - 62 * water[i];
    speed[i] += (pull * fluid * fluid - speed[i] * (d + 1) - v[i] * 1.7) * dt;
  }
  for (let i = 1; i < N; i++) {
    y[i] += v[i] * dt;
    water[i] += speed[i] * dt;
    if (hand) {
      const weight = Math.exp(-(((i - hand.idx) / 4) ** 2));
      y[i] += (hand.target - y[i]) * weight * 0.28;
      v[i] *= 1 - weight * 0.5;
    }
  }
}
const mix = (a, u) => {
  const j = clamp(u, 0, 0.999999) * N,
    i = Math.floor(j);
  return a[i] + (a[i + 1] - a[i]) * (j - i);
};
let prev = performance.now(),
  acc = 0;
function frame(ms) {
  acc += Math.min(0.25, (ms - prev) / 1000);
  prev = ms;
  while (acc >= 1 / 240) {
    physics(1 / 240);
    acc -= 1 / 240;
  }
  const position = player.positionAt();
  power = power * 0.65 + 0.35 * Math.min(1, 2 * 10 ** (fx.master.cells.level.value / 20));
  rate = 1 - 0.46 * Math.tanh((y[activeIndex] * 0.72 + mix(y, 0.5) * 0.28) / (H * 0.2));
  const motion = jog.tick(ms, hand, rate, D);
  slide = motion.slide;
  if (player.cells.playing.value && !player.cells.scrubbing.value) player.params.rate.setTargetAtTime(rate, ctx.currentTime, 0.014);
  if (buffer && hint.textContent === t(guide)) hint.style.opacity = hand ? 0 : 1;
  const p = buffer ? position / buffer.duration : 0;
  seek.value = p;
  $("#now").textContent = clock(position);
  $("#rate").textContent =
    motion.speed === 0 ? "Paused" : (motion.speed < 0 ? "◀ " : motion.mode === "scratch" ? "▶ " : "") + Math.abs(motion.speed).toFixed(2) + " ×";
  view.draw({
    style: document.documentElement.dataset.style,
    t: ms / 1000,
    p,
    W,
    H,
    D,
    L,
    R,
    m,
    power,
    wave,
    y,
    water,
    mix,
    hand,
    id: materials.indexOf(m),
    playing: !!player.cells.playing.value,
    rate,
    slide,
  });
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
