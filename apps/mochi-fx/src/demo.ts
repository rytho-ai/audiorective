// Render a seamless four-bar source once. BufferPlayer loops the PCM on the audio clock.
export function demo(audio: BaseAudioContext, bpm: number, part: number) {
  const sr = 32000,
    q = 60 / bpm,
    L = Math.round(16 * q * sr);
  const b = audio.createBuffer(2, L, sr),
    left = b.getChannelData(0),
    right = b.getChannelData(1);
  let state = 12781;
  function noise() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  }
  const tau = Math.PI * 2;
  function hit(kind: string, beat: number, n: number, vol: number, len: number, pan = 0) {
    if ((part === 1 && kind !== "ep") || (part === 2 && ["ep", "bass"].includes(kind)) || (part === 3 && kind !== "bass")) return;
    const start = Math.floor(beat * q * sr),
      duration = q * len,
      hz = 440 * 2 ** ((n - 69) / 12);
    let prev = 0;
    for (let j = 0; j < duration * sr; j++) {
      const t = j / sr,
        ph = tau * hz * t,
        idx = (j + start) % L;
      let y = 0;
      if (kind === "ep") {
        y = Math.sin(ph + (0.24 + 1.2 * Math.exp(-13 * t)) * Math.sin(2 * ph)) + 0.24 * Math.sin(ph * 1.003);
        y *= Math.exp(-1.95 * t) * Math.min(1, 230 * t);
      } else if (kind === "bass") y = Math.tanh(1.35 * Math.sin(ph) + 0.21 * Math.sin(2 * ph)) * Math.exp(-1.4 * t) * Math.min(1, 65 * t);
      else if (kind === "kick") y = Math.sin(tau * (46 * t + 2.8 * (1 - Math.exp(-44 * t)))) * Math.exp(-10 * t);
      else {
        const r = noise();
        y = kind === "hat" ? (r - prev) * Math.exp(-48 * t) : r * 0.72 * Math.exp(-20 * t) + 0.43 * Math.sin(tau * 192 * t) * Math.exp(-26 * t);
        prev = r;
      }
      y *= vol * Math.min(1, Math.max(0, (duration - t) * 42));
      left[idx] += y * (1 - pan);
      right[idx] += y * (1 + pan);
    }
  }
  const changes = [
    [41, 57, 60, 64, 67],
    [40, 55, 59, 62, 67],
    [38, 53, 57, 60, 64],
    [43, 53, 57, 59, 64],
  ];
  for (let k = 0; k < 4; k++) {
    const h = k * 4,
      [bass, ...chord] = changes[k];
    for (const [at, weight, length] of [
      [0, 1, 2.2],
      [2.57, 0.63, 0.85],
    ]) {
      chord.forEach((m, n) => hit("ep", h + at + n * 0.017, m, 0.087 * weight, length, (n - 1.5) * 0.2));
    }
    hit("bass", h, bass, 0.185, 1.38);
    hit("bass", h + 1.78, bass + 7, 0.125, 0.42);
    hit("bass", h + 2.56, bass, 0.16, 1.18);
    for (const x of [0, 1.78, 2.55, ...(k % 2 ? [3.77] : [])]) hit("kick", h + x, 0, x === 0 ? 0.35 : 0.25, 0.5);
    for (const x of [1.025, 3.025]) hit("rim", h + x, 0, 0.19, 0.32);
    for (let i = 0; i < 8; i++) hit("hat", h + i * 0.5 + (i % 2 ? 0.055 : 0), 0, i % 2 ? 0.032 : 0.055, 0.19, i % 2 ? 0.25 : -0.22);
    const motif = [
      [76, 72],
      [71, 67],
      [69, 72],
      [71, 74],
    ][k];
    motif.forEach((m, i) => hit("ep", h + 1.54 + i * 0.75, m, 0.052, 1.6, 0.22));
  }
  return b;
}
