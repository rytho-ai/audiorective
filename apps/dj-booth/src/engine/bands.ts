// engine/bands.ts: the frequency-coloured waveform data of a track (docs/effects.md "Frequency-coloured waveform").
// The track is rendered once, offline, through the same isolator the mixer EQ uses (250 Hz / 2.5 kHz corners), with each band on its
// own output channel; `summarizePeaks` then gives the rms of every band per 128 frames. So the blue layer is exactly what the LOW knob
// takes away. The colours say where the energy sits, not which instrument plays: a vocal and a snare both land in the mid band.
import { summarizePeaks } from "@audiorective/core/peaks";
import { createIsolator } from "./isolator";

export type BandTriple = [Float32Array, Float32Array, Float32Array];

export interface Bands {
  /** rms per band, one value per `framesPerPeak` frames (the same bins as the zoom view's peaks) */
  fine: BandTriple;
  /** rms per band over about `coarseBins` bins, for the whole-track views */
  coarse: BandTriple;
  /** 1 / the loudest fine rms of each band: a band is drawn against its own peak, so "the bass drops out here" reads in every track */
  scale: [number, number, number];
  sampleRate: number;
  framesPerPeak: number;
}

/** Render `buffer` through the isolator and summarise each band. The render runs on the audio thread; `pause` lets the caller yield
 *  between the main-thread passes. */
export async function analyseBands(
  buffer: AudioBuffer,
  {
    framesPerPeak = 128,
    coarseBins = 2400,
    pause = async () => {},
  }: { framesPerPeak?: number; coarseBins?: number; pause?: () => Promise<void> } = {},
): Promise<Bands> {
  const ctx = new OfflineAudioContext({ numberOfChannels: 3, length: buffer.length, sampleRate: buffer.sampleRate });
  const source = new AudioBufferSourceNode(ctx, { buffer });
  const iso = createIsolator(ctx);
  // a merger input is mono (explicit, one channel), so each band arrives as the downmix of its stereo signal
  const merger = new ChannelMergerNode(ctx, { numberOfInputs: 3 });
  source.connect(iso.input);
  iso.gains.low.connect(merger, 0, 0);
  iso.gains.mid.connect(merger, 0, 1);
  iso.gains.high.connect(merger, 0, 2);
  merger.connect(ctx.destination);
  source.start();
  const rendered = await ctx.startRendering();
  iso.dispose();

  const fine: Float32Array[] = [];
  const coarse: Float32Array[] = [];
  const scale: number[] = [];
  for (let b = 0; b < 3; b++) {
    await pause();
    const rms = summarizePeaks({ channels: [rendered.getChannelData(b)], sampleRate: rendered.sampleRate }, { framesPerPeak }).rms;
    let top = 0;
    for (let i = 0; i < rms.length; i++) top = Math.max(top, rms[i]!);
    fine.push(rms);
    scale.push(top > 0 ? 1 / top : 1);
    // coarse bins from the fine ones: the rms of a run of equal-length bins is the root of their mean square
    const per = Math.max(1, Math.round(rms.length / coarseBins));
    const out = new Float32Array(Math.ceil(rms.length / per));
    for (let j = 0; j < out.length; j++) {
      let s = 0;
      const end = Math.min(rms.length, (j + 1) * per);
      for (let i = j * per; i < end; i++) s += rms[i]! * rms[i]!;
      out[j] = Math.sqrt(s / (end - j * per));
    }
    coarse.push(out);
  }
  return {
    fine: fine as BandTriple,
    coarse: coarse as BandTriple,
    scale: scale as [number, number, number],
    sampleRate: rendered.sampleRate,
    framesPerPeak,
  };
}
