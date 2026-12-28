// Render four bars on the selected tempo grid. Every tail folds into the start
// so that the first pass and every repeat share the same room sound.
const sr = 32000;
const tau = 2 * Math.PI;
// A shared sine table keeps the initial render short even at slow tempos.
const wave = Float32Array.from({ length: 2049 }, (_, i) => Math.sin((tau * i) / 2048));
function sin(phase: number) {
  const index = phase * (2048 / tau),
    a = Math.floor(index),
    i = a & 2047;
  return wave[i] + (wave[i + 1] - wave[i]) * (index - a);
}
const pitch = (note: number) => 440 * 2 ** ((note - 69) / 12);

export function demo(audio: BaseAudioContext, bpm: number, part: number) {
  const beat = 60 / bpm;
  const size = Math.round(16 * beat * sr);
  const buffer = audio.createBuffer(2, size, sr);
  const l = buffer.getChannelData(0),
    r = buffer.getChannelData(1);

  function voice(at: number, seconds: number, gain: number, pan: number, sample: (t: number) => number) {
    let i = Math.round(at * beat * sr);
    const length = Math.ceil(seconds * sr);
    for (let j = 0; j < length; j++) {
      if (i === size) i = 0;
      const v = gain * sample(j / sr) * Math.min(1, (length - j) / 320);
      l[i] += v * (1 - pan);
      r[i++] += v * (1 + pan);
    }
  }

  if (part === 0 || part === 1) {
    // Rolled electric piano voicings with a soft, slightly inharmonic tine.
    function chord(at: number, gate: number, weight: number, notes: number[]) {
      notes.forEach((note, k) => {
        const hz = pitch(note),
          hold = gate * beat;
        voice(at + 0.012 * k, hold + 0.36, weight * [0.063, 0.053, 0.055, 0.054][k], [-0.27, 0.41, -0.51, 0.29][k], (t) => {
          const p = tau * hz * t;
          const tine = 0.46 * Math.exp(-14 * t) * sin(p * 3.004);
          const body = sin(p + tine) + 0.35 * sin(p * 1.0031) + 0.21 * sin(p * 2 + tine);
          return body * Math.min(1, t * 165) * Math.exp(-1.31 * t - 13 * Math.max(0, t - hold));
        });
      });
    }
    const abMaj9 = [55, 60, 63, 70],
      gm9 = [53, 58, 62, 69],
      fm9 = [56, 60, 63, 67];
    chord(0.018, 1.72, 1, abMaj9);
    chord(2.53, 0.52, 0.62, [55, 60, 63, 65]);
    chord(3.81, 1.43, 0.93, gm9);
    chord(5.59, 0.24, 0.48, gm9);
    chord(6.07, 1.28, 0.87, [52, 58, 61, 67]);
    chord(8.02, 1.83, 1, fm9);
    chord(10.32, 0.68, 0.65, fm9);
    chord(11.83, 1.57, 0.9, [56, 60, 62, 67]);
    chord(14.04, 1.16, 0.85, [55, 58, 62, 65]);

    // A muted pluck answers the chords. Let the last pickup lead back into bar one.
    const melody = [
      [0.09, 75, 0.8, 1],
      [0.83, 72, 0.42, 0.79],
      [1.57, 70, 0.37, 0.73],
      [1.85, 72, 0.93, 0.89],
      [3.58, 67, 0.29, 0.58],
      [4.07, 70, 0.62, 0.89],
      [4.84, 74, 0.62, 0.93],
      [5.6, 77, 0.33, 0.72],
      [6.09, 76, 0.64, 0.88],
      [6.83, 73, 0.39, 0.68],
      [7.56, 72, 0.3, 0.53],
      [8.08, 75, 0.79, 1],
      [8.83, 72, 0.42, 0.78],
      [9.55, 70, 0.3, 0.69],
      [9.83, 68, 1.09, 0.88],
      [11.59, 67, 0.28, 0.57],
      [12.1, 65, 0.74, 0.84],
      [12.82, 62, 0.5, 0.65],
      [13.57, 65, 0.38, 0.66],
      [14.09, 67, 1.04, 0.87],
      [15.56, 70, 0.24, 0.51],
      [15.81, 72, 0.26, 0.58],
    ];
    for (const [at, n, gate, weight] of melody) {
      const hz = pitch(n);
      const hold = gate * beat;
      voice(at, hold + 0.31, 0.081 * weight, -0.17, (t) => {
        const p = tau * hz * t + 0.39 * (1 - Math.exp(-79 * t)) + 0.095 * sin(28 * t);
        const pick = Math.exp(-18 * t) * (0.45 * sin(3.007 * p) + 0.19 * sin(5.013 * p) + 0.11 * sin(7.015 * p));
        return (
          (sin(p) + 0.28 * sin(p * 2.002) + pick + 0.46 * sin(p * 0.499)) * Math.min(1, t * 290) * Math.exp(-3.1 * t - 19 * Math.max(0, t - hold))
        );
      });
    }
    // Sparing high harmonics leave space for the lead.
    for (const [at, n] of [
      [2.57, 75],
      [2.86, 79],
      [3.055, 82],
      [7.11, 79],
      [7.33, 76],
      [10.61, 75],
      [10.86, 79],
      [11.05, 84],
      [14.56, 77],
      [14.84, 74],
    ]) {
      const hz = pitch(n);
      voice(at, 0.81, 0.032, 0.48, (t) => {
        const p = tau * hz * t;
        return Math.min(1, t * 170) * Math.exp(-5 * t) * (sin(p) + 0.24 * sin(2.005 * p) + 0.17 * Math.exp(-15 * t) * sin(4.12 * p));
      });
    }
    // Cross-feed short reflections and two quiet, tempo-locked echoes.
    function soften(dry: Float32Array) {
      const send = new Float32Array(size);
      // Prime the filter from the end of the phrase before writing sample zero.
      let y = 0;
      for (let i = -32; i < size; i++) {
        y += 0.36 * (dry[i < 0 ? i + size : i] - y);
        if (i >= 0) send[i] = y;
      }
      return send;
    }
    const sendL = soften(l),
      sendR = soften(r);
    for (const [delay, a, b] of [
      [0.016, 0.19, -0.06],
      [0.027, -0.07, 0.23],
      [0.041, -0.14, 0.09],
      [0.063, 0.091, -0.14],
      [0.081, 0.12, 0.034],
      [0.114, -0.04, 0.09],
      [0.149, 0.07, -0.08],
      [0.179, -0.06, 0.046],
      [beat * 0.75, 0.064, 0.169],
      [beat * 1.5, 0.095, 0.012],
    ]) {
      let j = size - Math.round(delay * sr);
      for (let i = 0; i < size; i++) {
        l[i] += a * sendR[j];
        r[i] += b * sendL[j];
        if (++j === size) j = 0;
      }
    }
  }
  if (part === 0 || part === 3) {
    // Short fretted responses in the gaps between the downbeats.
    const bass = [
      [0, 44, 1.31, 1],
      [1.78, 39, 0.33, 0.66],
      [2.51, 44, 0.69, 0.87],
      [3.55, 46, 0.26, 0.59],
      [4, 43, 1.5, 0.96],
      [5.73, 38, 0.2, 0.54],
      [6, 36, 1.21, 1],
      [7.51, 40, 0.4, 0.7],
      [8, 41, 1.56, 1],
      [9.81, 48, 0.34, 0.61],
      [10.3, 41, 0.69, 0.81],
      [11.55, 43, 0.32, 0.62],
      [12, 34, 1.38, 1],
      [13.57, 41, 0.32, 0.67],
      [14, 39, 0.86, 0.95],
      [15.54, 43, 0.31, 0.62],
    ];
    for (const [at, n, gate, weight] of bass) {
      const hz = pitch(n),
        hold = gate * beat;
      voice(at + 0.017, hold + 0.14, 0.164 * weight, 0, (t) => {
        const p = tau * hz * t + 0.33 * (1 - Math.exp(-47 * t));
        const body = sin(p) + 0.33 * sin(2 * p) + 0.15 * sin(3 * p) * Math.exp(-4 * t) + 0.07 * sin(5 * p) * Math.exp(-18 * t);
        return body * Math.min(1, t * 110) * Math.exp(-1.41 * t - 38 * Math.max(0, t - hold));
      });
    }
  }
  if (part === 0 || part === 2) {
    let seed = 12781;
    function noise() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 2147483648 - 1;
    }
    for (const at of [0, 1.78, 2.51, 4, 4.83, 6, 6.82, 8, 9.81, 10.3, 11.54, 12, 13.56, 14, 14.83]) {
      voice(at, 0.46, at % 4 === 0 ? 0.38 : Number.isInteger(at) ? 0.32 : 0.25, 0, (t) => {
        const p = tau * (49 * t + 1.75 * (1 - Math.exp(-57 * t)));
        return (0.93 * sin(p) + 0.12 * sin(2 * p) + 0.13 * noise() * Math.exp(-140 * t)) * Math.min(1, t * 560) * Math.exp(-10.8 * t);
      });
    }
    for (let k = 0; k < 4; k++) {
      const h = k * 4;
      for (const offset of [1.035, 3.044, ...(k % 2 === 1 ? [2.78] : [])]) {
        const weight = offset === 2.78 ? 0.26 : offset > 3 ? 0.98 : 0.89;
        let low = 0;
        voice(h + offset, 0.32, 0.158 * weight, -0.06, (t) => {
          low += 0.35 * (noise() - low);
          const shell = sin(tau * (184 * t + 0.31 * (1 - Math.exp(-84 * t)))) + 0.38 * sin(tau * 367 * t);
          return (shell * Math.exp(-39 * t) + low * 1.67 * Math.exp(-16 * t)) * Math.min(1, t * 800);
        });
        for (const lag of [0.009, 0.016, 0.025]) {
          let prev = 0;
          voice(h + offset + lag / beat, 0.19, 0.031 * weight, lag === 0.016 ? -0.4 : 0.35, (t) => {
            const x = noise(),
              v = x - prev;
            prev = x;
            return v * Math.min(1, t * 1200) * Math.exp(-(lag === 0.025 ? 27 : 105) * t);
          });
        }
      }
      for (const tick of [1.79, 3.8]) {
        let last = 0;
        voice(h + tick, 0.12, 0.024, 0.53, (t) => {
          const n = noise(),
            d = n - last;
          last = n;
          return d * Math.min(1, t * 87) * Math.exp(-42 * t);
        });
      }
      const accents = [0.8, 0.47, 0.62, 0.43, 0.87, 0.56, 0.55, k % 2 === 1 ? 0.83 : 0.49];
      accents.forEach((weight, i) => {
        const open = i === 7 && k % 2 === 1;
        let prev = 0;
        voice(h + i * 0.5 + (i % 2 ? 0.049 : 0.009) + 0.006 * noise(), open ? 0.32 : 0.125, 0.042 * weight, i % 2 ? 0.4 : -0.31, (t) => {
          const x = noise(),
            v = x - prev;
          prev = x;
          return v * Math.min(1, t * 700) * Math.exp(-(open ? 16 : 52) * t);
        });
      });
    }
  }
  return buffer;
}
