// A two-channel rolling tape. Copy the held region incrementally while live input keeps running.
import { defineModule, dsp, jack, param } from "@audiorective/core";
import { definePlugin } from "@audiorective/plugin";
const knob = (label: string, value: number) => param.number({ label, default: value, min: 0, max: 1 });
const switcher = (label: string, value = 0, max = 1) => param.number({ label, default: value, min: 0, max, step: 1 });
const Time = defineModule({
  type: "mochi_time",
  title: "Play",
  jacks: {
    left: jack.audioIn(),
    right: jack.audioIn(),
    tempo: jack.audioIn(),
    beat: jack.audioIn(),
    outLeft: jack.audioOut(),
    outRight: jack.audioOut(),
  },
  params: {
    stretch: knob("Stretch", 0.81),
    release: knob("Return", 0.17),
    grain: knob("Grain", 0.28),
    tone: knob("Tone", 0.94),
    echo: knob("Echo", 0.1),
    mix: knob("Mix", 1),
    choice: switcher("Length", 1, 2),
    volume: knob("Volume", 0.72),
    enabled: switcher("Enabled", 1),
    bend: knob("Pull", 0),
    pad: switcher("Live / Freeze / Repeat / Reverse", 0, 3),
    timeOn: switcher("Time curve"),
    levelOn: switcher("Volume curve"),
    bpm: param.number({ label: "Fallback BPM", default: 88, min: 50, max: 190 }),
  },
  dsp: dsp({
    tables: { time: { length: 32 }, level: { length: 32 } },
    state: () => ({
      l: new Float32Array(1048576),
      r: new Float32Array(1048576),
      holdL: new Float32Array(524288),
      holdR: new Float32Array(524288),
      lp: new Float32Array(2),
      frame: 0,
      age: 0,
      mode: 0,
      fade: 0,
      lag: 0,
      warp: 0,
      clock: 0,
      delay: 0,
      old: 0,
      splice: 1,
      gain: 1,
    }),
    sample({ report, inputs, outputs, params: p, state: s, sampleRate: sr, tables }) {
      const beat = (sr * 60) / (inputs.tempo > 0 ? inputs.tempo : p.bpm);
      const beats = p.choice === 0 ? 1 : p.choice === 1 ? 2 : 4;
      const cycle = Math.max(2, Math.min(524288, beat * beats));
      const span = Math.floor(cycle);
      const pos = (((inputs.beat >= 0 ? inputs.beat : s.clock) % beats) * 16) / beats;
      s.clock = (s.clock + 1 / beat) % 4;
      if ((s.frame & 2047) === 0) report({ pos: pos / 16, bpm: (sr * 60) / beat });
      const i = Math.floor(pos);
      const f = pos - i;
      const delay = p.timeOn === 1 ? cycle * (tables.time.at(2 * i) * (1 - f) + tables.time.at(2 * i + 1) * f) : 0;
      const gain = p.levelOn === 1 ? tables.level.at(2 * i) * (1 - f) + tables.level.at(2 * i + 1) * f : 1;
      s.gain += (gain - s.gain) * Math.min(1, 800 / sr);
      if (Math.abs(delay - s.delay) > 17) {
        s.old = s.delay;
        s.splice = 0;
      }
      s.delay = delay;
      s.splice = Math.min(1, s.splice + 250 / sr);
      const n = s.frame;
      s.frame += 1;
      const mode = p.enabled === 1 ? p.pad : 0;
      if (mode > 0 && (mode !== s.mode || s.fade === 0)) {
        s.mode = mode;
        s.age = 0;
        s.fade = 0;
      }
      s.fade = Math.min(1, Math.max(0, s.fade + (mode > 0 ? 1 : -1) / (0.009 * sr)));
      s.warp = Math.min(1, Math.max(0, s.warp + (p.bend > 0.001 ? 1 : -1) / (sr * (p.bend > 0.001 ? 0.037 : 0.025 + p.release * 0.45))));
      if (s.warp > 0) s.lag += p.bend * p.stretch * 0.9 * (1 - s.lag / span);
      else s.lag = 0;
      const len = s.mode === 1 ? Math.max(2, Math.min(span, 2 * Math.floor(((0.024 + 0.232 * p.grain) * sr) / 2))) : span;
      const index = s.age % len;
      const u = s.mode === 3 ? 1 + index : len - index;
      const v = s.mode === 1 ? len - ((index + Math.floor(len / 2)) % len) : len + 1 - u;
      const blend =
        s.mode === 1 ? 0.5 + 0.5 * Math.cos((6.283185307 * index) / len) : 0.5 * Math.max(0, 1 - Math.min(index, len - 1 - index) / (0.002 * sr));
      for (let c = 0; c < 2; c++) {
        const x = c === 0 ? inputs.left : inputs.right;
        if (c === 0) s.l[n & 1048575] = x;
        else s.r[n & 1048575] = x;
        let wet = x;
        for (let k = 0; k < 3; k++) {
          const lag = k === 0 ? delay : k === 1 ? s.old : s.lag;
          const j = Math.floor(lag);
          const a = (n - j) & 1048575;
          const b = (n - j - 1) & 1048575;
          const z = c === 0 ? s.l[a] + (s.l[b] - s.l[a]) * (lag - j) : s.r[a] + (s.r[b] - s.r[a]) * (lag - j);
          wet += (z - wet) * (k === 0 ? 1 : k === 1 ? 1 - s.splice : s.warp);
        }
        if (s.fade > 0) {
          const first = n - s.age - 524288;
          if (s.age < 524288) {
            if (c === 0) s.holdL[s.age] = s.l[(first + s.age) & 1048575];
            else s.holdR[s.age] = s.r[(first + s.age) & 1048575];
          }
          const a = (n - s.age - u) & 1048575;
          const b = (n - s.age - v) & 1048575;
          const x1 = s.age < 524288 ? (c === 0 ? s.l[a] : s.r[a]) : c === 0 ? s.holdL[524288 - u] : s.holdR[524288 - u];
          const x2 = s.age < 524288 ? (c === 0 ? s.l[b] : s.r[b]) : c === 0 ? s.holdL[524288 - v] : s.holdR[524288 - v];
          wet += s.fade * (x1 + blend * (x2 - x1) - wet);
        }
        s.lp[c] += (0.02 + 0.98 * p.tone) * (wet - s.lp[c]);
        const tap = (n - Math.floor(beat * 0.75)) & 1048575;
        wet += Math.max(s.fade, s.warp) * (s.lp[c] - wet + (c === 0 ? s.l[tap] : s.r[tap]) * p.echo * 0.6);
        const y = p.enabled === 0 ? x : ((x + p.mix * (wet * s.gain - x)) * p.volume) / 0.72;
        if (c === 0) outputs.outLeft = y;
        else outputs.outRight = y;
      }
      if (s.fade > 0) s.age += 1;
    },
  }),
});
export default definePlugin({
  kind: "effect",
  au: { manufacturer: "Ryto", subtype: "MoPl" },
  window: { page: "../editor.html", width: 860, height: 600 },
  saved: 0,
  id: "ai.rytho.audiorective.mochi-play",
  name: "Mochi Play",
  vendor: "Rytho",
  voices: 1,
  modules: { fx: Time },
  cables: ({ input, fx, out }) => [
    [input, fx],
    [input.tempo, fx.tempo],
    [input.beat, fx.beat],
    [fx, out],
  ],
  params: {
    stretch: "fx.stretch",
    release: "fx.release",
    grain: "fx.grain",
    tone: "fx.tone",
    echo: "fx.echo",
    mix: "fx.mix",
    choice: "fx.choice",
    volume: "fx.volume",
    enabled: "fx.enabled",
    bend: "fx.bend",
    pad: "fx.pad",
    timeOn: "fx.timeOn",
    levelOn: "fx.levelOn",
    bpm: "fx.bpm",
  },
  data: {
    time: { table: "fx.time", start: Float32Array.from({ length: 32 }, (_, i) => Math.ceil(i / 2) / 32) },
    level: { table: "fx.level", start: Float32Array.from({ length: 32 }, (_, i) => 1 - (1 - Math.ceil(i / 2) / 16) ** 4) },
  },
});
