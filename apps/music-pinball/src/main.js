import { t as translateLabel } from "./i18n";
import { openAudio } from "./audio.js";
import { playSound, timeMapOf } from "@audiorective/core";
import { Clock } from "@audiorective/clock";
// Light the machined parts once in Three.js, then composite at physics coordinates.
const parts = {};
async function polish() {
  const [B, data] = await Promise.all([import("three"), fetch("movement.mesh").then((r) => r.json())]);
  const scene = new B.Scene(),
    cam = new B.OrthographicCamera(-1.2, 1.2, 1.2, -1.2, 0.01, 20);
  cam.position.set(0, -0.82, 6);
  cam.lookAt(0, 0, 0);
  const renderer = new B.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setSize(240, 240, false);
  const env = document.createElement("canvas");
  env.width = 1024;
  env.height = 512;
  const ctx = env.getContext("2d");
  ctx.fillStyle = "#241811";
  ctx.fillRect(0, 0, 1024, 512);
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = ["#fff2d6", "#9b7855", "#ffdfa0", "#fff"][i % 4];
    ctx.fillRect(i * 85, 60, 10 + ((i * 37) % 66), 230 + (i % 3) * 43);
  }
  ctx.fillStyle = "#ffffee";
  ctx.fillRect(0, 38, 1024, 84);
  scene.environment = new B.CanvasTexture(env);
  scene.environment.mapping = B.EquirectangularReflectionMapping;
  const key = new B.DirectionalLight(0xffe5bd, 3);
  key.position.set(-2, 3, 4);
  scene.add(key);
  for (const name of ["chime", "wheel", "ball"]) {
    const g = name === "ball" ? new B.SphereGeometry(1, 48, 32) : new B.BufferGeometry();
    if (data[name]) {
      g.setAttribute("position", new B.Float32BufferAttribute(data[name].p, 3));
      g.setIndex(data[name].i);
      g.computeVertexNormals();
    }
    const m = new B.MeshStandardMaterial({
      color: name === "ball" ? 0xd9efff : 0xe8ab54,
      roughness: name === "ball" ? 0.11 : 0.25,
      metalness: 0.88,
      envMapIntensity: 1.64,
    });
    const mesh = new B.Mesh(g, m);
    scene.add(mesh);
    renderer.render(scene, cam);
    const tile = document.createElement("canvas");
    tile.width = tile.height = 240;
    tile.getContext("2d").drawImage(renderer.domElement, 0, 0);
    parts[name] = tile;
    scene.remove(mesh);
    g.dispose();
    m.dispose();
  }
  scene.environment.dispose();
  renderer.dispose();
}
polish().catch(() => {}); // The brass gradient remains playable without WebGL.
function wash(x, y, X, Y, ...colors) {
  const g = c.createLinearGradient(x, y, X, Y);
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v));
  return g;
}
function turn(x, y, a, fn) {
  c.save();
  c.translate(x, y);
  c.rotate(a);
  fn();
  c.restore();
}
function alloy(x, y, r) {
  const g = c.createConicGradient(0.22, x, y);
  ["#805028", "#f8d894", "#ac712f", "#ffeaba", "#6f391b", "#d69e53", "#805028"].forEach((v, i) => g.addColorStop(i / 6, v));
  dot(x, y, r, g, "#573319", 1);
  dot(x, y, r - 1.3, "", "#fff1b98c", 0.8);
}
function gear(x, y, r, a) {
  turn(x, y, a, () => {
    for (let i = 0; i < 6; i++) turn(0, 0, (tau * i) / 6, () => line(0, 0, 0, r * 0.89, "#bd803d", r * 0.093));
    if (parts.wheel) c.drawImage(parts.wheel, -1.2 * r, -1.2 * r, 2.4 * r, 2.4 * r);
    else dot(0, 0, r * 0.9, "", "#d1a15b", r * 0.2);
    alloy(0, 0, r * 0.28);
    dot(0, 0, r * 0.1, "#2d1a13");
  });
}
function rod(seg, r, tint) {
  const [x, y, X, Y] = seg;
  turn(x, y, Math.atan2(Y - y, X - x), () => {
    const length = Math.hypot(X - x, Y - y);
    line(2, 6, length + 2, 6, "#1a0908c9", 2 * r + 4);
    line(0, 0, length, 0, wash(0, -r, 0, r, "#76411e", "#fff1bd", tint, "#7d441b", "#f7c979"), 2 * r);
    if (r > 10) line(0, 0, length, 0, "#391715", r * 0.96);
    alloy(0, 0, r * 0.78);
    dot(0, 0, r * 0.31, "#372014");
  });
}
let bed;
function cabinet() {
  box(2, 2, 556, 696, 42, wash(0, 0, 550, 0, "#38160e", "#a96533", "#68301b", "#b9773d", "#36130b"), "#d4a364", 3);
  box(14, 13, 532, 674, 32, wash(60, 50, 485, 640, "#3e2017", "#935030", "#50261c", "#32120e"), "#26100b", 5);
  c.save();
  c.clip();
  let seed = 67;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 1800; i++) {
    const x = rng() * 558,
      y = rng() * 700;
    c.beginPath();
    c.moveTo(x, y);
    c.bezierCurveTo(x + 9, y + 85, x - 16, y + 180, x - 4, y + 280);
    paint("", i % 2 ? "#ffbd6821" : "#240d0652", rng() * 1.6);
  }
  c.restore();
  box(19, 17, 522, 666, 30, "", "#e8b66f", 1.2);
  for (const side of [-1, 1])
    for (const y of [106, 201, 292, 408, 575, 621]) {
      const x = 280 + side * 248;
      alloy(x, y, 4);
      line(x - 2, y - 2, x + 2, y + 2, "#321506", 1);
    }
  for (const r of [141, 145, 212, 219]) dot(280, 298, r, "", "#ffd68767", 1);
  for (let j = 0; j < 96; j++) turn(280, 298, (j * tau) / 96, () => line(0, 205, 0, j % 4 ? 211 : 217, "#ffdd9e9c", 1));
  for (const [x, y, r] of [
    [72, 133, 33],
    [488, 133, 33],
    [181, 440, 48],
    [253, 460, 24],
    [379, 440, 48],
    [307, 460, 24],
  ]) {
    dot(x, y, r * 1.15, "#170f0d", "#deb077", 2);
  }
  for (const seg of [...rails, [84, 64, 476, 64], [24, 122, 24, 460], [536, 122, 536, 460]]) rod(seg, 6, "#d5943d");
  for (const p of pegs) {
    dot(p.x + 3, p.y + 8, 40, "#1e0c08bc");
    dot(p.x, p.y, 42, "#391c14", "#f7c680", 1.5);
    dot(p.x, p.y, 48, "", "#ffd39599", 0.9);
  }
  box(177, 19, 206, 37, 6, "#211713", "#ebc085", 1.5);
  label("OPUS VII", 100, 39, 16, "#ffdc98");
  for (let j = 0; j < 7; j++) alloy(196 + j * 28, 658, 10);
  bed = document.createElement("canvas");
  bed.width = c.canvas.width;
  bed.height = c.canvas.height;
  bed.getContext("2d").drawImage(c.canvas, 0, 0);
}
function mechanism(now) {
  if (!bed) cabinet();
  else c.drawImage(bed, 0, 0, 560, 700);
  const spin = now * 0.28 + score * 0.0004;
  for (const [x, y, r] of [
    [72, 133, 28],
    [488, 133, 28],
    [181, 440, 42],
    [253, 460, 21],
    [379, 440, 42],
    [307, 460, 21],
  ])
    gear(x, y, r, r === 21 ? -spin * 2 : spin);
  for (let j = 0; j < 7; j++) {
    const x = 244 + j * 12,
      y = 218 - j * 6,
      Y = 411 - j * 5;
    const wave = now - pegs[j].t;
    const vib = 8 * Math.sin(wave * 76) * Math.exp(-wave * 5);
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + vib, 310, x, Y);
    paint("", wave < 0.32 ? "#fff5c4" : "#efc382", wave < 0.32 ? 3 : 1.25);
    alloy(x, y, 3);
    alloy(x, Y, 3);
    const lift = Math.max(0, 1 - wave / 0.22);
    line(x, Y + 9, x + lift * 3, Y - 3 - lift * 10, "#ad7a41", 3);
    dot(x + lift * 3, Y - 3 - lift * 10, 3.8, "#f2cd93", "#5c351c", 1);
  }
  label(String(score).padStart(6, "0"), 280, 38, 27, "#ffe2a2");
  label("BALL " + round, 460, 39, 16, "#ffdc98");
  for (const p of pegs) {
    const { x, y, i } = p,
      hit = Math.max(0, 1 - (now - p.t) / 0.44);
    turn(x, y + hit * 4, 0, () => {
      if (parts.chime) c.drawImage(parts.chime, -46, -46, 92, 92);
      else alloy(0, 0, 38);
      c.shadowColor = "#ffc154";
      c.shadowBlur = hit * 44;
      dot(0, 0, 23, p.lit ? "#ffda89" : "#143532", "#ffdfaa", 2);
      c.shadowBlur = 0;
      label(["C", "D", "E", "G", "A", "C⁺", "D⁺"][i], 0, 0, 20, p.lit ? "#402415" : "#ffe3a2");
      if (hit) dot(0, 0, 40 + 22 * (1 - hit), "", "#ffe4a7", hit * 4);
    });
    dot(196 + i * 28, 658, 6, p.lit ? "#fff097" : "#362014");
  }
  if (now - bonus < 1.8) label("MULTIBALL  +500", 280, 505, 15, "#fff4ca");
}

const $ = (id) => document.getElementById(id),
  tau = Math.PI * 2;
let ac,
  bus,
  meter,
  transport,
  peak = 0;
const period = 4;
function audio() {
  if (!ac) {
    ac = openAudio();
    bus = ac.createDynamicsCompressor();
    meter = ac.createAnalyser();
    bus.connect(meter).connect(ac.destination);
    // One beat is one pass of the loop, so a hit's place in the loop is a fraction of a beat.
    transport = new Clock({ context: ac, bpm: 60 / period, lookAhead: 0.2 });
    transport.attach({ schedule: replay });
  }
  if (ac.state === "suspended") ac.resume();
}
function tone(f, len, vol, type = "sine", end = 0, delay = 0) {
  const t = ac.currentTime + delay,
    g = ac.createGain(),
    s = ac.createOscillator();
  s.type = type;
  s.frequency.value = f;
  if (end) s.frequency.exponentialRampToValueAtTime(end, t + len * 0.65);
  s.connect(g);
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  return playSound(ac, () => ({ output: g, sources: [s], duration: len + 0.01 }), bus, { when: t, pitch: 0, velocity: 1, duration: len + 0.01 });
}
const pitches = [261.63, 293.66, 329.63, 392, 440, 523.25, 587.33];
function bell(i, speed, level = 1, delay = 0) {
  const f = pitches[i],
    v = level * Math.min(0.21, 0.075 + speed / 6000);
  return [
    tone(f, 1.45, v, "sine", 0, delay),
    tone(f * 2.003, 0.66, v * 0.44, "sine", 0, delay),
    tone(f * 3.96, 0.18, v * 0.21, "sine", 0, delay),
    tone(f * 1.004, 1.17, v * 0.35, "sine", 0, delay),
    tone(f * 6.76, 0.065, v * 0.17, "sine", 0, delay),
    tone(f / 2, 0.82, v * 0.29, "triangle", 0, delay + 0.035),
    tone(f, 0.63, v * 0.2, "sine", 0, delay + 0.24),
  ];
}
let c;
function box(x, y, w, h, r, color, stroke = "", lw = 2) {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  paint(color, stroke, lw);
}
function paint(color, stroke, lw) {
  if (color) {
    c.fillStyle = color;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = lw;
    c.stroke();
  }
}
function dot(x, y, r, color, stroke = "", lw = 2) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  paint(color, stroke, lw);
}
function line(x, y, X, Y, color, w) {
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(X, Y);
  paint("", color, w);
}
function label(t, x, y, size, color) {
  c.font = "bold " + size + "px monospace";
  c.fillStyle = color;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText(translateLabel(String(t)), x, y);
}
const cream = "#fff8df";
function point(e) {
  let a = e.target.getBoundingClientRect();
  return [((e.clientX - a.left) * e.target.width) / 2 / a.width, ((e.clientY - a.top) * e.target.height) / 2 / a.height];
}
const pegs = [
  [280, 141],
  [137, 209],
  [423, 209],
  [215, 310],
  [345, 310],
  [111, 411],
  [449, 411],
].map(([x, y], i) => ({ x, y, i, color: "#ffe39e", lit: false, t: -2 }));
const extras = [];
/** Sounds a target `delay` seconds from now and returns its core voices. */
function voice(p, speed, level = 1, delay = 0) {
  const f = pitches[p.i],
    v = level * Math.min(0.24, 0.11 + speed / 5000);
  if (p.kind === "Drum") return [tone(174, 0.28, v, "sine", 44, delay), tone(320, 0.055, v * 0.33, "triangle", 70, delay)];
  if (p.kind === "Key") return [tone(f, 0.51, v, "triangle", 0, delay), tone(f * 2, 0.12, v * 0.33, "sine", 0, delay)];
  if (p.kind === "Portal") return [tone(f / 2, 0.34, v, "sine", f * 2, delay)];
  return bell(p.i, speed, level, delay);
}
function room(x, y, skip) {
  const radius = skip && !skip.kind ? 38 : 23;
  return (
    x >= 55 + radius &&
    x <= 505 - radius &&
    y >= 74 + radius &&
    y <= 492 - radius &&
    ![...pegs, ...extras].some((p) => p !== skip && Math.hypot(x - p.x, y - p.y) < radius + (p.kind ? 23 : 38) + 9) &&
    !rails.some(([a, b, u, v]) => {
      const t = Math.min(1, Math.max(0, ((x - a) * (u - a) + (y - b) * (v - b)) / ((u - a) ** 2 + (v - b) ** 2)));
      return Math.hypot(x - a - t * (u - a), y - b - t * (v - b)) < radius + 18;
    })
  );
}
function ports() {
  return extras.filter((p) => p.kind === "Portal");
}
function customHits(b, now) {
  for (const p of extras) {
    if (p.kind === "Portal") {
      if (now < b.until || Math.hypot(b.x - p.x, b.y - p.y) > 25) continue;
      const pair = ports(),
        out = pair[pair.indexOf(p) ^ 1];
      if (!out) continue;
      b.x = out.x;
      b.y = out.y;
      b.trail = [];
      b.until = now + 0.24;
      out.t = now;
    } else if (!strike(b, p.x, p.y, 34, p.kind === "Drum" ? 225 : 95) || now - p.t < 0.065) continue;
    const speed = Math.hypot(b.vx, b.vy);
    voice(p, speed);
    capture(p, speed);
    p.t = now;
    score += 25;
  }
}
let cursor = null;
function instruments(now) {
  if (building && !held && $("part").value !== "Erase") {
    for (let y = 106; y < 470; y += 51)
      for (let x = 88; x <= 476; x += 48) {
        if (room(x, y, null)) dot(x, y, 3, "#95ffdece");
      }
    if (cursor) {
      const [x, y] = cursor,
        ok = room(x, y, null);
      dot(x, y, 23, ok ? "#96ffe638" : "#ed77552b", ok ? "#b4fff0" : "#ff8e76");
    }
  }
  const pair = ports();
  for (const p of extras) {
    const { x, y, kind, i } = p,
      hit = Math.max(0, 1 - (now - p.t) / 0.4);
    if (now - p.t > 0.4 && ac && ac.currentTime - p.echo < 0.24) dot(x, y, 30, "", "#99fff2", 3);
    const col = { Key: "#ffedd2", Drum: "#ff8664", Bell: "#ffd273", Portal: "#7debdc" }[kind];
    dot(x, y + 4, 24, "#100e0b");
    alloy(x, y, 23);
    if (kind === "Key") {
      box(x - 13, y - 21, 26, 42, 4, col);
      box(x + 4, y - 21, 8, 18, 2, "#302015");
    } else dot(x, y, 18, kind === "Portal" ? "#143338" : col, "#4c281a");
    if (kind === "Portal") {
      const n = pair.indexOf(p);
      dot(x, y, 18, "", col, 3);
      label(pair[n ^ 1] ? String.fromCharCode(65 + (n >> 1)) : "?", x, y, 17, col);
    } else label(kind === "Drum" ? "♪" : ["C", "D", "E", "G", "A", "C+", "D+"][i], x, y, 16, "#422918");
    if (hit || held === p) dot(x, y, 26 + 10 * (1 - hit), "", col, 2 + hit * 3);
  }
}
let balls = [],
  score = 0,
  round = 0,
  flips = [0, 0],
  down = [false, false],
  sparks = [],
  target = 280,
  bonus = -3;
const rails = [
  [24, 460, 110, 554],
  [536, 460, 450, 554],
  [36, 300, 62, 345],
  [524, 300, 498, 345],
  [24, 120, 82, 64],
  [536, 120, 478, 64],
];
function paddle(side) {
  const sign = side ? -1 : 1,
    x = side ? 438 : 122,
    a = 0.39 - flips[side] * 0.97;
  return [x, 564, x + sign * 124 * Math.cos(a), 564 + 124 * Math.sin(a)];
}
function spawn(x, y, vx, vy) {
  balls.push({ x, y, vx, vy, trail: [] });
}
const home = pegs.map(({ x, y }) => ({ x, y }));
const takes = [],
  inks = ["#ffcf79", "#79e6d3", "#fa9386", "#cbb7ff"];
let recording = true,
  muted = false,
  building = false,
  held = null,
  active = null,
  armed = false;
/** Seconds into the loop at a beat of the transport. */
const phase = (beat) => (beat % 1) * period;
function replay(window, timing) {
  if (muted) return;
  const { start, end } = window.beat,
    level = 0.66 / Math.sqrt(takes.length);
  // A hit sounded when it was played, so its first repeat is one pass later.
  for (const { at, i, kind, source, speed } of takes.flatMap((take) => take.notes))
    for (let pass = Math.max(1, Math.floor(start - at)); at + pass < end; pass++) {
      if (at + pass < start) continue;
      const when = Math.max(timing.beatToTime(at + pass), ac.currentTime),
        voices = voice({ i, kind }, speed, level, when - ac.currentTime),
        flash = timeMapOf(ac).atHeard(when, () => (source.echo = ac.currentTime));
      window.own(
        {
          cancel(time) {
            flash();
            voices.forEach((v) => v.stop(time));
          },
          onEnded: (done) => voices[0].playing.subscribe((playing) => playing || done()),
        },
        when,
      );
    }
}
function capture(p, speed) {
  const now = ac.currentTime;
  if (armed) {
    if (!takes.length) transport.start();
    active = { start: now, notes: [] };
    takes.push(active);
    armed = false;
  }
  if (active && now - active.start < period) {
    active.notes.push({ i: p.i, kind: p.kind, source: p, speed, at: transport.beat });
  }
}
function roll() {
  const now = ac?.currentTime || 0;
  if (active && now - active.start >= period) active = null;
  const pen = $("roll").getContext("2d");
  pen.clearRect(0, 0, 640, 180);
  for (let j = 0; j < 16; j++) {
    pen.fillStyle = j % 4 ? "#463120" : "#765333";
    pen.fillRect(57 + j * 36, 0, 2, 180);
  }
  pen.font = "bold 19px monospace";
  pen.fillStyle = "#c59565";
  for (let j = 0; j < 7; j++) pen.fillText(["C", "D", "E", "G", "A", "C+", "D+"][j], 12, 172 - 25 * j);
  takes.forEach((take, n) => {
    for (const note of take.notes) {
      pen.fillStyle = inks[n % 4];
      pen.globalAlpha = muted ? 0.38 : 1;
      pen.fillRect(57 + phase(note.at) * 144, 156 - note.i * 25, Math.min(32, 9 + note.speed * 0.025), 14);
    }
  });
  pen.globalAlpha = 1;
  if (takes.length) {
    pen.fillStyle = active ? "#ff7960" : "#fffbe4";
    const heard = Math.max(0, transport.timeline.timeToBeat(timeMapOf(ac).heard));
    pen.fillRect(57 + 144 * phase(heard), 0, 3, 180);
  }
  const text = building
    ? ports().length % 2
      ? "Place a second portal"
      : "Tap an open spot"
    : armed
      ? "Waiting for a hit"
      : active
        ? "Recording take " + takes.length
        : takes.length
          ? takes.length + " take" + (takes.length > 1 ? "s" : "") + " · " + (muted ? "Muted" : "Looping")
          : recording
            ? "Ready to record"
            : "Free play";
  if ($("state").textContent !== text) $("state").textContent = text;
  $("undo").hidden = $("muteLoop").hidden = !takes.length;
  $("build").disabled = !!balls.length;
}
$("record").onclick = () => {
  recording = !recording;
  if (!recording) {
    armed = false;
    active = null;
  } else if (balls.length) armed = true;
  $("record").classList.toggle("on", recording);
  $("record").textContent = recording ? "Record on" : "Record off";
};
$("undo").onclick = () => {
  takes.pop();
  transport.refresh();
  active = null;
  armed = false;
  if (!takes.length && muted) $("muteLoop").click();
};
$("muteLoop").onclick = () => {
  muted = !muted;
  transport?.refresh();
  $("muteLoop").textContent = muted ? "Unmute" : "Mute loop";
  $("muteLoop").classList.toggle("on", muted);
};
function build(on) {
  building = on;
  held = null;
  $("reset").hidden = $("part").hidden = !on;
  $("build").classList.toggle("on", on);
  $("build").textContent = on ? "Done" : "Edit board";
  $("hint").textContent = on
    ? "Choose a part and tap a mint dot. Drag to move. Higher placement plays higher notes. Pair portals. Erase removes added parts."
    : instructions;
}
const instructions = $("hint").textContent;
$("build").onclick = () => build(!building);
function launch() {
  if (balls.length) return;
  audio();
  round++;
  build(false);
  armed = recording;
  active = null;
  spawn(280, 510, (target - 280) * 1.45 + (target === 280 ? 65 : 0), -945);
  tone(90, 0.19, 0.22, "sine", 520);
  $("build").disabled = true;
  $("launch").textContent = "Return ball";
}
$("launch").onclick = () => {
  if (!balls.length) return launch();
  balls = [];
  active = null;
  ready();
};
$("reset").onclick = () => {
  extras.length = 0;
  build(false);
  takes.length = 0;
  transport?.stop();
  active = null;
  armed = false;
  if (muted) $("muteLoop").click();
  if (!recording) $("record").click();
  armed = false;
  pegs.forEach((p, i) => Object.assign(p, home[i], { echo: -5 }));
  bed = null;
  balls = [];
  sparks = [];
  score = round = 0;
  bonus = -3;
  target = 280;
  pegs.forEach((p) => {
    p.lit = false;
    p.t = -2;
  });
  ready();
};
function ready() {
  armed = false;
  $("build").disabled = false;
  $("launch").textContent = round ? "Launch again" : "Launch ↑";
}
function strike(b, x, y, dist, kick = 0) {
  const dx = b.x - x,
    dy = b.y - y,
    d = Math.hypot(dx, dy);
  if (d >= dist || !d) return false;
  const nx = dx / d,
    ny = dy / d,
    v = nx * b.vx + ny * b.vy;
  b.x = x + nx * dist;
  b.y = y + ny * dist;
  if (v >= 0) return false;
  const speed = -1.87 * v + kick;
  b.vx += speed * nx;
  b.vy += speed * ny;
  return true;
}
function rail(b, [x, y, X, Y], r, force = 0) {
  let u = X - x,
    v = Y - y,
    t = Math.min(1, Math.max(0, ((b.x - x) * u + (b.y - y) * v) / (u * u + v * v)));
  return strike(b, x + t * u, y + t * v, 11 + r, force * (0.45 + t));
}
function physics(dt, now) {
  let n = Math.ceil(dt * 240),
    h = dt / n;
  for (let l = 0; l < n; l++) {
    for (let i = 0; i < 2; i++) flips[i] = Math.max(0, Math.min(1, flips[i] + h * (down[i] ? 15 : -9)));
    for (let b of balls.slice()) {
      b.vy += 1010 * h;
      let scale = Math.max(1, Math.hypot(b.vx, b.vy) / 1130);
      b.vx /= scale;
      b.vy /= scale;
      b.x += b.vx * h;
      b.y += b.vy * h;
      if (b.x < 35 || b.x > 525) {
        b.x = Math.min(525, Math.max(35, b.x));
        b.vx *= -0.86;
      }
      if (b.y < 75) {
        b.y = 75;
        b.vy = Math.abs(b.vy) * 0.88;
      }
      for (let seg of rails) rail(b, seg, 6);
      for (let i = 0; i < 2; i++) {
        if (rail(b, paddle(i), 13, down[i] && flips[i] < 1 ? 810 : 0) && down[i]) tone(105, 0.12, 0.15, "triangle", 46);
      }
      customHits(b, now);
      for (let p of pegs) {
        if (!strike(b, p.x, p.y, 49, 142) || now - p.t < 0.07) continue;
        score += p.lit ? 10 : 50;
        p.t = now;
        p.lit = true;
        bell(p.i, Math.hypot(b.vx, b.vy));
        capture(p, Math.hypot(b.vx, b.vy));
        for (let i = 0; i < 14; i++) sparks.push({ x: p.x, y: p.y, a: (tau * i) / 14, t: now, color: p.color });
        if (pegs.every((q) => q.lit)) {
          pegs.forEach((q) => (q.lit = false));
          score += 500;
          bonus = now;
          if (balls.length < 4) for (let s of [-1, 1]) spawn(280, 450, 310 * s, -825);
          // Let the physical multiball strikes provide the fanfare.
        }
      }
    }
    if (balls.length) {
      balls = balls.filter((b) => b.y < 720);
      if (!balls.length) ready();
    }
  }
}
function pinball(dt, now) {
  physics(dt, now);
  c = $("table").getContext("2d");
  c.setTransform(2, 0, 0, 2, 0, 0);
  c.lineCap = "round";
  c.clearRect(0, 0, 560, 700);
  roll();
  mechanism(now);
  instruments(now);
  for (const p of pegs) {
    const glow = 1 - ((ac?.currentTime || 0) - (p.echo ?? -5)) / 0.36;
    if (glow > 0) dot(p.x, p.y, 40 + 20 * (1 - glow), "", "#86ffed", glow * 5);
    if (building) dot(p.x, p.y, 48, "", held === p ? "#fff9dd" : "#80ead2", 2.6);
  }
  sparks = sparks.filter((s) => now - s.t < 0.35);
  for (let s of sparks) {
    let f = (now - s.t) / 0.35,
      d = 38 + 48 * f;
    dot(s.x + d * Math.cos(s.a), s.y + d * Math.sin(s.a), 3 * (1 - f), s.color);
  }
  for (let i = 0; i < 2; i++) {
    let seg = paddle(i);
    rod(seg, 13, "#d79746");
  }
  if (!balls.length && !building) {
    for (let t = 0.018; t < 0.53; t += 0.032) {
      let x = 280 + t * ((target - 280) * 1.45 + (target === 280 ? 65 : 0)),
        y = 510 - 945 * t + 505 * t * t;
      if (pegs.some((p) => Math.hypot(p.x - x, p.y - y) < 49) || extras.some((p) => Math.hypot(p.x - x, p.y - y) < 34)) break;
      dot(x, y, 2.4, cream);
    }
    label(round ? "Play again" : "Tap to launch", 280, 550, 17, cream);
  }
  for (let b of balls.length ? balls : [{ x: 280, y: 510, trail: [] }]) {
    b.trail.push([b.x, b.y]);
    if (b.trail.length > 11) b.trail.shift();
    b.trail.forEach(([x, y], i) => dot(x, y, i * 0.87, "#ffdeaa48"));
    let g = c.createRadialGradient(b.x - 4, b.y - 4, 1, b.x, b.y, 12);
    g.addColorStop(0, "white");
    g.addColorStop(0.5, "#d5faff");
    g.addColorStop(1, "#7293d9");
    dot(b.x + 3, b.y + 6, 12, "#1b090a99");
    if (parts.ball) c.drawImage(parts.ball, b.x - 14, b.y - 14, 28, 28);
    else dot(b.x, b.y, 11, g, cream);
  }
  c.save();
  c.beginPath();
  c.roundRect(19, 17, 522, 666, 30);
  c.clip();
  c.fillStyle = wash(0, 0, 520, 330, "#fff9d617", "#fff9d600", "#fff9d600", "#fff9d60a", "#fff9d600");
  c.fillRect(0, 0, 560, 700);
  c.restore();
}
function flip(i, v) {
  down[i] = v;
  $(i ? "right" : "left").classList.toggle("held", v);
}
for (let [i, id] of ["left", "right", "table"].entries()) {
  let el = $(id),
    touches = new Map();
  el.onpointerdown = (e) => {
    e.preventDefault();
    el.setPointerCapture(e.pointerId);
    if (i === 2 && building) {
      const [x, y] = point(e),
        kind = $("part").value;
      held = [...extras, ...pegs].find((p) => Math.hypot(p.x - x, p.y - y) < (p.kind ? 28 : 44));
      if (kind === "Erase") {
        if (held?.kind) extras.splice(extras.indexOf(held), 1);
        held = null;
        return;
      }
      if (!held && room(x, y)) {
        held = { x, y, kind, i: Math.round((470 - y) / 63), t: -5 };
        extras.push(held);
      }
      if (held) {
        audio();
        voice(held, 410);
      }
      return;
    }
    let x = i === 2 ? point(e)[0] : 0;
    if (i === 2 && !balls.length) {
      target = x;
      launch();
      return;
    }
    let side = i === 2 ? +(x > 280) : i;
    touches.set(e.pointerId, side);
    flip(side, true);
  };
  el.onlostpointercapture = (e) => {
    if (i === 2) held = null;
    if (touches.has(e.pointerId)) {
      flip(touches.get(e.pointerId), false);
      touches.delete(e.pointerId);
    }
  };
}
$("table").onpointermove = (e) => {
  const [x, y] = point(e);
  if (!building) {
    if (!balls.length) target = x;
    return;
  }
  cursor = [x, y];
  if (!held || !room(x, y, held)) return;
  if (held.kind) held.i = Math.round((470 - y) / 63);
  held.x = x;
  held.y = y;
  bed = null;
};
$("table").onpointerleave = () => {
  cursor = null;
};
function key(e) {
  if (e.target === $("part")) return;
  const code = e.code || { a: "KeyA", d: "KeyD", " ": "Space" }[e.key.toLowerCase()] || e.key;
  if (!["Space", "KeyA", "KeyD", "ArrowLeft", "ArrowRight", "ArrowUp"].includes(code)) return;
  e.preventDefault();
  if (e.repeat) return;
  let v = e.type === "keydown";
  if (["ArrowUp", "Space"].includes(code)) {
    if (v) launch();
    return;
  }
  flip(+["KeyD", "ArrowRight"].includes(code), v);
}
window.onkeydown = window.onkeyup = key;
window.onblur = () => {
  flip(0, false);
  flip(1, false);
};
let prev = 0;
const block = new Float32Array(2048);
function frame(ms) {
  let now = ms / 1000,
    dt = Math.min(0.05, now - prev);
  prev = now;
  if (meter) {
    meter.getFloatTimeDomainData(block);
    for (let v of block) peak = Math.max(peak, Math.abs(v));
  }
  pinball(dt, now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
