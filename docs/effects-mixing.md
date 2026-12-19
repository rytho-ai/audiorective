---
title: "Effects: Mixing and DJ"
---

Channel strips, send buses and effect chains, DJ mixer recipes, and offline export.

## Channel and SendBus

`Channel` is a mixer strip: gain, pan, mute, an output gate and a level meter. `channel.send(bus, name, gain?)` taps it into a named receive point of a `SendBus` and returns a `Send`. Keep the `Send`: it is the only handle to change that send later. Create receive points with `bus.define(name)` and read them back with `bus.receive(name)`, which is a processor, so `bus.receive("hall").connect(reverb)` works like any `connect`. `Channel` gain is linear, not dB: convert with the recipe below.

Use processor `connect()` throughout a mixer that uses `Channel.send()`, including the upstream inserts and return routes. A separate `defineGraph()` solves only its own edges and cannot see a send's upstream arrival, so mixing the two across a send boundary can misalign tracks.

#### Recipe: decibels and linear gain

Both conversions are one line of arithmetic. Decide what a non-positive gain means in your app; this version reads it as silence:

```typescript
const dbToGain = (db: number): number => 10 ** (db / 20);
const gainToDb = (gain: number): number => (gain > 0 ? 20 * Math.log10(gain) : -Infinity);

dbToGain(-6); // 0.501
gainToDb(0.5); // -6.02
```

An FX chain, with five inserts in series, two sends to shared buses and a master limiter, composes with processor connections:

```typescript
import { AudioProcessor } from "@audiorective/core";
import { Channel, SendBus, Filter, Compressor, Distortion, Phaser, PingPongDelay, Limiter } from "@audiorective/effects";

const dbToGain = (db: number): number => 10 ** (db / 20);

class FxChain extends AudioProcessor<{}, {}> {
  private readonly _output: GainNode;
  readonly channel: Channel;
  readonly bus: SendBus;

  constructor(ctx: BaseAudioContext) {
    const output = new GainNode(ctx);
    const bus = new SendBus(ctx);
    bus.define("delay");
    bus.define("hall");

    const channel = new Channel(ctx, { gain: dbToGain(-6) });
    const filter = new Filter(ctx, { frequency: 400, type: "highpass" });
    const comp = new Compressor(ctx, { threshold: -18, ratio: 3 });
    const drive = new Distortion(ctx, { distortion: 0.2 });
    const phaser = new Phaser(ctx, { frequency: 0.3 });
    const master = new Limiter(ctx, { threshold: -1 });
    const delayFx = new PingPongDelay(ctx, { delayTime: 0.3, feedback: 0.35 });
    const hallFx = new Filter(ctx, { frequency: 3000, type: "lowpass" }); // stand-in for a reverb IR chain

    super(ctx, () => ({ params: {}, cells: {} }));
    this._output = output;
    this.channel = channel;
    this.bus = bus;

    channel.send(bus, "delay", 0.25);
    channel.send(bus, "hall", 0.15);
    bus.receive("delay").connect(delayFx);
    bus.receive("hall").connect(hallFx);

    channel.connect(filter).connect(comp).connect(drive).connect(phaser).connect(master);
    delayFx.connect(master);
    hallFx.connect(master);
    master.connect(output);
  }

  get output(): GainNode {
    return this._output;
  }

  get input(): GainNode {
    return this.channel.input;
  }
}
```

## EffectChain

`EffectChain` is an ordered chain of any effects behind stable `input` and `output` nodes, so you can add, remove, reorder and reload effects while audio plays. The chain owns its effects: `remove()` and `dispose()` dispose them.

```typescript
import { EffectChain, Filter, PingPongDelay, Distortion } from "@audiorective/effects";

const chain = new EffectChain(ctx, [new Filter(ctx, { frequency: 2000 }), new PingPongDelay(ctx, { delayTime: 0.35, feedback: 0.4, wet: 0.3 })]);
guitar.connect(chain.input);
chain.output.connect(ctx.destination);

chain.add(new Distortion(ctx), 0); // insert at an index (default: the end)
const [filter] = chain.cells.effects.value;
chain.move(filter!, 2); // reorder; the same instance and its settings
chain.remove(filter!); // disposes it once its tail has faded
filter.params.bypass.value = true; // or just bypass it, keeping its place
```

`chain.toJSON()` saves each effect's type name and parameters. For a preset Load button, use `await chain.restore(json, { types, signal? })`. `types` maps saved names to effect classes or factories that create new instances (an `Equalizer` factory can supply its required `bands`). Restore validates everything first, and any issue leaves the live chain unchanged.

```typescript
const types = { Filter, PingPongDelay, Distortion, Equalizer: (c: BaseAudioContext) => new Equalizer(c, { bands }) };
localStorage.setItem("board", JSON.stringify(chain));
try {
  const issues = await chain.restore(JSON.parse(localStorage.getItem("board")!), {
    types,
    signal: loadController.signal,
  });
  if (issues.length) showMessage(issues.map((i) => `${i.path}: ${i.message}`).join("\n"));
} catch (error) {
  if (!(error instanceof DOMException && error.name === "AbortError")) showMessage(String(error));
}
```

The DAW's built-in track inserts are a [separate, data-driven effect list](./daw-mixing.md#effects) built on `EffectChain`.

## DJ mixer recipes

A DJ mixer is a few lines of app maths over the pieces above: a `Channel` per deck, a send bus for shared effects and plain gains. Each recipe takes a `BaseAudioContext` and returns what the app keeps.

### Crossfader curves

A crossfader is two gains driven by one position `x` from 0 (all deck A) to 1 (all deck B). Put each gain on a node after the deck's channel, not on the channel fader that the user also moves, and set it with a short `setTargetAtTime` so a moving fader does not click.

```typescript
export type CrossfadeCurve = "linear" | "power" | "cut";

/** Gains for a crossfader at `x` (0 = full A, 1 = full B). */
export function crossfadeGains(x: number, curve: CrossfadeCurve): { a: number; b: number } {
  if (curve === "linear") return { a: 1 - x, b: x }; // -6 dB at the centre: a dip when one deck plays
  if (curve === "power") return { a: Math.cos((x * Math.PI) / 2), b: Math.sin((x * Math.PI) / 2) }; // -3 dB each: constant power for uncorrelated decks
  const knee = 0.08; // cut: full level until 8 % from either end, then a steep fade, for scratching
  return { a: Math.min(1, (1 - x) / knee), b: Math.min(1, x / knee) };
}

export function createCrossfader(ctx: BaseAudioContext) {
  const a = new GainNode(ctx);
  const b = new GainNode(ctx);
  const state = { position: 0.5, curve: "power" as CrossfadeCurve };
  const apply = () => {
    const gains = crossfadeGains(state.position, state.curve);
    a.gain.setTargetAtTime(gains.a, ctx.currentTime, 0.004);
    b.gain.setTargetAtTime(gains.b, ctx.currentTime, 0.004);
  };
  apply();
  return {
    /** connect deck A into `inputA` and deck B into `inputB` */
    inputA: a,
    inputB: b,
    set(position: number, curve = state.curve) {
      state.position = Math.min(1, Math.max(0, position));
      state.curve = curve;
      apply();
    },
  };
}
```

### A timed blend over N bars

A blend moves the crossfader from one end to the other over a number of bars. Convert bars to seconds with the master BPM and drive the position from the audio clock in a frame loop. A loop can be cancelled when the user touches the fader, and it follows the curve you chose.

```typescript
declare const ctx: AudioContext;
declare const crossfader: { set(position: number): void }; // the one from the crossfader recipe: set() writes both gains with a short setTargetAtTime
declare function masterBpm(): number;
declare function onFrame(fn: () => void): () => void;

export interface Blend {
  from: number;
  to: number;
  start: number; // context seconds
  duration: number; // context seconds
}

export function barsToSeconds(bars: number, bpm: number, beatsPerBar = 4): number {
  return (bars * beatsPerBar * 60) / Math.max(40, bpm);
}

/** Start a blend to `to` over `bars` bars at the current master tempo; returns a function that cancels it. */
export function startBlend(from: number, to: number, bars: number): () => void {
  const blend: Blend = { from, to, start: ctx.currentTime, duration: barsToSeconds(bars, masterBpm()) * (Math.abs(to - from) || 1) };
  const stop = onFrame(() => {
    const progress = Math.min(1, (ctx.currentTime - blend.start) / blend.duration);
    crossfader.set(blend.from + (blend.to - blend.from) * progress); // smoothed gains, never `gain.value = …` per frame
    if (progress >= 1) stop();
  });
  return stop;
}

startBlend(0, 1, 16); // A to B over 16 bars of the master tempo
```

Each frame must set the gains with a short `setTargetAtTime` or a ramp, never by assigning `gain.value`: a per-frame step is a staircase at the frame rate and sounds as zipper noise. The duration is fixed when the blend starts, so a tempo change during a blend does not stretch it.

### A delay time that follows the master BPM

Re-apply the delay time whenever the BPM changes: a note value in beats times the seconds per beat. `maxDelay` bounds the longest note value you can ask for at a slow tempo. A change of delay time bends the echoes that are ringing, so apply it on a beat when that matters.

```typescript
import { PingPongDelay } from "@audiorective/effects";

declare const ctx: AudioContext;

const echo = new PingPongDelay(ctx, { delayTime: 0.5, feedback: 0.45, maxDelay: 3 });

/** Call from wherever the master BPM changes (a frame loop that compares to the last value is enough). */
function followTempo(bpm: number, beats = 1): void {
  const seconds = beats * (60 / bpm);
  echo.params.delayTime.value = Math.min(3, seconds); // clamp to maxDelay
}

followTempo(124, 0.75); // a dotted eighth: 0.363 s
```

### Headphone cue: split output

A cue (pre-listen) is a second mix that only the DJ hears. With one stereo output and a splitter cable, put the cue in the left ear and the master in the right: sum the cue sends of the decks that have CUE on, merge two mono signals into one stereo pair and send that to the destination instead of the main output.

```typescript
declare const ctx: AudioContext;
declare const master: AudioNode; // the main mix, post-limiter
declare const cueSends: GainNode[]; // one pre-fader tap per deck, gain 1 when that deck's CUE is on

const cueSum = new GainNode(ctx);
for (const send of cueSends) send.connect(cueSum);

const mono = { channelCount: 1, channelCountMode: "explicit" } as const;
const cueMono = new GainNode(ctx, mono); // downmixes the cue to one channel
const masterMono = new GainNode(ctx, mono);
const merger = new ChannelMergerNode(ctx, { numberOfInputs: 2 });
const splitOut = new GainNode(ctx, { gain: 0 }); // 0 until the split is on
cueSum.connect(cueMono).connect(merger, 0, 0); // left ear: cue
master.connect(masterMono).connect(merger, 0, 1); // right ear: master
merger.connect(splitOut).connect(ctx.destination);

/** Route: the split replaces the main output while it is on. `mainOut` is the gain between the master and the destination. */
declare const mainOut: GainNode;
function setSplit(on: boolean): void {
  mainOut.gain.setTargetAtTime(on ? 0 : 1, ctx.currentTime, 0.01);
  splitOut.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.01);
}
```

A cue-to-master balance knob is an equal-power pair on the two mono gains (`cos` and `sin` of `mix * PI / 2`, the same maths as the crossfader above).

### Headphone cue: a second output device

For a deck mixer, branch the source before its `Channel` and crossfader. Keep the `Channel` on the main path. Connect the other branch to a cue gain so either fader can reach zero without muting the headphones.

With two audio interfaces, keep one `AudioContext` (a second one would not share the first one's clock), send the cue into a `MediaStreamAudioDestinationNode` and play that stream from an `<audio>` element whose output device you choose with `setSinkId`:

```typescript
import { Channel } from "@audiorective/effects";

declare const ctx: AudioContext;
declare const deck: AudioNode; // one deck before its fader
declare const crossfadeGain: GainNode; // feeds the main mix

// Create this path once when assembling the mixer. Reuse it if already wired.
const channel = new Channel(ctx);
deck.connect(channel.input);
channel.output.connect(crossfadeGain);

const cueLevel = new GainNode(ctx, { gain: 0 });
deck.connect(cueLevel);
const stream = ctx.createMediaStreamDestination();
cueLevel.connect(stream);
const audio = new Audio();
audio.srcObject = stream.stream;

// Call from a user gesture. Reuse this element when changing devices.
async function routeCueToDevice(deviceId: string): Promise<string | null> {
  if (typeof audio.setSinkId !== "function") return "setSinkId is not available in this browser";
  try {
    await audio.setSinkId(deviceId);
    await audio.play();
    cueLevel.gain.value = 1;
    return null;
  } catch (error) {
    return String((error as Error).message ?? error);
  }
}

// Call once when the preview is no longer needed. The mixer still owns channel.
function closeCue(): void {
  audio.pause();
  audio.srcObject = null;
  deck.disconnect(cueLevel);
  cueLevel.disconnect();
  for (const track of stream.stream.getTracks()) track.stop();
}
```

`setSinkId` is missing in some browsers. Keep the split route as the fallback, and tell the user why it was used.

### Per-deck effect sends

`channel.send(bus, name, gain)` returns a `Send`. Keep it: `send.params.gain` sets how much of that deck goes to the shared effect, and `send.params.enabled` gates the send without touching its gain, so an effect unit with a target selector is one boolean per deck.

```typescript
import { Channel, SendBus } from "@audiorective/effects";

declare const ctx: AudioContext;

const bus = new SendBus(ctx);
bus.define("fx");
const deckA = new Channel(ctx);
const deckB = new Channel(ctx);
const sends = { A: deckA.send(bus, "fx", 1), B: deckB.send(bus, "fx", 1) };

sends.A.params.enabled.value = true; // deck A feeds the effect
sends.B.params.enabled.value = false; // deck B stays dry
sends.A.params.gain.value = 0.5; // half level; writes smooth over 10 ms
```

## Offline export

`renderOffline` (from `@audiorective/core`) builds an `OfflineAudioContext`, runs an async `setup` callback and returns the rendered `AudioBuffer`. Await `ready` on every effect that loads inside `setup`, before rendering starts:

```typescript
import { renderOffline } from "@audiorective/core";
import { Limiter, Compressor } from "@audiorective/effects";

const wav = await renderOffline({ seconds: 8, channels: 2, sampleRate: 44100 }, async (ctx) => {
  const comp = new Compressor(ctx, { threshold: -18, ratio: 3 });
  const limiter = new Limiter(ctx, { threshold: -1 });
  await Promise.all([comp.ready, limiter.ready]);

  source.connect(comp.input);
  comp.output.connect(limiter.input);
  limiter.output.connect(ctx.destination);
});
```
