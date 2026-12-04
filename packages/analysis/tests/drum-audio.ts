import type { PCMData } from "@audiorective/core";

export const BPM = 100;
export const OFFSET = 0.5;

/** A drum loop rendered offline: kick on every beat, snare on 2 and 4, closed hat on every eighth. `truth` has the beats (kick and snare) and `soft` the hats between them. */
export async function drumLoop(seconds: number): Promise<{ audio: PCMData; truth: number[]; soft: number[] }> {
  const rate = 44100;
  const context = new OfflineAudioContext(1, rate * seconds, rate);
  const noise = context.createBuffer(1, rate, rate);
  const samples = noise.getChannelData(0);
  let state = 7;
  for (let i = 0; i < samples.length; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    samples[i] = state / 2147483648 - 1;
  }
  const envelope = (at: number, length: number, level: number) => {
    const gain = context.createGain();
    gain.gain.setValueAtTime(level, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + length);
    gain.connect(context.destination);
    return gain;
  };
  const kick = (at: number) => {
    const osc = context.createOscillator();
    osc.frequency.setValueAtTime(150, at);
    osc.frequency.exponentialRampToValueAtTime(45, at + 0.12);
    osc.connect(envelope(at, 0.28, 0.9));
    osc.start(at);
    osc.stop(at + 0.3);
  };
  const noiseHit = (at: number, type: BiquadFilterType, frequency: number, length: number, level: number) => {
    const source = context.createBufferSource();
    source.buffer = noise;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    source.connect(filter).connect(envelope(at, length, level));
    source.start(at);
    source.stop(at + length + 0.05);
  };
  const beat = 60 / BPM;
  const truth: number[] = [];
  const soft: number[] = [];
  for (let k = 0; OFFSET + k * beat < seconds - 0.5; k++) {
    const t = OFFSET + k * beat;
    kick(t);
    if (k % 2 === 1) noiseHit(t, "bandpass", 1800, 0.18, 0.8);
    noiseHit(t, "highpass", 7000, 0.04, 0.3);
    noiseHit(t + beat / 2, "highpass", 7000, 0.04, 0.3);
    truth.push(t);
    soft.push(t + beat / 2);
  }
  const buffer = await context.startRendering();
  return { audio: { sampleRate: rate, channels: [buffer.getChannelData(0)] }, truth, soft };
}
