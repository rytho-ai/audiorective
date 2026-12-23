import { t as translateLabel } from "./i18n";
import { openAudio } from "./audio.js";
import { registerWorklet } from "@audiorective/core";
// Each cable has an insert path and an optional parallel dry path.
// Allocate the heavier processors only when an effect is selected.
function patchCable(rig, e) {
  const ctx = rig.ctx,
    nodes = (e.nodes = []);
  const node = (n) => {
    nodes.push(rig.mk(n));
    return n;
  };
  const gain = (v) => {
    const n = node(ctx.createGain());
    n.gain.value = v;
    return n;
  };
  const input = gain(1),
    dry = gain(0),
    wet = gain(1),
    mix = gain(1),
    echo = gain(0);
  const delay = node(ctx.createDelay(1)),
    feedback = gain(0.32);
  const meter = node(ctx.createAnalyser());
  meter.fftSize = 512;
  e.from.out.connect(input);
  const left = node(ctx.createStereoPanner()),
    right = node(ctx.createStereoPanner());
  const prism = node(ctx.createBiquadFilter());
  prism.type = "lowpass";
  prism.frequency.value = 22000;
  prism.Q.value = -3;
  input.connect(dry).connect(left).connect(mix);
  wet.connect(prism).connect(right).connect(mix);
  wet.connect(delay).connect(echo).connect(mix);
  delay.connect(feedback).connect(delay);
  mix.connect(e.g).connect(meter).connect(e.to.in);
  const inserts = new Map([["Clean", gain(1)]]);
  function processor(name) {
    if (inserts.has(name)) return inserts.get(name);
    let fx;
    if (name === "Filter") {
      fx = node(ctx.createBiquadFilter());
      fx.frequency.value = 390;
      fx.Q.value = 2;
    } else if (name === "Drive") {
      fx = node(ctx.createWaveShaper());
      fx.curve = Float32Array.from({ length: 4097 }, (_, i) => 0.21 * Math.tanh((i / 2048 - 1) * 15));
    } else if (name === "Room") {
      fx = node(ctx.createConvolver());
      if (!rig.room) {
        rig.room = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 1.55), ctx.sampleRate);
        for (let i = 0; i < 2; i++) {
          const data = rig.room.getChannelData(i);
          for (let j = 0; j < data.length; j++) data[j] = (Math.random() * 2 - 1) * (1 - j / data.length) ** 3;
        }
      }
      fx.buffer = rig.room;
    } else {
      fx = node(ctx.createDynamicsCompressor());
      fx.threshold.value = -28;
      fx.ratio.value = 8;
    }
    inserts.set(name, fx);
    return fx;
  }
  const glide = (param, v) => param.setTargetAtTime(v, ctx.currentTime, 0.016);
  const lanes = new Map();
  Object.assign(e, {
    input,
    meter,
    samples: new Float32Array(512),
    ms: 0,
    split: false,
    fx: "Clean",
    bend: 0,
    refract(v) {
      e.bend = Math.max(-1, Math.min(1, v));
      glide(prism.frequency, 22000 * Math.pow(0.006, Math.abs(e.bend)));
      glide(left.pan, e.split ? -0.8 : 0);
      glide(right.pan, e.bend || (e.split ? 0.8 : 0));
    },
    silence(on) {
      e.quiet = on;
      glide(e.g.gain, on ? 0 : 1);
    },
    stretch(ms) {
      e.ms = Math.max(0, Math.min(720, Math.round(ms)));
      glide(delay.delayTime, Math.max(0.012, e.ms / 1000));
      glide(echo.gain, e.ms ? 0.6 : 0);
    },
    insert(name, split) {
      e.fx = name;
      e.split = split;
      e.refract(e.bend);
      if (!lanes.has(name)) {
        const lane = gain(0);
        input.connect(processor(name)).connect(lane).connect(wet);
        lanes.set(name, lane);
      }
      for (const [key, lane] of lanes) glide(lane.gain, key === name ? 1 : 0);
      glide(dry.gain, split ? 0.5 : 0);
      glide(wet.gain, split ? 0.5 : 1);
    },
  });
  delay.delayTime.value = 0.012;
  const saved = e.from.settings?.get(e.to);
  e.insert(saved?.fx || "Clean", saved?.split || false);
  if (saved?.bend) e.refract(saved.bend);
  if (saved?.ms) e.stretch(saved.ms);
}

let selectedWire = null,
  pull = null;
function chooseWire(e) {
  selectedWire = e;
  $("wirePanel").hidden = !e;
  if (!e) return;
  $("wireName").textContent = NAME[e.from.type] + " → " + NAME[e.to.type];
  $("wireFX").value = e.fx;
  $("parallel").classList.toggle("on", e.split);
  $("parallel").setAttribute("aria-pressed", e.split);
  $("echoTime").value = e.ms;
  $("wireTime").textContent = e.ms + " ms";
}
function wireControls(aside) {
  const panel = document.createElement("section");
  panel.id = "wirePanel";
  panel.hidden = true;
  panel.innerHTML =
    '<h2 id="wireName"></h2><div class="row"><select aria-label="Wire effect" id="wireFX" class="btn"><option>Clean</option><option>Filter</option><option>Drive</option><option>Room</option><option>Compress</option></select><button id="parallel" class="btn" title="Mix the original signal with this effect">Split</button><button id="clearWire" class="btn">Reset</button></div><label>Echo <input type="range" id="echoTime" min="0" max="720"><output id="wireTime"></output></label>';
  const tools = document.createElement("div");
  tools.className = "row";
  tools.id = "gestures";
  for (const name of ["Touch", "Fork", "Refract"]) {
    const b = document.createElement("button");
    b.textContent = name;
    b.className = "btn";
    b.onclick = () => {
      aside.querySelector(".hint").textContent = {
        Touch: "Bring modules close to connect. Hold a wire to block sound or drag it for echo.",
        Fork: "Drag a wire to split its sound into two stereo paths.",
        Refract: "Drag across a wire to bend it and change tone and pan.",
      }[name];
      for (const el of tools.children) {
        el.classList.toggle("on", el === b);
        el.setAttribute("aria-pressed", el === b);
      }
    };
    tools.append(b);
  }
  tools.firstChild.click();
  aside.querySelector("section").append(tools);
  aside.querySelector("section").after(panel);
  $("wireFX").onchange = () => {
    selectedWire.insert($("wireFX").value, selectedWire.split);
    chooseWire(selectedWire);
  };
  $("parallel").onclick = () => {
    const e = selectedWire;
    if (!e.split && e.fx === "Clean" && !e.ms) e.stretch(280);
    e.insert(e.fx, !e.split);
    chooseWire(e);
  };
  $("clearWire").onclick = () => {
    selectedWire.refract(0);
    selectedWire.stretch(0);
    selectedWire.insert("Clean", false);
    chooseWire(selectedWire);
  };
  $("echoTime").oninput = () => {
    selectedWire.stretch(+$("echoTime").value);
    $("wireTime").textContent = selectedWire.ms + " ms";
  };
}
function wireAt(x, y) {
  let closest = null,
    best = Math.max(11, S * 0.048);
  for (const e of rig.edges.values()) {
    if (!e.path) continue;
    for (const p of e.path) {
      const distance = Math.hypot(x - p.x, y - p.y);
      if (distance < best) {
        closest = e;
        best = distance;
      }
    }
  }
  return closest;
}
function gripWire(event, x, y) {
  const e = wireAt(x, y);
  if (!e) return false;
  chooseWire(e);
  cv.setPointerCapture(event.pointerId);
  const tool = $("gestures").querySelector(".on").textContent;
  pull = { e, x, y, start: e.ms, bend: e.bend, split: e.split, tool, moved: false, id: event.pointerId };
  if (tool === "Fork") {
    $("parallel").click();
  } else if (tool === "Touch") e.silence(true);
  return true;
}
function pullWire(event) {
  if (event.pointerId !== pull.id) return;
  const { e, x, y, start } = pull;
  if (pull.tool === "Fork") return;
  if (pull.tool === "Refract") {
    const dx = event.offsetX - x,
      dy = event.offsetY - y;
    e.refract(pull.bend + ((dx * e.normal.x + dy * e.normal.y) * 3) / S);
    return;
  }
  const d = Math.hypot(event.offsetX - x, event.offsetY - y);
  if (!pull.moved && d < 5) return;
  if (!pull.moved) {
    pull.moved = true;
    e.silence(false);
  }
  const amount = (x - event.offsetX) * e.normal.x + (y - event.offsetY) * e.normal.y;
  e.stretch(start + (amount * 1200) / S);
  chooseWire(e);
}
function releaseWire(event) {
  if (!pull || event.pointerId !== pull.id) return;
  if (event.type === "pointercancel") {
    pull.e.refract(pull.bend);
    pull.e.insert(pull.e.fx, pull.split);
    pull.e.stretch(pull.start);
    chooseWire(pull.e);
  }
  pull.e.silence(false);
  pull = null;
}

// Audio engine for the table. Plain Web Audio; the same class drives the live
// AudioContext and the OfflineAudioContext used for the click measurement.
const FADE = 0.006; // seconds of gain ramp on every edge in "fade" mode
const REACH = 0.42; // centre-to-centre distance (table units) that auto-connects
const GEN = { osc: true, noise: true };
const logk = (a, b, k) => a * Math.pow(b / a, k);
const DEF = { osc: 0.4, noise: 0.5, filter: 0.45, delay: 0.4, out: 0.8 };

class Rig {
  constructor(ctx, { fade = true, musical = false } = {}) {
    this.musical = musical;
    this.ctx = ctx;
    this.fade = fade;
    this.live = new Set(); // every Web Audio node we created and have not released
    this.edges = new Map(); // "from>to" -> edge
    this.blocks = [];
    this.queue = [];
    this.n = 0;
    this.edgeNodes = 0;
    this.events = 0;
    this._cur = null;
    this.out = this.addBlock("out", 0, 0);
  }
  mk(node) {
    this.live.add(node);
    if (this._cur) this._cur.push(node);
    return node;
  }
  rel(nodes) {
    for (const n of nodes) {
      try {
        n.stop?.();
      } catch {}
      n.disconnect();
      this.live.delete(n);
    }
  }
  noise() {
    if (this._nb) return this._nb;
    const c = this.ctx,
      b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate),
      d = b.getChannelData(0);
    let s = 12345;
    for (let i = 0; i < d.length; i++) {
      s = (s * 1664525 + 1013904223) >>> 0;
      d[i] = s / 2147483648 - 1;
    }
    return (this._nb = b);
  }
  addBlock(type, x, y, opt = {}) {
    const c = this.ctx,
      b = { id: ++this.n, type, x, y, k: opt.k ?? DEF[type], nodes: [] };
    this._cur = b.nodes;
    const g = (v) => {
      const n = this.mk(c.createGain());
      n.gain.value = v;
      return n;
    };
    if (type === "osc") {
      const o = this.mk(c.createOscillator());
      o.type = opt.wave || "triangle";
      const a = g(0.22);
      o.connect(a);
      o.start();
      b.out = a;
      if (this.musical) {
        // A second, slightly detuned voice and a soft, slowly moving overtone.
        const twin = this.mk(c.createOscillator()),
          over = this.mk(c.createOscillator());
        const trem = this.mk(c.createOscillator()),
          amount = g(0.16),
          partial = g(0.21);
        a.gain.value = 0.085;
        const gate = g(1),
          shape = this.mk(c.createBufferSource());
        const envelope = c.createBuffer(1, c.sampleRate, c.sampleRate),
          samples = envelope.getChannelData(0);
        for (let j = 0; j < samples.length; j++) {
          const t = j / c.sampleRate;
          samples[j] = Math.min(1, t * 180) * Math.exp(-10 * t);
        }
        shape.buffer = envelope;
        shape.loop = true;
        const amountGate = g(0);
        shape.connect(amountGate).connect(gate.gain);
        shape.start(0, c.currentTime % 1);
        a.connect(gate);
        b.out = gate;
        b.pulse = (on) => {
          gate.gain.setTargetAtTime(on ? 0 : 1, c.currentTime, 0.018);
          amountGate.gain.setTargetAtTime(on ? 1 : 0, c.currentTime, 0.018);
        };
        if (this.pulse) b.pulse(true);
        twin.detune.value = 4;
        twin.connect(a);
        twin.start();
        over.connect(partial).connect(a);
        over.start();
        trem.frequency.value = 0.39;
        trem.connect(amount).connect(partial.gain);
        trem.start();
        b.apply = () => {
          const f = logk(110, 880, b.k);
          for (const osc of [o, twin]) osc.frequency.setTargetAtTime(f, c.currentTime, 0.025);
          over.frequency.setTargetAtTime(f * 3, c.currentTime, 0.025);
        };
      } else b.apply = () => o.frequency.setTargetAtTime(logk(110, 880, b.k), c.currentTime, 0.02);
    } else if (type === "noise") {
      const s = this.mk(c.createBufferSource());
      s.buffer = this.noise();
      s.loop = true;
      const f = this.mk(c.createBiquadFilter());
      f.type = "lowpass";
      const a = g(0.16);
      s.connect(f);
      f.connect(a);
      s.start();
      b.out = a;
      b.apply = () => f.frequency.setTargetAtTime(logk(250, 9000, b.k), c.currentTime, 0.02);
    } else if (type === "filter") {
      const f = this.mk(c.createBiquadFilter());
      f.type = "lowpass";
      f.Q.value = 5;
      b.in = b.out = f;
      b.apply = () => f.frequency.setTargetAtTime(logk(150, 5000, b.k), c.currentTime, 0.02);
    } else if (type === "delay") {
      const i = g(1),
        d = this.mk(c.createDelay(1)),
        fb = g(0.45),
        wet = g(0.6),
        o = g(1);
      i.connect(o);
      i.connect(d);
      d.connect(wet);
      wet.connect(o);
      d.connect(fb);
      fb.connect(d);
      b.in = i;
      b.out = o;
      b.apply = () => d.delayTime.setTargetAtTime(0.06 + b.k * 0.54, c.currentTime, 0.03);
    } else if (type === "out") {
      const m = g(1),
        lim = this.mk(c.createDynamicsCompressor());
      lim.threshold.value = -8;
      lim.ratio.value = 12;
      lim.attack.value = 0.003;
      lim.release.value = 0.1;
      this.tap = g(1);
      m.connect(lim);
      lim.connect(this.tap);
      this.tap.connect(c.destination);
      b.in = m;
      b.apply = () => m.gain.setTargetAtTime(b.k * 1.1, c.currentTime, 0.02);
    }
    this._cur = null;
    b.apply();
    this.blocks.push(b);
    return b;
  }
  pair(a, b) {
    if (a.type === "out" || b.type === "out") {
      const o = a.type === "out" ? a : b,
        s = o === a ? b : a;
      return s.type === "out" ? null : [s, o];
    }
    if (GEN[a.type] && GEN[b.type]) return null;
    if (GEN[a.type]) return [a, b];
    if (GEN[b.type]) return [b, a];
    return Math.hypot(a.x, a.y) > Math.hypot(b.x, b.y) ? [a, b] : [b, a]; // farther from centre feeds the nearer one
  }
  desired() {
    const m = new Map(),
      bs = this.blocks;
    for (let i = 0; i < bs.length; i++)
      for (let j = i + 1; j < bs.length; j++) {
        const p = this.pair(bs[i], bs[j]);
        if (p && Math.hypot(bs[i].x - bs[j].x, bs[i].y - bs[j].y) < REACH) m.set(p[0].id + ">" + p[1].id, p);
      }
    return m;
  }
  sync() {
    const want = this.desired();
    for (const [k, e] of [...this.edges]) if (!want.has(k)) this.removeEdge(k, e);
    for (const [k, p] of want) if (!this.edges.has(k)) this.addEdge(k, p[0], p[1]);
  }
  addEdge(key, a, b) {
    const e = { from: a, to: b, g: null },
      t = this.ctx.currentTime;
    if (this.fade || this.musical) {
      e.g = this.mk(this.ctx.createGain());
      this.edgeNodes++;
      e.g.gain.setValueAtTime(0, t);
      e.g.gain.linearRampToValueAtTime(1, t + (this.fade ? FADE : 0));
      if (this.musical) patchCable(this, e);
      else {
        a.out.connect(e.g);
        e.g.connect(b.in);
      }
    } else a.out.connect(b.in);
    this.edges.set(key, e);
    this.events++;
  }
  removeEdge(key, e) {
    this.edges.delete(key);
    this.events++;
    if (e.nodes) {
      e.from.settings ??= new WeakMap();
      e.from.settings.set(e.to, { ms: e.ms, fx: e.fx, split: e.split, bend: e.bend });
    }
    if (!e.g) {
      e.from.out.disconnect(e.to.in);
      return;
    }
    const t = this.ctx.currentTime,
      g = e.g.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(0, t + FADE);
    this.later(FADE + 0.004, () => {
      e.from.out.disconnect(e.input || e.g);
      this.rel([e.g, ...(e.nodes || [])]);
      this.edgeNodes--;
    });
  }
  removeBlock(b) {
    for (const [k, e] of [...this.edges]) if (e.from === b || e.to === b) this.removeEdge(k, e);
    this.blocks.splice(this.blocks.indexOf(b), 1);
    this.later(this.fade ? FADE + 0.01 : 0, () => this.rel(b.nodes));
  }
  later(dt, fn) {
    this.queue.push({ at: this.ctx.currentTime + dt, fn });
  }
  tick(now = this.ctx.currentTime) {
    const due = this.queue.filter((q) => q.at <= now);
    this.queue = this.queue.filter((q) => q.at > now);
    due.forEach((q) => q.fn());
  }
  stats() {
    return { nodes: this.live.size, edges: this.edges.size, fading: this.queue.length };
  }
}

// Per-sample click detector: largest |x[n] - x[n-1]| since the last reset.
const JUMP_WORKLET = `
class J extends AudioWorkletProcessor {
  constructor() { super(); this.p = 0; this.m = 0; this.k = 0;
    this.port.onmessage = () => { this.m = 0; }; }
  process(ins) { const x = ins[0][0]; if (x) { for (let i = 0; i < x.length; i++) { const d = Math.abs(x[i] - this.p); if (d > this.m) this.m = d; this.p = x[i]; }
    if ((this.k += x.length) >= 1024) { this.k = 0; this.port.postMessage(this.m); } } return true; }
}
registerProcessor("jump", J);`;

// Offline click test: a sine block orbits the table, its radius crossing the reach
// 15 times in one second. Same Rig code, once with edge fades and once with hard cuts.
async function renderSweep(fade) {
  const SR = 48000,
    STEP = 256,
    LEN = Math.ceil((1.25 * SR) / STEP) * STEP;
  const oc = new OfflineAudioContext(1, LEN, SR),
    rig = new Rig(oc, { fade });
  const osc = rig.addBlock("osc", 0.8, 0, { wave: "sine", k: 0.5 });
  const at = (t) => {
    const r = 0.5 + 0.3 * Math.cos(2 * Math.PI * 7.5 * t),
      a = 2 * Math.PI * 0.75 * t;
    osc.x = r * Math.cos(a);
    osc.y = r * Math.sin(a);
  };
  at(0);
  rig.sync();
  for (let s = STEP; s < LEN; s += STEP) {
    oc.suspend(s / SR).then(() => {
      const t = s / SR;
      at(Math.min(t, 1));
      rig.sync();
      rig.tick();
      oc.resume();
    });
  }
  const buf = await oc.startRendering();
  const d = buf.getChannelData(0);
  let max = 0,
    at_ = 0;
  for (let i = 1; i < d.length; i++) {
    const j = Math.abs(d[i] - d[i - 1]);
    if (j > max) {
      max = j;
      at_ = i;
    }
  }
  const events = rig.events;
  rig.tick(Infinity);
  rig.removeBlock(osc);
  rig.tick(Infinity);
  const edgeNodesLeft = rig.edgeNodes;
  return { buf, max, at: at_, events, edgeNodesLeft, nodesAfter: rig.live.size };
}

// The probe sits on a module output. Removing that module releases it with its nodes.
function traceSignal(edge, preview = false) {
  const b = edge.from,
    x = cx + b.x * S,
    y = cy + b.y * S * (deck ? tilt : 1);
  if (!preview && !b.probe) {
    b.probe = ctx.createAnalyser();
    b.probe.fftSize = 512;
    b.samples = new Float32Array(512);
    b.nodes.push(b.probe);
    b.out.connect(b.probe);
  }
  if (!preview) {
    b.probe.getFloatTimeDomainData(b.samples);
    let power = 0;
    for (const v of b.samples) power += v * v;
    b.level = Math.sqrt(power / b.samples.length);
  }
  const dx = cx + edge.to.x * S - x,
    dy = cy + edge.to.y * S * (deck ? tilt : 1) - y;
  const length = Math.hypot(dx, dy),
    col = COL[b.type];
  g.save();
  g.translate(x, y);
  g.rotate(Math.atan2(dy, dx));
  g.shadowBlur = 15;
  g.shadowColor = col;
  g.strokeStyle = col + "52";
  g.lineWidth = 6;
  const arc = S * (0.155 + (edge.ms || 0) * 0.00046) * (dx >= 0 ? -1 : 1);
  const height = arc - Math.sign(arc) * (edge.bend || 0) * S * 0.29;
  if (!preview && length > 0) {
    edge.meter.getFloatTimeDomainData(edge.samples);
    let power = 0;
    for (const sample of edge.samples) power += sample * sample;
    edge.power = Math.sqrt(power / edge.samples.length);
    edge.normal = { x: (dy / length) * Math.sign(arc), y: (-dx / length) * Math.sign(arc) };
    edge.path = [];
    for (let j = 4; j <= 16; j++) {
      const t = j / 20,
        h = 4 * t * (1 - t) * height;
      edge.path.push({ x: x + t * dx - (dy / length) * h, y: y + t * dy + (dx / length) * h });
    }
    if (edge.quiet) {
      g.globalAlpha = 0.45;
      g.setLineDash([4, 5]);
    }
    if (edge.split) {
      g.beginPath();
      g.moveTo(0, 0);
      g.quadraticCurveTo(length / 2, -arc * 1.34, length, 0);
      g.strokeStyle = "#ffdf9a";
      g.lineWidth = 1.6;
      g.stroke();
      if (edge.power > 0.0005) {
        const t = (ctx.currentTime * 1.2 + edge.from.id * 0.13) % 1;
        g.fillStyle = "#ffdf9a";
        g.beginPath();
        g.arc(length * t, -2.68 * t * (1 - t) * arc, 3, 0, tau);
        g.fill();
      }
      g.strokeStyle = col + "52";
      g.lineWidth = 6;
    }
  } else edge.path = [];
  g.beginPath();
  g.moveTo(0, 0);
  g.quadraticCurveTo(length / 2, height * 2, length, 0);
  g.stroke();
  g.beginPath();
  for (let j = 0; j < 160; j++) {
    const v = preview ? 0 : Math.max(-1, Math.min(1, edge.samples[j * 3] * 4.8));
    const u = j / 159;
    g.lineTo(length * u, 4 * u * (1 - u) * height + v * S * 0.061);
  }
  g.strokeStyle = col;
  g.lineWidth = 1.8;
  g.stroke();
  g.strokeStyle = "#ffffff";
  g.lineWidth = 0.6;
  g.stroke();
  if (deck && edge.power > 0.0005) {
    const u = (ctx.currentTime * 0.87 + edge.from.id * 0.13) % 1;
    g.fillStyle = "#ffffff";
    g.shadowBlur = 9;
    g.beginPath();
    g.arc(length * u, 4 * u * (1 - u) * height, 2.8, 0, tau);
    g.fill();
  }
  if (!preview) {
    const active = edge === selectedWire;
    g.translate(length / 2, height);
    g.rotate(-Math.atan2(dy, dx));
    g.setLineDash([]);
    g.lineWidth = 1.6;
    g.shadowColor = col;
    g.shadowBlur = active ? 15 : 6;
    g.save();
    g.rotate(Math.PI / 4);
    const r = active ? 6 : 4.5;
    g.fillStyle = active ? col : "#071726";
    g.strokeStyle = col;
    g.fillRect(-r, -r, 2 * r, 2 * r);
    g.strokeRect(-r, -r, 2 * r, 2 * r);
    g.restore();
    const text = edge.quiet
      ? "MUTE"
      : [
          edge.bend ? Math.round(22000 * 0.006 ** Math.abs(edge.bend)) + " Hz" : "",
          edge.fx === "Clean" ? "" : edge.fx,
          edge.ms ? edge.ms + " ms" : "",
        ]
          .filter(Boolean)
          .join(" · ");
    if (text) {
      g.font = "bold 11px monospace";
      g.textAlign = "center";
      g.shadowBlur = 0;
      const w = g.measureText(text).width + 12;
      g.fillStyle = "#071420ee";
      g.fillRect(-w / 2, -31, w, 18);
      g.fillStyle = col;
      g.fillText(translateLabel(text), 0, -18);
    }
  }
  g.restore();
}
function opticalDesk() {
  g.clearRect(0, 0, W, H);
  g.save();
  g.translate(cx, cy);
  g.scale(S, S);
  const glass = g.createRadialGradient(-0.32, -0.58, 0.02, 0, 0, 1.08);
  ["#234958", "#102c3a", "#0b2230", "#061119", "#1a3742"].forEach((z, i) => glass.addColorStop(i / 4, z));
  g.shadowColor = "#38c9e168";
  g.shadowBlur = 34;
  g.fillStyle = glass;
  g.beginPath();
  g.arc(0, 0, 1.056, 0, 7);
  g.fill();
  g.shadowBlur = 0;
  for (const [r, w, col] of [
    [1.066, 0.012, "#284958"],
    [1.057, 0.003, "#9adadf"],
    [1.034, 0.006, "#031a27"],
    [1.024, 0.002, "#6ac4dc"],
  ])
    arc(0, 0, r, 0, 7, w, col);
  for (let i = 1; i <= 8; i++) arc(0, 0, i * 0.12, 0, 7, 0.002, "#96ecff18");
  for (let i = 0; i < 180; i++) {
    g.rotate(Math.PI / 90);
    g.fillStyle = i % 15 ? "#7ab6c87d" : "#e0fcff";
    g.fillRect(-0.0015, 0.966, 0.003, i % 15 ? 0.015 : 0.036);
    if (i % 15 === 0) {
      g.fillStyle = "#b0f0ff12";
      g.fillRect(0, 0, 0.002, 0.94);
    }
  }
  g.restore();
}
function prism(b) {
  const x = cx + b.x * S,
    y = cy + b.y * S * (deck ? tilt : 1),
    r = radius(b) * S,
    col = COL[b.type];
  const dragging = drag?.b === b;
  g.save();
  g.globalAlpha = b.gone ? 0.26 : 1;
  g.translate(x, y);
  const circle = (radius, color, offset = 0) => {
    g.beginPath();
    g.arc(0, offset, radius, 0, 7);
    g.fillStyle = color;
    g.fill();
  };
  if (deck) g.scale(1, tilt);
  if (dragging) {
    arc(0, 0, S * 0.42, 0, 7, 1.2, col + "aa");
    circle(S * 0.42, col + "0e");
  }
  if (!deck) {
    g.shadowColor = col;
    g.shadowBlur = dragging ? 29 : 16;
    circle(r * 1.04, "#07151b", r * 0.18);
    g.shadowBlur = 0;
    const bevel = g.createLinearGradient(-r, 0, r, 0);
    ["#030a0e", col, "#183446", "#071219", col, "#03121b"].forEach((z, i) => bevel.addColorStop(i / 5, z));
    circle(r, bevel, r * 0.12);
    const lens = g.createRadialGradient(-r * 0.35, -r * 0.5, 0.02 * r, 0, 0, r);
    lens.addColorStop(0, col + "bf");
    lens.addColorStop(0.4, "#204251");
    lens.addColorStop(0.8, "#0a202b");
    lens.addColorStop(1, col + "b0");
    circle(r, "#071c25");
    circle(r, lens);
    arc(0, 0, r, 0, 7, 1.35, col);
    arc(0, 0, r * 0.94, 3.36, 5.39, 1.35, "#fff");
  } else circle(r * 0.87, "#061220");
  const knobRing = deck ? 0.81 : 1.18;
  arc(0, 0, r * knobRing, A0, A0 + ASPAN, 3, "#97deff2b");
  arc(0, 0, r * knobRing, A0, A0 + ASPAN * b.k, 3.3, col);
  g.save();
  g.rotate(A0 + ASPAN * b.k);
  g.translate(r * knobRing, 0);
  circle(2.75, "#fff");
  g.restore();
  g.save();
  if (deck) g.scale(0.78, 0.78);
  g.shadowBlur = 7;
  g.shadowColor = col;
  if (b.type === "osc") {
    g.beginPath();
    for (let i = -32; i <= 32; i++) g.lineTo((i / 44) * r, Math.sin(i * (0.14 + b.k * 0.22) + performance.now() * 0.004) * r * 0.33);
    g.strokeStyle = col;
    g.lineWidth = 1.8;
    g.stroke();
  } else if (b.type === "filter") {
    for (let i = 0; i < 8; i++) {
      g.rotate(Math.PI / 4);
      g.beginPath();
      g.moveTo(r * 0.71, 0);
      g.lineTo(r * 0.37, r * (0.14 + b.k * 0.46));
      g.lineTo(r * 0.65, r * 0.2);
      g.fillStyle = col;
      g.fill();
    }
  } else if (b.type === "noise") {
    for (let j = 0; j < 36; j++) {
      const theta = j * 2.4 + performance.now() * 0.0003;
      g.fillStyle = col;
      g.fillRect(Math.cos(theta) * Math.sqrt(j) * r * 0.12, Math.sin(theta) * Math.sqrt(j) * r * 0.12, 1.65, 1.65);
    }
  } else if (b.type === "delay") {
    for (let j = -1; j <= 1; j++) arc(j * r * 0.24, 0, r * 0.43, 0, 7, 1.55, col);
  } else {
    for (let j = 0; j < 6; j++) arc(0, 0, r * (0.22 + j * 0.1 + Math.min(0.18, rms * 1.25)), 0, 7, 1, col + "88");
    circle(r * (0.15 + Math.min(0.2, rms)), col);
  }
  g.restore();
  if (deck) g.scale(1, 1 / tilt);
  g.shadowBlur = 0;
  g.textAlign = "center";
  g.font = "500 " + Math.max(11, Math.round(S * 0.037)) + "px system-ui";
  g.fillStyle = "#e9ffff";
  g.shadowColor = "#061019";
  g.shadowBlur = 4;
  const label = deck ? (b.y < -0.31 ? -r * tilt - 21 : r * tilt + S * lift * topY + 16) : r * 1.69;
  g.fillText(translateLabel(NAME[b.type]), 0, label);
  g.font = "11px monospace";
  g.fillStyle = col;
  g.fillText(FMT[b.type](b.k), 0, label + 14);
  g.restore();
}

let lastRoutes;
function showRoutes() {
  if (!rig) {
    if (lastRoutes === undefined) {
      $("routes").textContent = "Press Play to follow both signals to the center.";
      lastRoutes = null;
    }
    return;
  }
  const rows = Array.from(rig?.edges.values() || []);
  if (!rows.includes(selectedWire)) chooseWire(rows[0] || null);
  const signature = rows.map((e) => e.from.id + ">" + e.to.id).join(",");
  if (signature !== lastRoutes || rows.some((e) => !e.level)) {
    lastRoutes = signature;
    const list = $("routes");
    list.textContent = rows.length ? "" : "Drag the teal oscillator toward the output.";
    for (const e of rows) {
      const row = document.createElement("div");
      const track = document.createElement("span");
      row.style.color = COL[e.from.type];
      row.append(NAME[e.from.type], track, NAME[e.to.type]);
      row.onclick = () => chooseWire(e);
      list.append(row);
      e.level = track;
    }
  }
  for (const e of rows) {
    e.level.parentNode.classList.toggle("chosen", selectedWire === e);
    e.level.style.setProperty("--level", Math.min(100, (e.power || 0) * 620) + "%");
  }
}

// The pointer plane is the top of the knobs. Orthographic projection keeps
// the audible connection distance independent of depth and screen size.
const tilt = 0.73,
  lift = Math.sqrt(1 - tilt * tilt),
  topY = 0.121,
  tau = 2 * Math.PI;
let deck;
async function enablePlatter() {
  try {
    const B = await import("three");
    deck = makePlatter(B);
    resize();
  } catch (e) {
    console.warn("Using the 2D optical table", e);
    deck = null;
  }
}
function makePlatter(B) {
  const renderer = new B.WebGLRenderer({ alpha: true, antialias: true });
  const scene = new B.Scene(),
    camera = new B.OrthographicCamera(-1, 1, 1, -1, 0.01, 20);
  renderer.domElement.className = "platter";
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const center = new B.Vector3();
  function resize() {
    S = Math.min(W / 2.32, H / 1.98);
    cy = H * 0.475 - S * lift * topY;
    center.set(0, (cy - H / 2) / S / lift + topY, 0);
    camera.position.set(0, tilt * 4, lift * 4).add(center);
    camera.lookAt(center);
    Object.assign(camera, { left: -W / 2 / S, right: W / 2 / S, top: H / 2 / S, bottom: -H / 2 / S });
    camera.updateProjectionMatrix();
    renderer.setSize(W, H);
  }
  function paint(size, fn) {
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const pen = c.getContext("2d");
    pen.translate(size / 2, size / 2);
    pen.scale(size / 2, size / 2);
    fn(pen);
    const tex = new B.CanvasTexture(c);
    tex.colorSpace = B.SRGBColorSpace;
    return tex;
  }
  const env = paint(512, (p) => {
    p.fillStyle = "#182535";
    p.fillRect(-1, -1, 2, 2);
    for (const [x, w, col] of [
      [-0.94, 0.11, "#93c9fb"],
      [-0.74, 0.026, "#fff"],
      [-0.47, 0.24, "#cbe6fb"],
      [-0.19, 0.06, "#668899"],
      [0.19, 0.08, "#ffe2b5"],
      [0.36, 0.017, "#fff"],
      [0.64, 0.16, "#e1efff"],
    ]) {
      p.fillStyle = col;
      p.fillRect(x, -0.78, w, 1.55);
    }
    p.fillStyle = "#f2ffff";
    p.fillRect(-1, -0.7, 2, 0.08);
  });
  env.mapping = B.EquirectangularReflectionMapping;
  scene.environment = env;
  const light = new B.DirectionalLight(0xeaffff, 2.2);
  light.position.set(-3, 4, -2);
  scene.add(light);
  const metal = (color, roughness = 0.23) => new B.MeshStandardMaterial({ color, roughness, metalness: 0.89, envMapIntensity: 1.38 });
  const ink = metal(0x1d3446),
    edge = metal(0xa8c2cc, 0.19),
    black = metal(0x0d1724);
  const flat = (color) => new B.MeshBasicMaterial({ color });
  const cylinder = new B.CylinderGeometry(1, 1, 1, 128),
    plane = new B.PlaneGeometry(2, 2);
  function mesh(parent, geo, mat, r, h, y) {
    const m = new B.Mesh(geo, mat);
    m.position.y = y;
    m.scale.set(r, h, r);
    parent.add(m);
    return m;
  }
  const layer = (parent, y, r, h, m) => mesh(parent, cylinder, m, r, h, y);
  function stamp(parent, y, r, m) {
    const q = mesh(parent, plane, m, r, r, y);
    q.rotation.x = -Math.PI / 2;
    return q;
  }
  const haze = paint(128, (p) => {
    const grad = p.createRadialGradient(0, 0, 0, 0, 0, 1);
    grad.addColorStop(0, "#fff");
    grad.addColorStop(0.43, "#ffffffb0");
    grad.addColorStop(0.68, "#ffffff37");
    grad.addColorStop(1, "#ffffff00");
    p.fillStyle = grad;
    p.fillRect(-1, -1, 2, 2);
  });
  const glow = (color, opacity) =>
    new B.MeshBasicMaterial({ color, map: haze, transparent: true, opacity, depthWrite: false, blending: B.AdditiveBlending });
  stamp(scene, -0.176, 1.44, glow(0x2bccea, 0.52));
  for (const [y, r, h, m] of [
    [-0.139, 1.035, 0.055, black],
    [-0.111, 1.057, 0.011, flat(0x47d7e7)],
    [-0.075, 1.076, 0.064, ink],
    [-0.049, 1.078, 0.005, edge],
    [-0.035, 1.073, 0.018, black],
    [-0.024, 1.074, 0.005, flat(0x81f3ff)],
    [-0.014, 1.076, 0.016, edge],
    [-0.005, 1.059, 0.012, ink],
  ])
    layer(scene, y, r, h, m);
  const face = paint(1536, (p) => {
    const gradient = p.createRadialGradient(-0.36, -0.6, 0.04, 0, 0, 1.02);
    ["#245064", "#122f42", "#091b2a", "#08131e", "#173745"].forEach((c, i) => gradient.addColorStop(i / 4, c));
    p.fillStyle = gradient;
    p.fillRect(-1, -1, 2, 2);
    for (let i = 1; i < 44; i++) {
      p.beginPath();
      p.arc(0, 0, i * 0.023, 0, tau);
      p.strokeStyle = i % 5 ? "#94c9eb12" : "#b0f2ff39";
      p.lineWidth = 0.0013;
      p.stroke();
    }
    for (let i = 0; i < 240; i++) {
      p.rotate(tau / 240);
      p.fillStyle = i % 10 ? "#74b8c6" : "#ebfeff";
      p.fillRect(-0.0012, 0.943, 0.0024, i % 10 ? 0.015 : 0.042);
      if (i % 10 === 0) {
        p.fillStyle = "#83b4c626";
        p.fillRect(0, 0.15, 0.0018, 0.77);
      }
      for (let j = 1; j < 12; j++) {
        p.fillStyle = "#9ecde633";
        p.fillRect(0, 0.079 * j, 0.003, 0.003);
      }
    }
  });
  const disc = new B.CircleGeometry(1.042, 192);
  const plate = new B.Mesh(disc, new B.MeshBasicMaterial({ map: face }));
  plate.rotation.x = -Math.PI / 2;
  plate.position.y = 0.002;
  scene.add(plate);
  const finishes = {};
  for (const [type, color] of Object.entries(COL)) {
    finishes[type] = {
      lamp: flat(color),
      pool: glow(color, 0.61),
      glass: new B.MeshPhysicalMaterial({
        color,
        roughness: 0.16,
        metalness: 0.42,
        clearcoat: 1,
        envMapIntensity: 1.75,
        emissive: color,
        emissiveIntensity: 0.17,
      }),
    };
  }
  const knobs = new Map();
  function knob(b) {
    const group = new B.Group(),
      { lamp, pool, glass } = finishes[b.type],
      r = radius(b);
    scene.add(group);
    const aura = stamp(group, 0.004, 2.12 * r, pool);
    for (const [y, w, h, m] of [
      [0.013, 1.12, 0.018, black],
      [0.023, 1.1, 0.006, lamp],
      [0.033, 1.04, 0.013, edge],
      [0.065, 1, 0.061, glass],
      [0.058, 1.008, 0.006, lamp],
      [0.098, 1.016, 0.009, edge],
      [0.108, 1, 0.011, lamp],
      [0.115, 0.945, 0.008, ink],
      [topY, 0.89, 0.006, black],
    ])
      layer(group, y, r * w, h, m);
    return { group, aura };
  }
  cv.before(renderer.domElement);
  return {
    resize,
    draw() {
      for (const [b, o] of knobs)
        if (!blocks.includes(b)) {
          scene.remove(o.group);
          knobs.delete(b);
        }
      for (const b of blocks) {
        if (!knobs.has(b)) knobs.set(b, knob(b));
        const { group, aura } = knobs.get(b);
        group.position.set(b.x, 0, b.y);
        aura.scale.setScalar(radius(b) * (drag?.b === b ? 2.9 : 2.1 + Math.min(0.85, (b.type === "out" ? rms : b.level || 0) * 6)));
      }
      renderer.render(scene, camera);
      g.clearRect(0, 0, W, H);
      drawMeters();
      for (const b of blocks) b.level = 0;
      if (rig) {
        for (const e of rig.edges.values()) traceSignal(e);
      } else
        for (const [a, b] of [
          [1, 2],
          [2, 0],
          [4, 3],
          [3, 0],
        ])
          traceSignal({ from: blocks[a], to: blocks[b] }, true);
      for (const b of blocks) prism(b);
    },
  };
}
const spectrum = new Uint8Array(1024);
function drawMeters() {
  analyser?.getByteFrequencyData(spectrum);
  g.save();
  g.translate(cx, cy + S * lift * topY);
  g.scale(S, S * tilt);
  for (let i = 0; i < 144; i++) {
    const v = spectrum[Math.round(3 * 2 ** (Math.abs((i % 36) - 18) / 3))] / 255;
    g.rotate(tau / 144);
    g.fillStyle = v > 0.52 ? "#fbe1ac" : "#64ebee";
    g.globalAlpha = 0.32 + v * 0.68;
    g.fillRect(-0.007, 0.96, 0.014, -0.014 - 0.084 * v);
  }
  g.restore();
}

const depth = new URLSearchParams(location.search).get("depth") !== "0";
const COL = depth
  ? { osc: "#68f0eb", noise: "#a394ff", filter: "#a7ef70", delay: "#ff9d87", out: "#ffdc99" }
  : { osc: "#e3ac4f", noise: "#93b7cc", filter: "#9cc28c", delay: "#d98f8f", out: "#efe9da" };
const NAME = { osc: "Osc", noise: "Noise", filter: "Filter", delay: "Delay", out: "Out" };
const FMT = {
  osc: (k) => Math.round(logk(110, 880, k)) + " Hz",
  noise: (k) => Math.round(logk(250, 9000, k)) + " Hz",
  filter: (k) => Math.round(logk(150, 5000, k)) + " Hz",
  delay: (k) => Math.round(60 + k * 540) + " ms",
  out: (k) => Math.round(k * 110) + "%",
};
const $ = (id) => document.getElementById(id);
if (depth) {
  document.body.classList.add("optics");
  const aside = document.querySelector("aside");
  wireControls(aside);
  aside.querySelector("h2").textContent = "Drag to connect";

  const details = document.createElement("details");
  details.innerHTML = "<summary>Routing tests and notes</summary>";
  aside.append(details);
  details.append($("fadeBtn").parentElement, $("live"), ...aside.querySelectorAll(":scope > section:nth-of-type(n+3)"));
  details.append(aside.querySelector(":scope > p"));
  $("live").style.display = "block";
  const routing = document.createElement("section");
  routing.innerHTML = '<h2>Signal paths</h2><div id="routes"></div>';
  aside.insertBefore(routing, details);
  const patch = document.createElement("button");
  patch.id = "patch";
  patch.className = "btn";
  patch.textContent = "Play trio";
  const pulse = document.createElement("button");
  pulse.id = "pulse";
  pulse.className = "btn";
  pulse.textContent = "Pulse";
  pulse.onclick = () => {
    if (!rig) start();
    rig.pulse = !rig.pulse;
    pulse.classList.toggle("on", rig.pulse);
    pulse.setAttribute("aria-pressed", rig.pulse);
    for (const b of blocks) if (b.pulse) b.pulse(rig.pulse);
  };
  const transport = document.createElement("div");
  transport.className = "row transport";
  transport.append(patch, pulse);
  aside.querySelector("section").append(transport);
  let previous;
  patch.onclick = async () => {
    if (!rig) await start();
    const inputs = rig.blocks.filter((b) => b !== rig.out);
    const layout = [rig.out, ...inputs];
    const wires = Array.from(rig.edges.values(), (e) => ({
      a: layout.indexOf(e.from),
      b: layout.indexOf(e.to),
      ms: e.ms,
      fx: e.fx,
      split: e.split,
      bend: e.bend,
    }));
    for (const b of inputs) rig.removeBlock(b);
    if (previous) {
      const restored = [rig.out, ...previous.inputs.map(({ type, x, y, k }) => rig.addBlock(type, x, y, { k }))];
      rig.sync();
      for (const w of previous.wires) {
        const e = rig.edges.get(restored[w.a].id + ">" + restored[w.b].id);
        if (e) {
          e.insert(w.fx, w.split);
          e.stretch(w.ms);
          e.refract(w.bend);
        }
      }
      previous = null;
      patch.textContent = "Play trio";
      rig.sync();
      return;
    }
    previous = { wires, inputs: inputs.map(({ type, x, y, k }) => ({ type, x, y, k })) };
    patch.textContent = "Restore layout";
    rig.addBlock("osc", -0.71, -0.23, { k: 1 / 3 });
    rig.addBlock("filter", -0.36, -0.105, { k: 0.42 });
    rig.addBlock("delay", 0.32, 0.15, { k: 0.49 });
    rig.addBlock("osc", 0.68, 0.29, { k: Math.log2(330 / 110) / 3 });
    rig.addBlock("osc", 0, -0.404, { k: Math.log2(440 / 110) / 3 });
    rig.sync();
  };
}
const cv = $("table"),
  g = cv.getContext("2d"),
  sc = $("scope"),
  sg = sc.getContext("2d");
let ctx,
  rig,
  analyser,
  jump,
  jumpMax = 0,
  fadeOn = true,
  sweeping = false,
  drag = null,
  rms = 0;
let W = 0,
  H = 0,
  cx = 0,
  cy = 0,
  S = 1;
const A0 = 0.75 * Math.PI,
  ASPAN = 1.5 * Math.PI;
const radius = (b) => (deck ? (b.type === "out" ? 0.145 : 0.106) : b.type === "out" ? 0.14 : 0.09);

// Before audio starts the table is drawn from a plain list; start() hands it to the Rig.
let blocks = [
  ["out", 0, 0],
  ["osc", -0.72, -0.25],
  ["noise", 0.7, -0.4],
  ["filter", 0.15, 0.7],
  ["delay", -0.5, 0.55],
].map(([type, x, y], i) => ({ id: i + 1, type, x, y, k: DEF[type] }));

if (depth) {
  blocks = [
    ["out", 0, 0],
    ["osc", -0.716, -0.222, 1 / 3],
    ["filter", -0.36, -0.087, 0.42],
    ["delay", 0.36, -0.087, 0.49],
    ["osc", 0.716, -0.222, Math.log2(330 / 110) / 3],
    ["noise", -0.32, 0.59, 0.45],
  ].map(([type, x, y, k], i) => ({ id: i + 1, type, x, y, k: k ?? DEF[type] }));
  $("startBtn").textContent = "▶ Play table";
  enablePlatter();
}

function fit(c, ctx2) {
  const r = c.getBoundingClientRect(),
    d = devicePixelRatio || 1;
  c.width = r.width * d;
  c.height = r.height * d;
  ctx2.setTransform(d, 0, 0, d, 0, 0);
  return r;
}
function resize() {
  const r = fit(cv, g);
  W = r.width;
  H = r.height;
  S = Math.min((W - 300) / 2.2, ((H - 40) / 2) * 0.92);
  cx = Math.max(W - S * 1.1 - 20, W / 2);
  cy = H / 2 + 8;
  if (depth) {
    cx = W / 2;
    cy = H / 2;
    S = Math.min(W, H) * 0.446;
    if (deck) deck.resize();
  }
  fit(sc, sg);
}
addEventListener("resize", resize);
resize();
const toTable = (e) => {
  const r = cv.getBoundingClientRect();
  return [(e.clientX - r.left - cx) / S, (e.clientY - r.top - cy) / S / (deck ? tilt : 1)];
};

async function start() {
  $("startBtn").disabled = true;
  ctx = openAudio();
  rig = new Rig(ctx, { fade: fadeOn, musical: depth });

  rig.out.k = blocks.find((b) => b.type === "out").k;
  rig.out.apply();
  for (const b of blocks.filter((b) => b.type !== "out")) rig.addBlock(b.type, b.x, b.y, { k: b.k });
  blocks = rig.blocks;
  rig.sync();
  analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  rig.tap.connect(analyser);
  await registerWorklet(ctx, "jump", JUMP_WORKLET);
  jump = new AudioWorkletNode(ctx, "jump");
  const mute = ctx.createGain();
  mute.gain.value = 0;
  jump.port.onmessage = (e) => {
    jumpMax = Math.max(jumpMax, e.data);
    jump.port.postMessage(0);
  };
  rig.tap.connect(jump);
  jump.connect(mute).connect(ctx.destination);
  $("start").hidden = true;
  $("sweep").disabled = false;
  window.__rt = {
    rig,
    peak: () => {
      const a = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(a);
      return a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    },
  };
}
$("startBtn").onclick = start;

// ---- interaction ----
const hit = (x, y) => {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i],
      d = Math.hypot(x - b.x, y - b.y) / radius(b);
    if (d < 1.35) return { b, ring: d > 0.72 || (b.type === "out" && d > 0.5) };
  }
  return null;
};
const setK = (b, k) => {
  b.k = Math.max(0, Math.min(1, k));
  b.apply?.();
};
cv.addEventListener("pointerdown", (e) => {
  if (sweeping || pull || drag) return;
  const [x, y] = toTable(e);
  if (depth && !rig) {
    if (!hit(x, y)) return;
    start();
  }
  const h = hit(x, y);
  if (depth && rig && (!h || h.ring) && gripWire(e, e.offsetX, e.offsetY)) return;
  if (!h) return;
  cv.setPointerCapture(e.pointerId);
  drag = { b: h.b, ring: h.ring, dx: h.b.x - x, dy: h.b.y - y, a: Math.atan2(y - h.b.y, x - h.b.x) };
  blocks.push(blocks.splice(blocks.indexOf(h.b), 1)[0]);
});
cv.addEventListener("pointermove", (e) => {
  if (pull) return pullWire(e);
  const [x, y] = toTable(e);
  if (!drag) {
    const h = !sweeping && hit(x, y);
    cv.style.cursor = h ? (h.ring ? "alias" : "grab") : "default";
    return;
  }
  const b = drag.b;
  if (drag.ring) {
    const a = Math.atan2(y - b.y, x - b.x);
    let d = a - drag.a;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    drag.a = a;
    setK(b, b.k + d / ASPAN);
  } else if (b.type !== "out") {
    b.x = x + drag.dx;
    b.y = y + drag.dy;
    b.gone = Math.hypot(b.x, b.y) > 1.04;
    rig?.sync();
  }
});
for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) cv.addEventListener(type, releaseWire);
cv.addEventListener("pointerup", () => {
  if (drag && drag.b.gone && rig) {
    rig.removeBlock(drag.b);
  }
  drag = null;
});
cv.addEventListener("pointercancel", () => {
  if (drag?.b.gone) rig?.removeBlock(drag.b);
  drag = null;
});
cv.addEventListener(
  "wheel",
  (e) => {
    const [x, y] = toTable(e),
      h = hit(x, y);
    if (!h) return;
    e.preventDefault();
    setK(h.b, h.b.k - e.deltaY * 0.0012);
  },
  { passive: false },
);
$("addModule").onchange = (event) => {
  const menu = event.target;
  const type = menu.value;
  menu.selectedIndex = 0;
  if (depth && !rig) start();
  if (!rig || !type) return;
  const a = Math.random() * 6.28,
    r = 0.55 + Math.random() * 0.3;
  rig.addBlock(type, Math.cos(a) * r, Math.sin(a) * r);
  rig.sync();
};
$("fadeBtn").onclick = () => {
  fadeOn = !fadeOn;
  $("fadeBtn").textContent = "Crossfade " + (fadeOn ? "On" : "Off (hard cut)");
  $("fadeBtn").classList.toggle("on", fadeOn);
  if (rig) {
    rig.sync();
    rig.fade = fadeOn;
  }
};

// ---- live sweep: the first oscillator orbits, radius crossing the reach 15 times in 1 s ----
$("sweep").onclick = () => {
  const o = blocks.find((b) => b.type === "osc");
  if (!o || sweeping) return;
  const home = [o.x, o.y],
    t0 = performance.now();
  sweeping = true;
  jumpMax = 0;
  rig.events = 0;
  $("sweep").disabled = true;
  const step = () => {
    const t = Math.min((performance.now() - t0) / 1000, 1),
      r = 0.5 + 0.3 * Math.cos(2 * Math.PI * 7.5 * t),
      a = 2 * Math.PI * 0.75 * t;
    o.x = r * Math.cos(a);
    o.y = r * Math.sin(a);
    rig.sync();
    if (t < 1) return requestAnimationFrame(step);
    o.x = home[0];
    o.y = home[1];
    rig.sync();
    sweeping = false;
    $("sweep").disabled = false;
    setTimeout(() => {
      $("live").dataset.last =
        `Last sweep (${fadeOn ? "fade" : "hard cut"}): ${rig.events} connect/disconnect events. Peak step ${jumpMax.toFixed(4)}`;
    }, 150);
  };
  requestAnimationFrame(step);
};

// ---- drawing ----
function arc(x, y, r, a0, a1, w, c) {
  g.beginPath();
  g.arc(x, y, r, a0, a1);
  g.lineWidth = w;
  g.strokeStyle = c;
  g.stroke();
}
function drawTable() {
  if (depth) return opticalDesk();
  g.clearRect(0, 0, W, H);
  g.save();
  g.shadowColor = "rgba(227,172,79,.28)";
  g.shadowBlur = 40;
  g.beginPath();
  g.arc(cx, cy, S * 1.06, 0, 7);
  g.fillStyle = "#171a1d";
  g.fill();
  g.restore();

  arc(cx, cy, S * 1.06, 0, 7, 2, "rgba(227,172,79,.55)");
  for (let i = 1; i <= 4; i++) arc(cx, cy, (S * i) / 4.2, 0, 7, 1, "rgba(255,255,255,.05)");
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * 6.283,
      r0 = S * 1.0,
      r1 = S * (i % 6 ? 1.02 : 1.035);
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    g.strokeStyle = "rgba(255,255,255,.12)";
    g.lineWidth = 1;
    g.stroke();
  }
}
function drawEdges(t) {
  if (!rig) return;
  for (const e of rig.edges.values()) {
    if (depth) {
      traceSignal(e);
      continue;
    }
    g.beginPath();
    g.moveTo(cx + e.from.x * S, cy + e.from.y * S);
    g.lineTo(cx + e.to.x * S, cy + e.to.y * S);
    g.setLineDash([2, 9]);
    g.lineDashOffset = -t / 40;
    g.lineWidth = 3;
    g.lineCap = "round";
    g.strokeStyle = COL[e.from.type];
    g.stroke();
    g.setLineDash([]);
  }
}
function drawBlock(b) {
  if (depth) return prism(b);
  const x = cx + b.x * S,
    y = cy + b.y * S,
    r = radius(b) * S,
    c = COL[b.type];
  g.globalAlpha = b.gone ? 0.35 : 1;
  if (b.type === "out") {
    const p = 1 + Math.min(rms * 3, 0.25);
    g.beginPath();
    g.arc(x, y, r * p * 1.18, 0, 7);
    g.fillStyle = "rgba(239,233,218,.08)";
    g.fill();
  }
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fillStyle = "#101214";
  g.fill();
  g.lineWidth = 2;
  g.strokeStyle = c;
  g.stroke();

  arc(x, y, r * 1.2, A0, A0 + ASPAN, 5, "rgba(255,255,255,.08)");
  arc(x, y, r * 1.2, A0, A0 + ASPAN * b.k, 5, c);
  const a = A0 + ASPAN * b.k;
  g.beginPath();
  g.moveTo(x + Math.cos(a) * r * 0.55, y + Math.sin(a) * r * 0.55);
  g.lineTo(x + Math.cos(a) * r * 0.95, y + Math.sin(a) * r * 0.95);
  g.lineWidth = 3;
  g.strokeStyle = c;
  g.stroke();
  g.fillStyle = c;
  g.textAlign = "center";
  g.font = `500 ${Math.round(r * 0.34)}px "Noto Sans TC"`;
  g.fillText(translateLabel(NAME[b.type]), x, y - 2);
  g.fillStyle = "#8b9096";
  g.font = `${Math.round(r * 0.26)}px "IBM Plex Mono"`;
  g.fillText(FMT[b.type](b.k), x, y + r * 0.38);
  g.globalAlpha = 1;
}
function drawScope() {
  const w = sc.clientWidth,
    h = sc.clientHeight;
  sg.clearRect(0, 0, w, h);
  sg.strokeStyle = "#2a2f34";
  sg.beginPath();
  sg.moveTo(0, h / 2);
  sg.lineTo(w, h / 2);
  sg.stroke();
  if (!analyser) return;
  const a = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(a);
  rms = Math.sqrt(a.reduce((s, v) => s + v * v, 0) / a.length);
  sg.beginPath();
  for (let i = 0; i < w; i++) {
    const v = a[Math.floor((i / w) * 1024)];
    if (i) sg.lineTo(i, h / 2 - v * h * 0.9);
    else sg.moveTo(i, h / 2 - v * h * 0.9);
  }
  sg.strokeStyle = depth ? "#75f4dd" : "#e3ac4f";
  sg.lineWidth = 1.5;
  sg.stroke();
}
function frame(t) {
  if (rig) rig.tick();
  if (deck) deck.draw(t);
  else {
    drawTable(t);
    drawEdges(t);
    blocks.forEach(drawBlock);
  }
  drawScope();
  if (depth) showRoutes();
  if (rig) {
    const s = rig.stats(),
      l = $("live");
    l.innerHTML =
      `Links ${s.edges} · Fading ${s.fading} · Active nodes ${s.nodes} · Link nodes ${rig.edgeNodes}<br>Peak step ${jumpMax.toFixed(4)}` +
      (l.dataset.last ? `<br>${l.dataset.last}` : "");
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ---- the exam: same sweep, with and without edge fades ----
function thumb(c, buf, at, bad) {
  const x = c.getContext("2d"),
    r = c.getBoundingClientRect(),
    d = devicePixelRatio || 1;
  c.width = r.width * d;
  c.height = r.height * d;
  x.scale(d, d);
  const w = r.width,
    h = r.height,
    D = buf.getChannelData(0),
    N = D.length;
  x.strokeStyle = "#e3ac4f";
  x.beginPath();
  for (let i = 0; i < w; i++) {
    let m = 0;
    for (let j = Math.floor((i / w) * N); j < Math.floor(((i + 1) / w) * N); j++) m = Math.max(m, Math.abs(D[j]));
    x.moveTo(i, h / 2 - m * h * 2.4);
    x.lineTo(i, h / 2 + m * h * 2.4);
  }
  x.stroke();
  x.fillStyle = bad ? "#ef7a5a" : "#8fcf9a";
  x.fillRect((at / N) * w - 1, 0, 2, h);
}
let bufs = {};
$("verify").onclick = async () => {
  $("verify").disabled = true;
  const [a, b] = [await renderSweep(true), await renderSweep(false)];
  bufs = { a: a.buf, b: b.buf };
  const ref = (0.176 * 2 * Math.PI * 220) / 48000; // a pure sine's own steepest step
  // pure sine: its own steepest step
  const cell = (id, title, r) => `<div><b>${title}</b><div class="num ${r.max < ref * 3 ? "ok" : "bad"}">${r.max.toFixed(4)}</div>
    <canvas id="c${id}"></canvas><div class="mono">${r.events} connect/disconnect events<br>Remaining link nodes ${r.edgeNodesLeft}<br>Total nodes ${r.nodesAfter}</div>
    <button class="btn" data-play="${id}" style="margin-top:6px">Listen</button></div>`;
  $("res").innerHTML =
    cell("a", "Crossfade", a) +
    cell("b", "Hard cut", b) +
    `<p class="hint" style="grid-column:1/3;margin:0">Amplitude (full scale 1.0). The steepest sine step is about ${ref.toFixed(4)}. A click is flagged above 3 times that value. Red marks the largest step.</p>`;
  thumb($("ca"), a.buf, a.at, a.max >= ref * 3);
  thumb($("cb"), b.buf, b.at, b.max >= ref * 3);
  document.querySelectorAll("[data-play]").forEach(
    (el) =>
      (el.onclick = () => {
        if (!ctx) return alert("Select Listen first");
        const s = ctx.createBufferSource();
        s.buffer = bufs[el.dataset.play];
        s.connect(ctx.destination);
        s.start();
      }),
  );
  $("verify").disabled = false;
};
