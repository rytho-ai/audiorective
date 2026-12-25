// packages/effects' Distortion as dsp() kernels. Channels are the voices of one jack: each has its own filters.
// `x2`, `x4`: oversampled-shaper.worklet.ts, the same maths in the same order. `x1`: what the class builds from a WaveShaperNode: the curve as
// 4097 single-precision points with straight lines between them.
import { defineModule, dsp, jack, param } from "@audiorective/core";
import { oversampleStages } from "../../../packages/effects/src/internal/oversampling";

declare const ST: number,
  OWN: number,
  SMOOTH: number,
  J00: Int32Array,
  C00: Float64Array,
  J01: Int32Array,
  C01: Float64Array,
  J10: Int32Array,
  C10: Float64Array,
  J11: Int32Array,
  C11: Float64Array;
declare const N0: number, N1: number;
declare function put(b: Float64Array, w: number, n: number, x: number): void;
declare function dot(j: Int32Array, c: Float64Array, b: Float64Array, base: number): number;
declare function soft(v: number, k: number): number;
declare function point(i: number, k: number, peak: number): number;

const branches = (taps: number[]) => {
  const b: [number, number][][] = [[], []];
  taps.forEach((c, k) => Math.abs(c) > 1e-12 && b[k & 1]!.push([k >> 1, c]));
  return { b, length: (taps.length >> 1) + 1 };
};
const PRELUDE = (own: boolean) => `
const OWN = ${own ? 1 : 0}, SMOOTH = 1 - Math.exp(-1 / (0.003 * sampleRate));
function put(b, w, n, x) { b[w | 0] = x; b[(w + n) | 0] = x; }
function dot(j, c, b, base) { let a = 0; for (let t = 0; t < j.length; t++) a += c[t] * b[(base | 0) - j[t]]; return a; }
function soft(v0, k) { const v = v0 < -1 ? -1 : v0 > 1 ? 1 : v0; return (v * (Math.PI + k)) / (Math.PI + k * Math.abs(v)); }
function point(i, k, peak) { const x = (i * 2) / 4096 - 1, deg = Math.PI / 180; return Math.fround(((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x)) / peak); }
`;
const params = { drive: param.number({ default: 0.4, min: 0, max: 1 }) };
const jacks = { in: jack.audioIn({ voices: true }), out: jack.audioOut({ voices: true }) };
/** The "curve of one's own" of the tests: lopsided, with a flat top. A real one is set through `tables.curve.set`. */
export const ownCurve = (x: number) => Math.min(0.8, Math.tanh(4 * x + 0.35) - 0.3);
const curve = { length: 4097, init: (i: number) => Math.min(0.8, Math.tanh(4 * ((i * 2) / 4096 - 1) + 0.35) - 0.3) };

function oversampled(factor: "2x" | "4x", own: boolean) {
  const st = oversampleStages(factor).map(branches);
  const s1 = st[1] ?? st[0]!;
  const consts = [st[0]!, s1]
    .map(
      (s, i) =>
        `const N${i} = ${s.length};` +
        s.b
          .map((b, k) => `const J${i}${k} = new Int32Array([${b.map((t) => t[0])}]), C${i}${k} = new Float64Array([${b.map((t) => t[1])}]);`)
          .join(""),
    )
    .join("\n");
  const [n0, n1] = [st[0]!.length, s1.length];
  return defineModule({
    type: `distortion-${factor}${own ? "-own" : ""}`,
    title: "Distortion",
    params,
    jacks,
    dsp: dsp({
      prelude: `const ST = ${st.length};\n${consts}\n${PRELUDE(own)}`,
      tables: { curve },
      // made from text, because the lengths differ from one factor to the other
      state: new Function(
        `return { drive: -1, w0: 0, w1: 0, u0: new Float64Array(${2 * n0}), e0: new Float64Array(${2 * n0}), o0: new Float64Array(${2 * n0}), u1: new Float64Array(${2 * n1}), e1: new Float64Array(${2 * n1}), o1: new Float64Array(${2 * n1}) };`,
      ) as () => {
        drive: number;
        w0: number;
        w1: number;
        u0: Float64Array;
        e0: Float64Array;
        o0: Float64Array;
        u1: Float64Array;
        e1: Float64Array;
        o1: Float64Array;
      },
      sample({ inputs, outputs, params, state: s, tables }) {
        if (s.drive < 0) s.drive = params.drive;
        s.drive += (params.drive - s.drive) * SMOOTH;
        const k = s.drive * 100;
        const x = OWN > 0 ? inputs.in * Math.exp(s.drive * 2.763102111592855) : inputs.in;
        const was0 = s.w0;
        s.w0 = was0 + 1 === N0 ? 0 : was0 + 1;
        put(s.u0, s.w0, N0, x);
        let y0 = 0;
        let y1 = 0;
        for (let half = 0; half < 2; half++) {
          const a = 2 * (half < 1 ? dot(J00, C00, s.u0, s.w0 + N0) : dot(J01, C01, s.u0, s.w0 + N0));
          let y = 0;
          if (ST > 1) {
            const was1 = s.w1;
            s.w1 = was1 + 1 === N1 ? 0 : was1 + 1;
            put(s.u1, s.w1, N1, a);
            let hi = 2 * dot(J10, C10, s.u1, s.w1 + N1);
            let lo = 2 * dot(J11, C11, s.u1, s.w1 + N1);
            if (OWN > 0) {
              const p0 = ((hi < -1 ? -1 : hi > 1 ? 1 : hi) + 1) * 2048;
              const i0 = Math.min(4095, Math.floor(p0));
              const p1 = ((lo < -1 ? -1 : lo > 1 ? 1 : lo) + 1) * 2048;
              const i1 = Math.min(4095, Math.floor(p1));
              hi = tables.curve.at(i0) + (tables.curve.at(i0 + 1) - tables.curve.at(i0)) * (p0 - i0);
              lo = tables.curve.at(i1) + (tables.curve.at(i1 + 1) - tables.curve.at(i1)) * (p1 - i1);
            } else {
              hi = soft(hi, k);
              lo = soft(lo, k);
            }
            put(s.e1, s.w1, N1, hi);
            y = dot(J10, C10, s.e1, s.w1 + N1) + dot(J11, C11, s.o1, was1 + N1);
            put(s.o1, s.w1, N1, lo);
          } else if (OWN > 0) {
            const p0 = ((a < -1 ? -1 : a > 1 ? 1 : a) + 1) * 2048;
            const i0 = Math.min(4095, Math.floor(p0));
            y = tables.curve.at(i0) + (tables.curve.at(i0 + 1) - tables.curve.at(i0)) * (p0 - i0);
          } else y = soft(a, k);
          if (half < 1) y0 = y;
          else y1 = y;
        }
        put(s.e0, s.w0, N0, y0);
        outputs.out = dot(J00, C00, s.e0, s.w0 + N0) + dot(J01, C01, s.o0, was0 + N0);
        put(s.o0, s.w0, N0, y1);
      },
    }),
  });
}

function plain(own: boolean) {
  return defineModule({
    type: `distortion-1x${own ? "-own" : ""}`,
    title: "Distortion",
    params,
    jacks,
    dsp: dsp({
      prelude: PRELUDE(own),
      tables: { curve },
      state: () => ({ drive: -1, at: -1, gain: 1, k: 0, peak: 1 }),
      sample({ inputs, outputs, params, state: s, tables }) {
        if (s.drive < 0) s.drive = params.drive;
        if (Math.abs(params.drive - s.drive) < 1e-6) s.drive = params.drive;
        else s.drive += (params.drive - s.drive) * SMOOTH;
        if (s.drive !== s.at) {
          s.at = s.drive;
          s.k = s.drive * 100;
          s.peak = ((3 + s.k) * 20 * (Math.PI / 180)) / (Math.PI + s.k);
          s.gain = Math.pow(10, (24 * s.drive) / 20);
        }
        const x = OWN > 0 ? Math.fround(inputs.in * Math.fround(s.gain)) : inputs.in;
        // single precision, as Chromium's node rounds it: the curve is steep enough for that to show
        const p = (x < -1 ? 0 : x > 1 ? 2 : Math.fround(x + 1)) * 2048;
        const i = Math.min(4095, Math.floor(p));
        const a = OWN > 0 ? tables.curve.at(i) : point(i, s.k, s.peak);
        const b = OWN > 0 ? tables.curve.at(i + 1) : point(i + 1, s.k, s.peak);
        outputs.out = a + (b - a) * (p - i);
      },
    }),
  });
}
export const variants = {
  x1: plain(false),
  x1own: plain(true),
  x2: oversampled("2x", false),
  x4: oversampled("4x", false),
  x2own: oversampled("2x", true),
  x4own: oversampled("4x", true),
};
