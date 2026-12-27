// Proves both ways of playing GlassSinger in a real browser: a phrase ahead of time, and live from MidiToCv.
import { defineGraph } from "@audiorective/core";
import { MidiToCv } from "@audiorective/midi/web";
import { GlassSinger, renderPhrase } from "../../src/voice/module";
import { planSong } from "../../src/voice/plan.js";

const rms = (x: Float32Array) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

async function offline(body: "man" | "woman") {
  const shift = body === "man" ? 0 : 12;
  const plan = planSong(
    [
      { midi: 53 + shift, beats: 1, syllable: { nucleus: "oʊ" } },
      { midi: 57 + shift, beats: 1, syllable: { onset: ["w"], nucleus: "ɛ", coda: ["n"] } },
      { midi: 0, beats: 1 },
      { midi: 60 + shift, beats: 2, syllable: { onset: ["s"], nucleus: "eɪ", coda: ["n", "ts"] } },
    ],
    { bpm: 92, body, t0: 0.4 },
  );
  const phrases = [];
  for (let i = 0; i < plan.phrases.length; i++) {
    const started = performance.now();
    const { buffer, at } = await renderPhrase(plan, i);
    const data = buffer.getChannelData(0);
    phrases.push({
      at,
      seconds: buffer.duration,
      ms: performance.now() - started,
      rms: rms(data),
      peak: data.reduce((m, v) => Math.max(m, Math.abs(v)), 0),
      samples: Array.from(data),
    });
  }
  return { plan, phrases };
}

async function live() {
  const context = new AudioContext({ sampleRate: 48000 });
  await context.resume();
  await Promise.all([MidiToCv.load(context), GlassSinger.load(context)]);
  const keys = new MidiToCv(context, { voices: 1 });
  const singer = new GlassSinger(context, { params: { body: "woman", vibrato: 0 } });
  const analyser = new AnalyserNode(context, { fftSize: 32768 });
  defineGraph(
    () => [
      [keys.jacks.pitch, singer.jacks.pitch],
      [keys.jacks.gate, singer.jacks.gate],
      [keys.jacks.velocity, singer.jacks.velocity],
      [singer.jacks.out, context.destination],
    ],
    { context },
  );
  singer.output!.connect(analyser);
  const listen = () => {
    const x = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(x);
    return x;
  };
  /** Waits until the audio clock has moved on by this much. */
  const played = async (seconds: number) => {
    const until = context.currentTime + seconds;
    while (context.currentTime < until) await new Promise((r) => setTimeout(r, 20));
  };
  await played(0.5);
  const before = rms(listen());
  keys.noteOn(67, { velocity: 0.8 });
  const wall = performance.now();
  const clock = context.currentTime;
  await played(2);
  const ratio = (context.currentTime - clock) / ((performance.now() - wall) / 1000);
  const first = Array.from(listen());
  const sounding = singer.state.value.sounding;
  singer.params.vowel.value = "i";
  keys.noteOn(72, { velocity: 0.8 });
  await played(1.5);
  const second = Array.from(listen());
  keys.noteOff(72);
  keys.noteOff(67);
  await played(1.8);
  const after = rms(listen());
  await context.close();
  return { before, after, ratio, sounding, first, second };
}

Object.assign(window, { proof: { offline, live } });
