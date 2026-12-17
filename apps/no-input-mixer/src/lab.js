import { registerWorklet } from "@audiorective/core";
import { openAudio } from "@audiorective/sound-atlas/audio";
// A no-input mixer: the only "source" is the mixer's own output, routed back in.
// Web Audio only allows a cycle if a DelayNode sits in it (and clamps that delay to >= 128 samples).
const NCH = 3,
  MID_HZ = [700, 1200, 2400],
  PROBE_AMP = 0.01;
const DEFAULTS = () => ({ delay: 0.0053, master: 0.2, chs: [0, 1, 2].map(() => ({ gain: 0.8, low: 0, mid: 0, high: 0, send: 0 })) });

function buildMixer(ctx, p, probe = false) {
  const g = (v) => {
    const n = ctx.createGain();
    n.gain.value = v;
    return n;
  };
  const m = { ctx, chs: [] };
  m.bus = g(1); // every send lands here
  m.shaper = ctx.createWaveShaper(); // tanh: stands in for the circuit saturating (simulated)
  m.shaper.curve = Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i - 1024) / 512));
  m.cut = g(1); // the "Cut feedback" switch
  m.delay = ctx.createDelay(0.2);
  m.delay.delayTime.value = p.delay;
  m.bus.connect(m.shaper);
  m.shaper.connect(m.cut);
  m.cut.connect(m.delay);
  m.sum = g(1);
  m.master = g(p.master);
  for (let i = 0; i < NCH; i++) {
    const c = p.chs[i],
      f = (type, hz, db, q) => {
        const n = ctx.createBiquadFilter();
        n.type = type;
        n.frequency.value = hz;
        n.gain.value = db;
        if (q) n.Q.value = q;
        return n;
      };
    const ch = {
      gain: g(c.gain),
      low: f("lowshelf", 200, c.low),
      mid: f("peaking", MID_HZ[i], c.mid, 1.2),
      high: f("highshelf", 3500, c.high),
      send: g(c.send),
      post: g(1),
    };
    m.delay.connect(ch.gain);
    ch.gain.connect(ch.low);
    ch.low.connect(ch.mid);
    ch.mid.connect(ch.high);
    ch.high.connect(ch.post);
    ch.post.connect(ch.send);
    ch.send.connect(m.bus);
    ch.post.connect(m.sum);
    m.chs.push(ch);
  }
  if (probe) {
    m.bus.connect(ctx.destination);
    return m;
  }
  const nb = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate),
    d = nb.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const ns = ctx.createBufferSource();
  ns.buffer = nb;
  ns.loop = true;
  ns.connect(g(0.0003)).connect(m.bus);
  ns.start(); // simulated circuit hiss, about -70 dB
  m.sum.connect(m.master);
  const lim = ctx.createDynamicsCompressor();
  lim.threshold.value = -14;
  lim.knee.value = 0;
  lim.ratio.value = 20;
  lim.attack.value = 0.002;
  const clip = ctx.createWaveShaper();
  clip.curve = m.shaper.curve;
  const outG = g(0.5);
  m.master.connect(lim);
  lim.connect(clip);
  clip.connect(outG);
  outG.connect(ctx.destination);
  m.out = outG;
  return m;
}

// Impulse probe: inject a tiny click at the loop bus in an offline copy of the *current* settings
// and see when and how loud it comes back around. Gives measured loop delay and small-signal loop gain.
async function probeLoop(p) {
  const SR = 48000,
    N = 8192,
    oc = new OfflineAudioContext(1, N, SR),
    m = buildMixer(oc, p, true);
  const b = oc.createBuffer(1, 1, SR);
  b.getChannelData(0)[0] = PROBE_AMP;
  const s = oc.createBufferSource();
  s.buffer = b;
  s.connect(m.bus);
  s.start(0);
  const d = (await oc.startRendering()).getChannelData(0);
  let on = 0,
    pk = 0;
  while (on < N - 1 && Math.abs(d[++on]) < 1e-9); // first sample of the echo (the probe is noise-free, so silence is exact zero)
  if (on >= N - 1) return { samples: 0, ms: 0, gain: 0 };
  for (let i = on; i < Math.min(N, on + 96); i++) pk = Math.max(pk, Math.abs(d[i]));
  const at = on;
  return { samples: at, ms: (at / SR) * 1000, gain: pk / PROBE_AMP };
}

// Per-sample meter that also counts NaN/Infinity, which a runaway loop can produce.
const METER_WORKLET = `
class M extends AudioWorkletProcessor {
  constructor() { super(); this.n = 0; this.s = 0; this.p = 0; this.bad = 0; }
  process(ins) { const x = ins[0][0];
    if (x) { for (let i = 0; i < x.length; i++) { const v = x[i]; if (!Number.isFinite(v)) { this.bad++; continue; } this.s += v * v; const a = Math.abs(v); if (a > this.p) this.p = a; }
      this.n += x.length;
      if (this.n >= 480) { this.port.postMessage({ rms: Math.sqrt(this.s / this.n), peak: this.p, bad: this.bad }); this.n = 0; this.s = 0; this.p = 0; } }
    return true; }
}
registerProcessor("meter", M);`;

const $ = (id) => document.getElementById(id);
const P = DEFAULTS();
let ctx,
  mx,
  analyser,
  loopLv = { rms: 0, peak: 0, bad: 0 },
  mastLv = { rms: 0, peak: 0, bad: 0 },
  cutOn = false,
  rec = null,
  tailPts = [];
const SL = [
  ["gain", "Gain", 0, 1.5, 0.01],
  ["low", "Low", -18, 18, 0.5],
  ["mid", "Mid", -18, 18, 0.5],
  ["high", "High", -18, 18, 0.5],
  ["send", "Send", 0, 1, 0.01],
];
const PRESETS = {
  drone: {
    delay: 0.0107,
    chs: [
      { gain: 1, low: 9, mid: 0, high: -9, send: 0.5 },
      { gain: 0.8, low: 4, mid: 0, high: -6, send: 0.2 },
      { gain: 0.8, low: 0, mid: 0, high: 0, send: 0 },
    ],
  },
  squeal: {
    delay: 0.0053,
    chs: [
      { gain: 1, low: -12, mid: 3, high: 12, send: 0.45 },
      { gain: 1, low: -10, mid: 8, high: 9, send: 0.35 },
      { gain: 0.8, low: 0, mid: 10, high: 12, send: 0.3 },
    ],
  },
  calm: { delay: 0.0053, chs: [0, 1, 2].map(() => ({ gain: 0.8, low: 0, mid: 0, high: 0, send: 0 })) },
};

// ---- build the board ----
const sliders = {};
function fader(label, min, max, step, val, cls, onInput) {
  const d = document.createElement("div");
  d.className = "fd " + (cls || "");
  d.innerHTML = `<output></output><input type="range" min="${min}" max="${max}" step="${step}" value="${val}"><span>${label}</span>`;
  const inp = d.querySelector("input"),
    out = d.querySelector("output");
  const upd = () => {
    out.textContent = (+inp.value).toFixed(step < 0.1 && max <= 1.5 ? 2 : 1);
  };
  upd();
  inp.oninput = () => {
    upd();
    onInput(+inp.value);
  };
  d.set = (v) => {
    inp.value = v;
    upd();
  };
  return d;
}
const board = $("board");
for (let i = 0; i < NCH; i++) {
  const s = document.createElement("div");
  s.className = "strip";
  s.innerHTML = `<h3>CH ${i + 1}</h3><div class="faders"></div>`;
  for (const [k, label, min, max, step] of SL) {
    const f = fader(label, min, max, step, P.chs[i][k], k === "send" ? "send" : "", (v) => {
      P.chs[i][k] = v;
      apply(i, k);
    });
    sliders[i + k] = f;
    s.querySelector(".faders").append(f);
  }
  board.append(s);
}
const ms = document.createElement("div");
ms.className = "strip master";
ms.innerHTML = `<h3>MASTER</h3><div class="faders"></div>`;
sliders.master = fader("Master", 0, 0.6, 0.01, P.master, "", (v) => {
  P.master = v;
  apply();
});
sliders.delay = fader("Delay ms", 0, 40, 0.1, P.delay * 1000, "", (v) => {
  P.delay = v / 1000;
  apply();
});
ms.querySelector(".faders").append(sliders.master, sliders.delay);
board.append(ms);

function apply(i, k) {
  if (!mx) return scheduleProbe();
  const t = ctx.currentTime,
    set = (prm, v) => prm.setTargetAtTime(v, t, 0.01);
  if (i === undefined) {
    set(mx.master.gain, P.master);
    set(mx.delay.delayTime, P.delay);
  } else {
    const c = mx.chs[i],
      v = P.chs[i][k];
    ({
      gain: () => set(c.gain.gain, v),
      send: () => set(c.send.gain, v),
      low: () => set(c.low.gain, v),
      mid: () => set(c.mid.gain, v),
      high: () => set(c.high.gain, v),
    })[k]();
  }
  scheduleProbe();
}
function syncUI() {
  P.chs.forEach((c, i) => SL.forEach(([k]) => sliders[i + k].set(c[k])));
  sliders.master.set(P.master);
  sliders.delay.set(P.delay * 1000);
}
document.querySelectorAll("[data-pre]").forEach(
  (b) =>
    (b.onclick = () => {
      const pr = PRESETS[b.dataset.pre];
      P.delay = pr.delay;
      pr.chs.forEach((c, i) => Object.assign(P.chs[i], c));
      syncUI();
      if (mx) {
        apply();
        P.chs.forEach((c, i) => SL.forEach(([k]) => apply(i, k)));
      }
      if (cutOn && b.dataset.pre !== "calm") toggleCut();
    }),
);

// ---- audio ----
async function start() {
  ctx = openAudio();
  mx = buildMixer(ctx, P);
  analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  mx.out.connect(analyser);
  await registerWorklet(ctx, "meter", METER_WORKLET);
  const tap = (node, fn) => {
    const w = new AudioWorkletNode(ctx, "meter"),
      z = ctx.createGain();
    z.gain.value = 0;
    node.connect(w);
    w.connect(z).connect(ctx.destination);
    w.port.onmessage = (e) => fn(e.data);
  };
  tap(mx.bus, (d) => {
    loopLv = d;
  });
  tap(mx.master, (d) => {
    mastLv = d;
    if (rec) onTail(d);
  });
  $("start").hidden = true;
  $("cut").disabled = false;
  scheduleProbe();
  window.__mx = {
    P,
    peak: () => {
      const a = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(a);
      return a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    },
    loop: () => loopLv,
    master: () => mastLv,
    probe: () => probeLoop(P),
    tail: () => tailPts,
  };
}
$("startBtn").onclick = start;
$("poke").onclick = () => {
  if (!mx) return;
  const b = ctx.createBuffer(1, 1, ctx.sampleRate);
  b.getChannelData(0)[0] = 0.05;
  const s = ctx.createBufferSource();
  s.buffer = b;
  s.connect(mx.bus);
  s.start();
};

// ---- measured loop numbers ----
let probeTimer;
function scheduleProbe() {
  clearTimeout(probeTimer);
  probeTimer = setTimeout(runProbe, 120);
}
async function runProbe() {
  const r = await probeLoop(P);
  if (!r.samples) {
    $("vDelay").textContent = P.delay * 1000 < 2.67 ? "≥ 2.67 ms" : (P.delay * 1000).toFixed(2) + " ms";
    $("probe").innerHTML = "No return signal. All three sends are 0, so the loop is open.<br>Raise a red Send fader to hear feedback.";
    return;
  }
  const want = P.delay * 48000,
    db = 20 * Math.log10(Math.max(r.gain, 1e-6));
  $("vDelay").textContent = r.ms.toFixed(2) + " ms";
  $("probe").innerHTML =
    `Delay setting ${want.toFixed(0)} samples (${(P.delay * 1000).toFixed(1)} ms)<br>Measured delay <b>${r.samples} samples (${r.ms.toFixed(2)} ms)</b>` +
    `<br>Extra delay ${Math.round(r.samples - want)} samples` +
    `<br>First return gain <b>${r.gain.toFixed(2)} (${db.toFixed(1)} dB)</b> ` +
    (r.gain >= 1 ? `<span class="bad">≥ 1 · Pulse amplified</span>` : `<span class="ok">&lt; 1 · Pulse attenuated</span>`);
}

// ---- cut the loop and watch the tail ----
function toggleCut() {
  cutOn = !cutOn;
  const t = ctx.currentTime;
  mx.cut.gain.cancelScheduledValues(t);
  mx.cut.gain.setTargetAtTime(cutOn ? 0 : 1, t, cutOn ? 0.005 : 0.02);
  $("cut").textContent = cutOn ? "Reconnect" : "Cut feedback";
  $("vGate").textContent = cutOn ? "Disconnected" : "Connected";
  if (cutOn) {
    rec = { t0: ctx.currentTime, start: db(mastLv.rms) };
    tailPts = [];
  } else rec = null;
  if (cutOn) $("tail").textContent = "Measuring…";
}
$("cut").onclick = () => {
  if (mx) toggleCut();
};
const db = (v) => 20 * Math.log10(Math.max(v, 1e-6));
function onTail(d) {
  const t = ctx.currentTime - rec.t0,
    l = db(d.rms);
  tailPts.push([t, l]);
  const floor = Math.max(rec.start - 60, -90);
  if (t > 1.2 || (l < floor && t > 0.02)) {
    const hit = tailPts.find((q) => q[1] < floor),
      quiet = rec.start < -60;
    $("tail").innerHTML = quiet
      ? "The signal was already quiet (" + rec.start.toFixed(0) + " dB). Raise a Send fader first."
      : `Before cut ${rec.start.toFixed(1)} dB. Fell below ${floor.toFixed(0)} dB in <b>${hit ? (hit[0] * 1000).toFixed(0) + " ms" : "Over 1.2 s"}</b> (Loop delay ${(P.delay * 1000).toFixed(1)} ms).`;
    rec = null;
    drawPlot();
  }
}
function drawPlot() {
  const c = $("plot"),
    x = c.getContext("2d"),
    r = c.getBoundingClientRect(),
    d = devicePixelRatio || 1;
  c.width = r.width * d;
  c.height = r.height * d;
  x.scale(d, d);
  const w = r.width,
    h = r.height;
  x.strokeStyle = "#a7aea8";
  for (const v of [-20, -40, -60, -80]) {
    x.beginPath();
    x.moveTo(0, (-v / 100) * h);
    x.lineTo(w, (-v / 100) * h);
    x.stroke();
  }
  x.fillStyle = "#5d6763";
  x.font = "10px Space Mono";
  x.fillText("0 dB", 3, 11);
  x.fillText("-60", 3, h * 0.6 - 2);
  x.fillText("0.2 s", w - 34, h - 4);
  x.strokeStyle = "#dc4528";
  x.lineWidth = 2;
  x.beginPath();
  tailPts.forEach(([t, l], i) => {
    const px = Math.min(t / 0.2, 1) * w,
      py = Math.min(h, (-l / 100) * h);
    if (i) x.lineTo(px, py);
    else x.moveTo(px, py);
  });
  x.stroke();
}

// ---- live drawing ----
const sc = $("scope"),
  sg = sc.getContext("2d");
function frame() {
  const r = sc.getBoundingClientRect(),
    d = devicePixelRatio || 1;
  if (sc.width !== r.width * d) {
    sc.width = r.width * d;
    sc.height = r.height * d;
    sg.setTransform(d, 0, 0, d, 0, 0);
  }
  const w = r.width,
    h = r.height;
  sg.clearRect(0, 0, w, h);
  sg.strokeStyle = "#a7aea8";
  sg.beginPath();
  sg.moveTo(0, h / 2);
  sg.lineTo(w, h / 2);
  sg.stroke();
  if (analyser) {
    const a = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(a);
    sg.beginPath();
    for (let i = 0; i < w; i++) {
      const v = a[Math.floor((i / w) * 1024)];
      if (i) sg.lineTo(i, h / 2 - v * h * 1.6);
      else sg.moveTo(i, h / 2 - v * h * 1.6);
    }
    sg.strokeStyle = "#25645f";
    sg.lineWidth = 1.5;
    sg.stroke();
    const l = db(loopLv.rms);
    $("lvl").style.width = Math.max(0, ((l + 80) / 80) * 100) + "%";
    $("lvl").style.background = l > -6 ? "#dc4528" : "#25645f";
    $("lvlTxt").innerHTML = `Loop level ${l.toFixed(1)} dB Master peak ${mastLv.peak.toFixed(3)} NaN/∞ ${mastLv.bad + loopLv.bad} `;
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
scheduleProbe();
