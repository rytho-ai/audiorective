---
title: Sound Playback
---

Three classes play sound: `Sampler` for overlapping hits, `BufferPlayer` for a loop held in memory, and `FilePlayer` for a long streamed track. [Choosing Playback](./choosing-playback.md) helps you pick one. This page explains how they differ and how they share one idea of a sound; the [Reference](#reference) at the end lists every type and member.

They split on two axes: the source (an in-memory `AudioBuffer` or a streamed file) and the voice model (many overlapping voices or one playhead).

|               | `Sampler`                        | `BufferPlayer`                                | `FilePlayer`                                         |
| ------------- | -------------------------------- | --------------------------------------------- | ---------------------------------------------------- |
| **Metaphor**  | Drum pad / sampler               | Deck / tape loop                              | Transport / track                                    |
| **Source**    | `Sound` (buffer or factory)      | `AudioBuffer` (in memory)                     | `HTMLAudioElement` (streams; no decode)              |
| **Voices**    | Polyphonic: hits overlap         | Single persistent playhead                    | Single playhead                                      |
| **Clock**     | sample-accurate (ctx)            | sample-accurate (ctx)                         | media clock                                          |
| **Transport** | none (fire-and-forget voices)    | `start`/`stop`/loop, **schedulable `rate`**   | `play`/`pause`/`seek`/`stop`                         |
| **Good for**  | SFX, one-shots, hits             | beat-locked loops/stems, DJ pitch/tempo moves | music, long-form, scrubbing                          |
| **API entry** | `sampler.trigger()` / `noteOn()` | `player.start()` / `player.stop()`            | `player.play()` / `player.pause()` / `player.seek()` |

All three are output-only `AudioProcessor`s. Compose them by routing `player.output` through `Spatial`, an EQ, or directly to `ctx.destination`.

## Loading buffers

A `Sampler` or `BufferPlayer` needs an `AudioBuffer`. `loadAudioBuffer` fetches and decodes one. `AudioBufferCache` does the same by URL and shares concurrent loads, so many players can use one decoded buffer. Both take any `BaseAudioContext`, so they serve `renderOffline` too.

```typescript
import { loadAudioBuffer, AudioBufferCache } from "@audiorective/core";

// one-shot fetch + decode
const buffer = await loadAudioBuffer(ctx, "/sounds/snare.wav");

// cached: one fetch per URL
const cache = new AudioBufferCache(ctx);
const [kick, snare] = await Promise.all([cache.load("/sounds/kick.wav"), cache.load("/sounds/snare.wav")]);
cache.clear(); // drop all cached entries
```

### Recipe: reverse a buffer

Copy each channel before reversing it so the source buffer is untouched, then pass the result as the `sound` of a `Sampler` or the buffer of a `BufferPlayer`:

```typescript
import { Sampler } from "@audiorective/core";

function reverseBuffer(buffer: AudioBuffer): AudioBuffer {
  const out = new AudioBuffer({ length: buffer.length, numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    out.copyToChannel(buffer.getChannelData(channel).slice().reverse(), channel);
  }
  return out;
}

declare const snare: AudioBuffer;
const reversed = new Sampler(ctx, { sound: reverseBuffer(snare) });
```

## Sampler hits

A `Sampler` plays one `Sound`. Each `trigger()` starts a hit at natural pitch, and `noteOn()` starts one transposed from `rootNote`. Both return a `Voice`, or `null` when there is no sound, the note is outside `lowNote`..`highNote`, or `steal: "none"` dropped the hit.

```typescript
import { Sampler, loadAudioBuffer } from "@audiorective/core";

const kick = new Sampler(ctx, { sound: await loadAudioBuffer(ctx, "/sounds/kick.wav") });
kick.connect(ctx.destination);
const voice = kick.trigger({ velocity: 0.8, when: time }); // one hit at natural pitch
voice?.stop(); // fade out over `release`

const piano = new Sampler(ctx, { sound: pianoC4, rootNote: 60, lowNote: 36, highNote: 96 });
piano.connect(ctx.destination);
piano.noteOn("E4"); // transposed +4 semitones from rootNote
piano.noteOff("E4"); // releases the held voices of that note
```

## How a Sound plays

A `Sound` is what every player plays per hit: a note name, an `AudioBuffer`, or a `SoundFactory`. `Sampler`, `PadBank` pads, `StepSequencer` lanes and `ClipLauncher` clips all take the same type.

A factory builds the nodes for one hit and returns them unconnected and unstarted. A bare source node is both the output and the only source. A chain returns `{ output, sources }`:

```typescript
const zap: SoundFactory = (ctx, hit) => {
  const osc = new OscillatorNode(ctx, { frequency: 440 * 2 ** (hit.pitch / 12) });
  osc.frequency.exponentialRampToValueAtTime(80, hit.when + 0.2);
  return osc; // a bare source node is both the output and the only source
};
const two: SoundFactory = (ctx) => {
  const a = new OscillatorNode(ctx);
  const b = new OscillatorNode(ctx, { detune: 7 });
  const mix = new GainNode(ctx);
  a.connect(mix);
  b.connect(mix);
  return { output: mix, sources: [a, b] };
};
```

The rules are the same for every player:

- The player connects, starts and stops the nodes, fades the voice out over `release`, and disconnects the nodes when the sources have ended.
- The player applies velocity once, after the factory's output. A factory that scales gain by `hit.velocity` applies it twice.
- `hit.duration` is the step length for a sequencer lane, the clip length for a launcher clip, and `Infinity` for `trigger` and `noteOn`.
- A buffer follows pitch, `offset`, `duration`, `loop`, `detune` and `expression` by itself. A factory reads `hit.pitch`, `hit.detune` and `hit.expression` itself and ignores `loop`.
- Only a factory can use the `timbre` curve of `expression`. A buffer and a built-in tone ignore it.

Each option and field is described in the [Reference](#reference).

## Voices

`trigger()` and `noteOn()` return a `Voice`, and the player frees it when it ends. Read `voice.playing` and `voice.started` for its state, and call `voice.stop(when)` to fade it out. `playSound` is the same voice machinery under every player, exported for blocks that own their own routing:

```typescript
const voice = playSound(ctx, zap, bus, { when, velocity: 1, pitch: 0, duration: 0.25 }, { release: 0.01 });
```

Hear per-note control in [Glass Piano](/showroom/apps/glass-piano/), which fades individual notes, and [Glass Trumpet](/showroom/apps/glass-trumpet/), which bends a sounding note as breath changes.

For a sampled instrument, keep the returned handle for each finger. Bend only the second note, then soften it relative to its live level. Check the result before scheduling another change.

```typescript
import type { Sampler } from "@audiorective/core";

function duet(sampler: Sampler, start: number) {
  const left = sampler.noteOn(60, { when: start, loop: true });
  const right = sampler.noteOn(60, { when: start + 0.2, loop: true });
  function bend(when: number) {
    if (!right?.express?.({ pitchCents: 200, gainFactor: 0.5, when, ramp: 0.05 })) return false;
    return right.express({ pitchCents: 0, gain: 1, when: when + 0.3, ramp: 0.05 });
  }
  return { left, right, bend };
}
```

## BufferPlayer and its `rate`

`BufferPlayer` keeps one source alive for the whole play session, so its `rate` is a real schedulable `AudioParam`. Ramp it for tempo and pitch moves such as a vinyl spin-down.

```typescript
import { BufferPlayer, AudioBufferCache } from "@audiorective/core";

const cache = new AudioBufferCache(ctx);
const deck = new BufferPlayer(ctx, { loop: true, loopEnd: 3.69 }); // loopEnd = musical length, guards opus decode tail
deck.output.connect(ctx.destination);
deck.buffer = await cache.load("/loops/break.opus");

deck.start(ctx.currentTime + 0.1); // sample-accurate, phase-locked to a shared t0
deck.params.volume.linearRampToValueAtTime(0, ctx.currentTime + 2);

// DJ spin-down: schedule on the live source's playbackRate
const at = ctx.currentTime;
deck.params.rate
  .cancelScheduledValues(at)
  .setValueAtTime(deck.params.rate.read(), at)
  .exponentialRampToValueAtTime(0.04, at + 1.3);
```

Rate automation belongs to one play session: `stop()` ends it, and the next `start()` begins at the base rate.

## Streaming a track

`FilePlayer` wraps an `HTMLAudioElement`, so a long file streams without a full decode. It has one playhead. Use a `Sampler` when you need polyphony.

```typescript
import { FilePlayer } from "@audiorective/core";

const player = new FilePlayer(ctx, { src: "/music/track.mp3", volume: 0.8 });
player.output.connect(ctx.destination);

await player.play(); // also resumes after pause
player.pause();
player.seek(30); // jump to 30 s
player.stop(); // pause + rewind to 0

player.src = "/music/other.mp3"; // swap track; resets currentTime / duration

player.onEnded(() => console.log("track finished")); // natural end only

player.dispose();
```

`play()` rejects with the element's own `DOMException`, so catch it where the user can act. `player.cells.isPlaying` stays the state to render. A plain control bar that reports its own play failures is [`mountPlayer` with `fromFilePlayer(player)`](./widgets.md#plain-player-controls).

```typescript prelude=player:FilePlayer
// React example: bind transport cells to UI
const isPlaying = useValue(player.cells.isPlaying);
const currentTime = useValue(player.cells.currentTime);
const duration = useValue(player.cells.duration);
```

## Reference

Everything below is generated from the declarations and their JSDoc.

### Sampler

<!-- api: core Sampler -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Polyphonic player of one `Sound`: each `trigger` or `noteOn` starts a new voice that layers over the others, up to `polyphony`. Its output is not connected: `sampler.connect(context.destination)`. `PlayOptions.when` is absolute context time, so a sequencer can pass the `time` of each clock grid point straight through as `trigger({ when: time })`.

```typescript fragment: generated from the declarations
class Sampler extends AudioProcessor<
  {
    volume: SchedulableParam;
    release: Param<number>;
    sustain: Param<boolean>;
  },
  {
    activeVoices: ReadonlyCell<number>;
    heldNotes: ReadonlyCell<readonly number[]>;
  }
> {
  readonly appliesExpression = true;
  constructor(context: BaseAudioContext, options?: SamplerOptions);
  get output(): GainNode;
  get sound(): Sound | null;
  set sound(sound: Sound | null);
  trigger(options?: PlayOptions): Voice | null;
  noteOn(note: number | NoteName, options?: PlayOptions): Voice | null;
  noteOff(note: number | NoteName, when?: number): void;
  stopAll(when?: number): void;
  dispose(): void;
}
```

| Member               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `appliesExpression`  | `noteOn` applies `detune` and `expression` itself, so a `MidiClip` hands them over instead of sending MPE messages. The sampler has no timbre: it ignores a `timbre` curve.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `output`             | The summing gain of every voice; connect it with `sampler.connect(...)`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `sound`              | The sound new voices play; tracked by effects, and applies to the next hit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `trigger()`          | Play the sound once at its natural pitch, held until `voice.stop()` unless `duration` is set. Returns the voice, or null if there is no sound or `steal: "none"` dropped it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `noteOn()`           | Start a voice for `note` (MIDI number or name), transposed by `note - rootNote + options.pitch` semitones, and hold it until `noteOff` or `voice.stop()` (`noteOn("C4", { loop: true })` loops until then). A note struck again adds a voice. Returns null outside `lowNote`..`highNote`.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `noteOff()`          | Releases the held voices of `note` started by `when` (default now) over `params.release`; other notes keep sounding. A voice already released keeps its release, unless this `when` is earlier: the earlier release wins, a later one is ignored. With `params.sustain` on, the voices keep sounding until it turns off.                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `stopAll()`          | Release every voice at `when` (default now).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `dispose()`          | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.volume`      | Output gain, 0..1 and linear (convert dB with `dbToGain` from `@audiorective/effects`). Automate it for dynamics scheduled on the clock.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `params.release`     | Seconds a voice fades out when released (`noteOff`, `voice.stop`, steal, `stopAll`). It is read at release time, so `sampler.params.release.value = seconds` needs no rebuild and applies to voices released afterwards.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `params.sustain`     | Sustain pedal (MIDI CC64), default false. While true, `noteOff` keeps the held voices sounding; setting it back to false releases every sustained voice at the current time. A sustained note struck again adds a voice as usual.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.activeVoices` | Voices sounding (started, not ended), never above `polyphony`, also during a steal. A voice scheduled ahead is not counted until the context clock reaches its `when`; a timer aligned to audio time updates it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `cells.heldNotes`    | Notes with at least one sounding voice, ascending. The state a keyboard view reads.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

<!-- /api -->

### SamplerOptions

<!-- api: core SamplerOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

```typescript fragment: generated from the declarations
interface SamplerOptions {
  sound?: Sound;
  rootNote?: number;
  lowNote?: number;
  highNote?: number;
  polyphony?: number;
  steal?: "oldest" | "none";
  release?: number;
  volume?: number;
  signal?: AbortSignal;
}
```

| Member      | What it does                                                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sound`     | What each voice plays. Settable later via `sampler.sound`.                                                                                                                                     |
| `rootNote`  | MIDI note at which `sound` plays at its natural pitch; `noteOn(n)` transposes by `n - rootNote` semitones. Default 60.                                                                         |
| `lowNote`   | Lowest MIDI note `noteOn` plays; lower notes are ignored (it returns null). Default 0.                                                                                                         |
| `highNote`  | Highest MIDI note `noteOn` plays; higher notes are ignored (it returns null). Default 127.                                                                                                     |
| `polyphony` | Max voices sounding or scheduled at once. With `polyphony: 1` and `steal: "oldest"` each hit replaces the last one over `release`, the usual pad setup. Default 32.                            |
| `steal`     | At the cap: release the oldest voice and play the new hit (`"oldest"`), or drop the new hit so `trigger` and `noteOn` return null (`"none"`). Default "oldest".                                |
| `release`   | Start value of `params.release`: seconds of fade-out applied when a voice is released (`noteOff`, `voice.stop`, steal, `stopAll`); changes apply to voices released afterwards. Default 0.005. |
| `volume`    | Start value of `params.volume` (0..1). Default 1.                                                                                                                                              |
| `signal`    | Aborting the signal calls `dispose()`.                                                                                                                                                         |

<!-- /api -->

### Sound

<!-- api: core Sound NoteName SoundFactory SoundHit SoundVoice -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

What a player plays per hit: a note name (the built-in triangle tone), a decoded sample or a sound factory. `Sampler`, `PadBank` pads, sequencer lanes and launcher clips all take it, so one object serves a button and a lane. A note name plays a triangle oscillator at that note's frequency times `2 ** (hit.pitch / 12)`, with a 4 ms attack and, for a finite `hit.duration` (at least 50 ms), an exponential decay over it; with `Infinity` it sustains at a peak of 0.5 (headroom for several voices) until stopped.

```typescript fragment: generated from the declarations
type Sound = NoteName | AudioBuffer | SoundFactory;
```

A note name such as "C4" or "F#3" (C4 is MIDI 60).

```typescript fragment: generated from the declarations
type NoteName = `${"A" | "B" | "C" | "D" | "E" | "F" | "G"}${"#" | "b" | ""}${number}`;
```

Builds one voice per hit without connecting or starting it: return a single source node (it is also the output), or `{ output, sources, duration? }` for a chain. Schedule envelopes from `hit.when`; the player does the connecting, starting, holding for `hit.duration`, stopping, release fade and cleanup.

```typescript fragment: generated from the declarations
type SoundFactory = (context: BaseAudioContext, hit: SoundHit) => AudioScheduledSourceNode | SoundVoice;
```

One hit as a sound factory sees it.

```typescript fragment: generated from the declarations
type SoundHit = Readonly<{
  when: number;
  velocity: number;
  pitch: number;
  duration: number;
  detune?: number;
  expression?: HitExpression;
}>;
```

| Member       | What it does                                                                                                                                                                                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `when`       | Audio-context seconds the voice starts; never in the past.                                                                                                                                                                                                                                      |
| `velocity`   | 0..1. The player already scales the voice's level by it after the factory's output; use it only to shape timbre.                                                                                                                                                                                |
| `pitch`      | Semitones from the sound's natural pitch (note minus `rootNote`, plus any `pitch` option or step pitch). A factory applies it itself; a buffer follows it as `playbackRate = 2 ** (pitch / 12)`.                                                                                                |
| `duration`   | Seconds the hit is held: a step's or clip's length, or Infinity for `trigger` and `noteOn` (held until `noteOff` or `stop`).                                                                                                                                                                    |
| `detune`     | Cents added to `pitch` for the whole hit (a note's `detune`); absent or 0 for none. A buffer follows it automatically; a factory applies it itself.                                                                                                                                             |
| `expression` | Curves over the hit's length (seconds from `when`): `pitch` in cents on top of `pitch` and `detune`, `gain` a multiplier of the level, `timbre` 0 to 1. A buffer and a built-in tone follow `pitch` and `gain` automatically and ignore `timbre`; a factory reads them itself. Absent for none. |

A voice made of several nodes, returned unconnected and unstarted.

```typescript fragment: generated from the declarations
type SoundVoice = Readonly<{
  output: AudioNode;
  sources: readonly AudioScheduledSourceNode[];
  duration?: number;
}>;
```

| Member     | What it does                                                                                                                                                         |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `output`   | The last node of the chain; the player connects it (velocity and release are applied after it).                                                                      |
| `sources`  | Sources the player starts at `hit.when` and stops when the voice ends; the voice is freed once all have ended.                                                       |
| `duration` | Seconds after `hit.when` at which a one-shot ends by itself, however long the hit is held. Default: the voice is held for `hit.duration`, then faded over `release`. |

<!-- /api -->

### HitExpression and HitPoint

<!-- api: core HitExpression HitPoint -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

A note's curves as a sound hears them: linear between points, the first value held before the first point and the last value after the last.

```typescript fragment: generated from the declarations
type HitExpression = Readonly<{
  pitch?: readonly HitPoint[];
  gain?: readonly HitPoint[];
  timbre?: readonly HitPoint[];
}>;
```

| Member   | What it does                                                                                                                                                       |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `pitch`  | Cents added to the hit's pitch and `detune` over time.                                                                                                             |
| `gain`   | Linear multiplier of the voice's level over time.                                                                                                                  |
| `timbre` | One free value of the hit over time, 0 to 1. What it changes is the sound's choice: a built-in tone or buffer has no timbre and ignores it, a factory may read it. |

One point of a hit's curve: seconds from the hit's start and the value there.

```typescript fragment: generated from the declarations
type HitPoint = Readonly<{
  time: number;
  value: number;
}>;
```

| Member  | What it does                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------ |
| `time`  | Seconds from the hit's `when`, 0 or more.                                                                                |
| `value` | Cents for the `pitch` curve, a linear multiplier of the voice level for the `gain` curve, 0 to 1 for the `timbre` curve. |

<!-- /api -->

### PlayOptions

<!-- api: core PlayOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Per-hit options shared by `Sampler.trigger`, `Sampler.noteOn`, `PadBank.trigger` and `playSound` callers.

```typescript fragment: generated from the declarations
type PlayOptions = Readonly<{
  velocity?: number;
  when?: number;
  pitch?: number;
  offset?: number;
  duration?: number;
  loop?: boolean;
  loopStart?: number;
  loopEnd?: number;
  detune?: number;
  expression?: HitExpression;
}>;
```

| Member       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `velocity`   | 0..1, scales this voice's level. Default 1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `when`       | Audio-context seconds to start, the same unit as the `time` that `@audiorective/clock` hands out on each grid point. Default now; a time in the past plays now.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `pitch`      | Semitones added to the hit's transposition. Default 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `offset`     | Seconds into a buffer where playback starts, like `AudioBufferSourceNode.start`'s offset. Default 0; ignored by factories and tones.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `duration`   | Seconds to play: a buffer's portion length (default to its end, its length divided by the playback rate), or `hit.duration` for a factory or tone (default held until stop). A buffer plays from `offset` for `duration` seconds of buffer, like `AudioBufferSourceNode.start(when, offset, duration)`; a sequencer step's or clip's length does not cut it. With `loop` it is how long the loop is held before its release.                                                                                                                                                                       |
| `loop`       | Buffers only: repeat the buffer (or the region `loopStart`..`loopEnd`) until the voice is stopped or `duration` is over. Default false; ignored by factories and tones. The loop plays at the hit's pitch and `offset` is where the first pass starts. A looping voice has no end of its own, so `duration` is the hold time, not a portion of the buffer. For a finite `duration` (a sequencer step, `trigger({ duration })`) the loop ends after that long and fades over `release` like any held voice; a choke or `stopAll` fades it the same way. `PadBank` pads take it per pad and per hit. |
| `loopStart`  | Seconds into the buffer where each repeat begins, with `loop`. Default 0. The part before it plays once, as an intro.                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `loopEnd`    | Seconds into the buffer where each repeat ends and jumps back to `loopStart`, with `loop`. Default the end of the buffer. A region where `loopEnd` is not after `loopStart` loops the whole buffer, like `AudioBufferSourceNode`.                                                                                                                                                                                                                                                                                                                                                                  |
| `detune`     | Cents added to the hit's pitch, -1200..1200 for a note's `detune` (any finite value here). Default 0.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `expression` | Pitch (cents), gain (linear) and timbre (0 to 1) curves in seconds from `when`; see `HitExpression`. A built-in tone or buffer applies pitch and gain sample-accurately and has no timbre. `MidiClip` hands a note's `detune` and `expression` to a `Sampler` this way.                                                                                                                                                                                                                                                                                                                            |

<!-- /api -->

### Voice

<!-- api: core Voice -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

One sounding hit, returned by `trigger` and `noteOn`. Freed by the player when it ends; you never construct one.

```typescript fragment: generated from the declarations
interface Voice {
  readonly note: number | null;
  readonly when: number;
  readonly playing: ReadonlyCell<boolean>;
  readonly started: ReadonlyCell<boolean>;
  stop(when?: number): void;
  express?(target: { pitchCents?: number; gain?: number; gainFactor?: number; when?: number; ramp?: number }): boolean;
}
```

| Member      | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `note`      | MIDI note it plays, or null when made by `trigger`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `when`      | Audio-context seconds it starts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `playing`   | True until it has ended (stopped, stolen, choked, or ran out), including while it is still scheduled ahead.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `started`   | False while the voice is scheduled ahead, true once the context clock has reached `when` (a timer aligned to audio time flips it); a voice stopped before it starts stays false.                                                                                                                                                                                                                                                                                                                                            |
| `stop()`    | Fades out over the player's `release` from `when` (default now), then ends. With no time or a past time the voice ends for its callers at once (`playing` is false and the player's voice count drops) while the nodes ring out over `release` and then disconnect. A later `stop(when)` replaces an earlier pending one, like `AudioScheduledSourceNode.stop`. Stopping a voice that has not started yet drops it silently (`playing` goes false, `started` stays false). Calling it again after the release does nothing. |
| `express()` | Change one built-in buffer voice. Returns false after release or for a time at or beyond its stop. Supply pitch or one gain field. Omitted lanes keep their schedules.                                                                                                                                                                                                                                                                                                                                                      |

<!-- /api -->

### playSound

<!-- api: core playSound PlaySoundOptions assertSound noteNumber -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Plays one hit of `sound` into `destination`: connects the factory's output behind one velocity gain, starts every source at `hit.when`, holds an open-ended voice for `hit.duration`, fades it over `options.release` when stopped, and frees every node when it ends. This is the voice machinery under `Sampler`, `PadBank`, sequencer lanes and launcher clips, exported for blocks that own their own routing. Use `Sampler` unless you need your own gating, as `PadBank` does for choke.

```typescript fragment: generated from the declarations
function playSound(context: BaseAudioContext, sound: Sound, destination: AudioNode, hit: SoundHit, options?: PlaySoundOptions): Voice;
```

What `playSound` takes besides the hit.

```typescript fragment: generated from the declarations
type PlaySoundOptions = Readonly<{
  release?: number | (() => number);
  note?: number | null;
  hold?: boolean;
  offset?: number;
  span?: number;
  loop?: boolean;
  loopStart?: number;
  loopEnd?: number;
  onFree?: () => void;
}>;
```

| Member      | What it does                                                                                                                                          |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `release`   | Seconds a stopped voice fades out. Default 0.005. A function is read each time the voice is released, so the fade follows a live value.               |
| `note`      | MIDI note the voice reports. Default null.                                                                                                            |
| `hold`      | Hold an open-ended voice for `hit.duration` before fading it. Default true; false leaves `hit.duration` informational and only `stop` ends the voice. |
| `offset`    | Seconds into a buffer where playback starts. Default 0.                                                                                               |
| `span`      | Seconds of a buffer to play. Default to its end. Ignored with `loop`: a looping voice is held for `hit.duration`.                                     |
| `loop`      | Buffers only: repeat the buffer, or the region `loopStart`..`loopEnd`, until the voice is stopped or `hit.duration` is over. Default false.           |
| `loopStart` | Seconds into the buffer where each repeat begins, with `loop`. Default 0.                                                                             |
| `loopEnd`   | Seconds into the buffer where each repeat ends, with `loop`. Default the end of the buffer.                                                           |
| `onFree`    | Called once when every node of the voice is disconnected, after a release has rung out.                                                               |

Throws unless `sound` is a note name, an AudioBuffer or a function.

```typescript fragment: generated from the declarations
function assertSound(sound: unknown): asserts sound is Sound;
```

MIDI number of a note name or number. Throws for anything that is not a MIDI note from 0 to 127.

```typescript fragment: generated from the declarations
function noteNumber(note: number | NoteName): number;
```

<!-- /api -->

### BufferPlayer

<!-- api: core BufferPlayer BufferPlayerOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Buffer-backed single-playhead transport — the "deck". One persistent source you start(), stop(), and loop, on the sample-accurate AudioContext clock. Unlike Sampler (polyphonic, fire-and-forget voices), the source lives for the whole play session, so its `rate` is a real schedulable AudioParam you can ramp for tempo/pitch moves (spin-down, tempo-match). For SFX/one-shots use Sampler; for long-form streamed files use FilePlayer. The source node is one-shot (an AudioBufferSourceNode can't restart), so each start() builds a fresh node and `rate` is rebound to its playbackRate — see SchedulableParam.rebind. Scheduled rate automation belongs to the current play session; stop() ends it and the next start() re-anchors to the base rate. `params.rate` stays one stable reference, so `useValue(player.params.rate)` gives a live pitch readout. `params.volume` binds once to the persistent output gain and never rebinds, so fades work across starts. A phase-locked multi-stem instrument is several `BufferPlayer`s that share one `start(t0)` and are ramped together; the layering is composition.

```typescript fragment: generated from the declarations
class BufferPlayer extends AudioProcessor<
  {
    volume: SchedulableParam;
    rate: SchedulableParam;
    loop: Param<boolean>;
    loopStart: Param<number>;
    loopEnd: Param<number>;
    buffer: Param<AudioBuffer | null>;
  },
  {
    isPlaying: ReadonlyCell<boolean>;
  }
> {
  constructor(ctx: BaseAudioContext, opts?: BufferPlayerOptions);
  get output(): AudioNode;
  get buffer(): AudioBuffer | null;
  set buffer(b: AudioBuffer | null);
  start(when?: number, offset?: number): void;
  stop(when?: number): void;
  get loop(): boolean;
  set loop(v: boolean);
  get loopStart(): number;
  set loopStart(v: number);
  get loopEnd(): number;
  set loopEnd(v: number);
  dispose(): void;
}
```

| Member             | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `output`           | The output gain; connect it to `Spatial`, an EQ or `ctx.destination`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `buffer`           | Hot-swappable; the new buffer takes effect on the next start(). Reads and writes `params.buffer`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `start()`          | Begin playback at ctx-time `when` (default now), from buffer `offset` seconds. A no-op if already playing or no buffer is set (single live source).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `stop()`           | Stop playback. With a future `when`, the source plays until then and its natural end finalizes state; immediate stop tears down now.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `loop`             | Loop the buffer. Reads and writes `params.loop`; applies to a playing source immediately.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `loopStart`        | Loop start in seconds. Reads and writes `params.loopStart`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `loopEnd`          | Loop end in seconds (0 = buffer end). Reads and writes `params.loopEnd`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `dispose()`        | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.volume`    | Output gain 0..1.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.rate`      | Playback rate, schedulable (the point of this class). `read()` returns the live `playbackRate` during an automation; `.value` returns the last `ParamSync` sample (about 10 Hz).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `params.loop`      | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.loopStart` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.loopEnd`   | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.buffer`    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.isPlaying`  | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

```typescript fragment: generated from the declarations
interface BufferPlayerOptions {
  buffer?: AudioBuffer;
  loop?: boolean;
  loopStart?: number;
  loopEnd?: number;
  playbackRate?: number;
  volume?: number;
}
```

| Member         | What it does                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------- |
| `buffer`       | Decoded sample. Settable later via `.buffer` (applies on next start).                         |
| `loop`         | Loop the buffer. Default false.                                                               |
| `loopStart`    | Loop start in seconds. Default 0.                                                             |
| `loopEnd`      | Loop end in seconds. Default 0 → falls back to buffer end (musical-loop / decode-tail guard). |
| `playbackRate` | Starting playback rate; also the rate a restart re-anchors to. Default 1.                     |
| `volume`       | Output gain (0..1). Default 1.                                                                |

<!-- /api -->

### FilePlayer

<!-- api: core FilePlayer FilePlayerOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Streaming sound source — the "track". You operate it: play/pause/seek/stop over a single moving playhead, with reactive isPlaying/currentTime/duration. Backed by an HTMLAudioElement (streams; no full decode) — for music and long-form audio. For polyphonic SFX use Sampler; for an in-memory single playhead, BufferPlayer. Spatial/EQ compose externally via `player.output -> ...`. The cells are written only by the player, from the element's events and its own methods.

```typescript fragment: generated from the declarations
class FilePlayer extends AudioProcessor<
  {
    volume: SchedulableParam;
    loop: Param<boolean>;
    playbackRate: Param<number>;
  },
  {
    isPlaying: ReadonlyCell<boolean>;
    currentTime: ReadonlyCell<number>;
    duration: ReadonlyCell<number>;
    error: ReadonlyCell<MediaError | null>;
  }
> {
  readonly audio: HTMLAudioElement;
  constructor(ctx: AudioContext, opts?: FilePlayerOptions);
  get position(): number;
  get output(): AudioNode;
  get src(): string | null;
  set src(url: string | null);
  get loop(): boolean;
  set loop(v: boolean);
  get playbackRate(): number;
  set playbackRate(v: number);
  play(): Promise<void>;
  pause(): void;
  seek(t: number): void;
  stop(): void;
  onEnded(cb: () => void): () => void;
  dispose(): void;
}
```

| Member                | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `audio`               | The underlying media element — a deliberate escape hatch for advanced needs (e.g. reading `audio.paused` for synchronous play-state, or native attrs the wrapper doesn't surface). The internal event listeners keep the reactive cells in sync even if a caller drives the element directly.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `position`            | The playhead in seconds, read live from the element (a plain getter, not tracked): read it per frame to animate; `cells.currentTime` only changes at `timeupdate`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `output`              | The player's output node (after `volume`); connect it like any node.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src`                 | The media URL, tracked by effects; assigning a new one stops playback, resets `cells.currentTime` to 0 and `cells.duration` to NaN until metadata loads. Null clears it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `loop`                | Loop the stream. Reads and writes `params.loop`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `playbackRate`        | Playback rate. Reads and writes `params.playbackRate`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `play()`              | Starts playback like `HTMLMediaElement.play()` and rejects with the element's own `DOMException`: `NotAllowedError` when the browser blocks autoplay (play again from a user gesture), `AbortError` when a `src` change or `pause()` interrupts it, `NotSupportedError` with no `src` or an undecodable one. Nothing is swallowed, so catch it where the user can act (for example show a press-play notice on `NotAllowedError`) and ignore `AbortError`.                                                                                                                                                                                                                                                                                              |
| `pause()`             | Pauses and keeps the playhead where it is; `play()` resumes from there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `seek()`              | Moves the playhead to `t` seconds, clamped to `0..duration` (to `>= 0` while the duration is unknown). Playing continues.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `stop()`              | Pauses and returns the playhead to 0 seconds.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `onEnded()`           | Run `cb` each time playback reaches the end. Returns a function that removes it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `dispose()`           | Stops, disconnects and releases everything this processor owns. Safe to call twice. It disconnects everything connected with `connect()` and every edge that fed it, disposes every graph made with `defineGraph`, stops all effects, and calls `dispose()` on every param in `params` (cleaning up bind effects and `ParamSync` registrations). It also stops and disconnects any internally created `ConstantSourceNode`s and the silent gain that keeps them alive, leaves every engine the processor was registered with (so the engine does not dispose it a second time), and clears, closes and disconnects every node made with the `worklet` helper. Cells are not disposed: they are plain reactive containers with no audio-graph resources. |
| `params.volume`       | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.loop`         | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `params.playbackRate` | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cells.isPlaying`     | True while playing; the state to render, also when `play()` rejects.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `cells.currentTime`   | The playhead in seconds, updated on the element's `timeupdate` (about 4 Hz) and on seeks: right for a time label, too coarse to animate a playhead; read `position` per frame for that.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `cells.duration`      | Track length in seconds; NaN until `loadedmetadata` fires.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `cells.error`         | The element's `MediaError` after a load or decode failure, `null` otherwise and again once `src` is set.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

```typescript fragment: generated from the declarations
interface FilePlayerOptions {
  src?: string;
  loop?: boolean;
  volume?: number;
  playbackRate?: number;
  crossOrigin?: string | null;
  preload?: "none" | "metadata" | "auto";
}
```

| Member         | What it does                                                                             |
| -------------- | ---------------------------------------------------------------------------------------- |
| `src`          | Stream URL. Settable later via `.src`.                                                   |
| `loop`         | Loop the stream (sets audio.loop). Default false.                                        |
| `volume`       | Output gain (0..1). Default 1.                                                           |
| `playbackRate` | Playback rate. Default 1.                                                                |
| `crossOrigin`  | Element crossOrigin (needed for MediaElementSource on remote URLs). Default "anonymous". |
| `preload`      | Element preload hint. Default "metadata".                                                |

<!-- /api -->

### loadAudioBuffer

<!-- api: core loadAudioBuffer AudioBufferCache -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/core. Edit the JSDoc in packages/core/src, not this block. -->

Fetch a URL and decode it into an AudioBuffer on the given context. Any `BaseAudioContext` works, so it serves `renderOffline` too.

```typescript fragment: generated from the declarations
function loadAudioBuffer(ctx: BaseAudioContext, url: string): Promise<AudioBuffer>;
```

Caches decoded AudioBuffers by URL and dedupes concurrent loads. One decoded buffer can feed many Samplers/voices. Lifetime is explicit — call clear() to release. Takes any `BaseAudioContext`.

```typescript fragment: generated from the declarations
class AudioBufferCache {
  constructor(ctx: BaseAudioContext);
  load(url: string): Promise<AudioBuffer>;
  clear(): void;
}
```

| Member    | What it does                                                                                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load()`  | Fetches and decodes `url` once per cache; later calls share the same promise. A failed load is dropped so a retry fetches again.                                                 |
| `clear()` | Forget all cached entries. Does not cancel in-flight loads — a load still in flight when clear() runs will resolve normally for its awaiters, but its result won't be re-cached. |

<!-- /api -->
