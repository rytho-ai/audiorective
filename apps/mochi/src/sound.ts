// A file becomes what the engine eats: mono, 48 kHz, an even loudness, soft ends.
export const OWN_MAX = 1048576;
const RATE = 48000;
export interface Own {
  name: string;
  data: Float32Array;
  cut: boolean;
}

export async function readSound(file: File): Promise<Own> {
  const bytes = await file.arrayBuffer();
  const audio = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
  const whole = audio.getChannelData(0).slice();
  for (let c = 1; c < audio.numberOfChannels; c++) audio.getChannelData(c).forEach((x, i) => (whole[i]! += x));
  return chew(whole, file.name.replace(/\.[^.]+$/, "").slice(0, 60) || "sound");
}
/** A recording of the rabbit itself, at whatever rate it was made. */
export async function readTake(data: Float32Array, rate: number, name: string): Promise<Own> {
  if (rate === RATE || !data.length) return chew(data, name);
  const c = new OfflineAudioContext(1, Math.min(OWN_MAX, Math.ceil((data.length * RATE) / rate)), RATE);
  const b = new AudioBuffer({ length: data.length, sampleRate: rate });
  b.getChannelData(0).set(data);
  const s = new AudioBufferSourceNode(c, { buffer: b });
  s.connect(c.destination);
  s.start();
  return chew((await c.startRendering()).getChannelData(0), name);
}
function chew(whole: Float32Array, name: string): Own {
  // leave out silence before and after, so every place on the rabbit has something to eat
  let top = 0;
  for (const x of whole) top = Math.max(top, Math.abs(x));
  if (!(top > 1e-4) || !Number.isFinite(top)) throw new Error("silent");
  const loud = (x: number) => Math.abs(x) > top * 0.003;
  const from = whole.findIndex(loud);
  let to = whole.length;
  while (to > from && !loud(whole[to - 1]!)) to--;
  const cut = to - from > OWN_MAX;
  const data = whole.slice(from, Math.min(to, from + OWN_MAX));
  if (data.length < 480) throw new Error("too short");
  let power = 0;
  let peak = 0;
  for (const x of data) ((power += x * x), (peak = Math.max(peak, Math.abs(x))));
  const gain = Math.min(0.24 / Math.sqrt(power / data.length), 1 / peak);
  const soft = Math.min(240, data.length >> 1);
  data.forEach((x, i) => (data[i] = x * gain * Math.min(1, i / soft, (data.length - 1 - i) / soft)));
  return { name, data, cut };
}
export function peaksOf(d: Float32Array, n = 180): number[] {
  const p = Array.from({ length: n }, (_, i) => {
    let m = 0;
    for (let j = Math.floor((i * d.length) / n), e = ((i + 1) * d.length) / n; j < e; j++) m = Math.max(m, Math.abs(d[j]!));
    return m;
  });
  const top = Math.max(...p, 1e-9);
  return p.map((x) => x / top);
}
