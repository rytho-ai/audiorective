import { MidiToCv } from "../../packages/midi/src/MidiToCv";
/** The same events through the real MidiToCv, one render per output. */
export async function browser(events: number[][], frames: number, voices: number, rate: number, glide: number) {
  const out: Record<string, Float32Array[]> = {};
  const c = new OfflineAudioContext(voices * 4 + 1, frames, rate);
  await MidiToCv.load(c);
  const m = new MidiToCv(c, { voices, params: { glide } } as never);
  const merge = new ChannelMergerNode(c, { numberOfInputs: voices * 4 + 1 });
  merge.connect(c.destination);
  const names = ["pitch", "gate", "velocity", "trig"] as const;
  names.forEach((k, i) => {
    const split = new ChannelSplitterNode(c, { numberOfOutputs: voices });
    (m.jacks as never as Record<string, { node: AudioNode }>)[k]!.node.connect(split);
    for (let v = 0; v < voices; v++) split.connect(merge, v, i * voices + v);
  });
  (m.jacks as never as Record<string, { node: AudioNode }>).bend!.node.connect(merge, 0, voices * 4);
  for (const [at, kind, a, b] of events as [number, number, number, number][]) {
    const when = (at - 0.01) / rate;
    if (kind === 1) m.noteOn(a, { velocity: b, when });
    else if (kind === 2) m.noteOff(a, when);
    else if (kind === 3) m.scheduleMidi(Uint8Array.of(0xb0, 64, a ? 127 : 0), when);
    else if (kind === 4) m.allNotesOff(when);
    else {
      const x = Math.round(a * 8191) + 8192;
      m.scheduleMidi(Uint8Array.of(0xe0, x & 127, x >> 7), when);
    }
  }
  const b = await c.startRendering();
  names.forEach((k, i) => (out[k] = Array.from({ length: voices }, (_, v) => b.getChannelData(i * voices + v))));
  out.bend = [b.getChannelData(voices * 4)];
  return out;
}
export { play, make, tune } from "./rules.mjs";
