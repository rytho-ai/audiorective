---
title: Sound Playback
---

Three classes play sound: `Sampler` for overlapping hits, `BufferPlayer` for a loop held in memory, and `FilePlayer` for a long streamed track. [Choosing Playback](./choosing-playback.md) helps you pick one.

Three primitives cover audio playback (`Sampler` plays any `Sound`, `BufferPlayer` and `FilePlayer` are single playheads). They split on two axes — **source** (in-memory `AudioBuffer` vs streamed file) and **voice model** (polyphonic vs single playhead). For a how-to-choose walkthrough see `choosing-playback.md`.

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

## `loadAudioBuffer` / `AudioBufferCache`

Before a `Sampler` can play anything it needs an `AudioBuffer`. Two helpers handle fetching and decoding; both take any `BaseAudioContext`, so they serve `renderOffline` too:

```typescript
import { loadAudioBuffer, AudioBufferCache } from "@audiorective/core";

// one-shot fetch + decode
const buffer = await loadAudioBuffer(ctx, "/sounds/snare.wav");

// cached — dedupes concurrent loads, evicts on failure
const cache = new AudioBufferCache(ctx);
const [kick, snare] = await Promise.all([cache.load("/sounds/kick.wav"), cache.load("/sounds/snare.wav")]);
cache.clear(); // drop all cached entries
```

`AudioBufferCache.load()` is safe to call multiple times with the same URL — concurrent callers share the in-flight request and receive the same resolved `AudioBuffer`.

### Recipe: reverse a buffer

Reversal is a few lines of public Web Audio, so the toolkit has no helper. Copy each channel before reversing it so the source buffer is untouched, then pass the result as the `sound` of a `Sampler` or the buffer of a `BufferPlayer`:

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

## Sampler

Polyphonic player of one `Sound`. Each `trigger()` or `noteOn()` starts a new voice that layers over the others, up to `polyphony`. Its output is not connected: `sampler.connect(context.destination)`.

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

**Constructor options** (`SamplerOptions`):

| Option      | Type                 | Default    | Description                                                                                                          |
| ----------- | -------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `sound`     | `Sound`              | none       | What each voice plays; settable later through `sampler.sound`.                                                       |
| `rootNote`  | `number`             | `60`       | MIDI note at which `sound` plays at its natural pitch; `noteOn(n)` transposes by `n - rootNote`.                     |
| `lowNote`   | `number`             | `0`        | Lowest note `noteOn` plays; lower notes are ignored (it returns `null`).                                             |
| `highNote`  | `number`             | `127`      | Highest note `noteOn` plays; higher notes are ignored.                                                               |
| `polyphony` | `number`             | `32`       | Maximum voices sounding or scheduled at once.                                                                        |
| `steal`     | `"oldest" \| "none"` | `"oldest"` | At the cap: release the oldest voice and play the new hit, or drop the new hit.                                      |
| `release`   | `number`             | `0.005`    | Start value of `params.release`: seconds a voice fades out when stopped (`noteOff`, `voice.stop`, steal, `stopAll`). |
| `volume`    | `number`             | `1`        | Start value of `params.volume` (0..1).                                                                               |
| `signal`    | `AbortSignal`        | none       | Aborting the signal calls `dispose()`.                                                                               |

**Public surface:**

```typescript fragment: signature listing, not runnable code
sampler.sound: Sound | null                     // tracked; the next hit uses it
sampler.output: GainNode                        // summing gain; use sampler.connect(...)
sampler.params.volume: SchedulableParam         // output gain 0..1
sampler.params.release: Param<number>           // seconds of fade-out applied when a voice is released; changes apply to voices released afterwards
sampler.params.sustain: Param<boolean>          // sustain pedal (MIDI CC64), default false: while true, noteOff keeps the held voices sounding; false releases them
sampler.cells.activeVoices: ReadonlyCell<number> // voices sounding (started, not ended); a voice scheduled ahead joins at its start time
sampler.cells.heldNotes: ReadonlyCell<readonly number[]> // notes with at least one sounding voice, ascending

sampler.trigger(options?: PlayOptions): Voice | null
// null when there is no sound, or steal:"none" dropped the hit.
sampler.noteOn(note: number | NoteName, options?: PlayOptions): Voice | null
// pitch = note - rootNote + options.pitch. A note struck again adds a voice. null outside lowNote..highNote.
sampler.noteOff(note: number | NoteName, when?: number): void // releases the held voices of `note` started by `when`; an earlier `when` than a voice's pending release moves it earlier, a later one is ignored
sampler.stopAll(when?: number): void
sampler.dispose(): void
```

`PlayOptions` (all optional, shared by `Sampler`, `PadBank` and `playSound` callers):

```typescript
type PlayOptions = Readonly<{
  velocity?: number; // 0..1, scales this voice's level (default 1)
  when?: number; // AudioContext seconds to start (default now; a past time plays now)
  pitch?: number; // semitones added to the hit's transposition (default 0)
  offset?: number; // seconds into a buffer where playback starts (default 0)
  duration?: number; // seconds to play: a buffer's portion (default to its end) or hit.duration for a factory or tone (default held until stop); with `loop`, how long the loop is held
  loop?: boolean; // buffers only: repeat the buffer until stopped or `duration` is over (default false)
  loopStart?: number; // seconds into the buffer where each repeat begins (default 0)
  loopEnd?: number; // seconds into the buffer where each repeat ends (default the buffer's end)
  detune?: number; // cents added to the pitch for the whole hit (default 0)
  expression?: HitExpression; // pitch (cents) and gain (linear) curves in seconds from `when`
}>;
```

`when` is absolute `AudioContext` time, the unit `@audiorective/clock` hands you as `time` on each grid point, so a sequencer passes it straight through as `trigger({ when: time })`. See `clock.md`.

**Sustain and release.** `params.release` is read when a voice is released, so a release knob is `sampler.params.release.value = seconds` with no rebuild. With `params.sustain` on, `noteOff` marks the held voices of the note as sustained instead of releasing them; setting it back to `false` releases every sustained voice at the current time. A sustained note struck again adds a voice as usual. `cells.heldNotes` and `cells.activeVoices` are the state a keyboard or meter view reads: a voice scheduled with a future `when` is not counted, and its `voice.started` is `false`, until the context clock reaches `when` (a timer aligned to audio time flips it, like the `PadBank` cleanup timer).

**Polyphony and steal.** With `polyphony: 1` and `steal: "oldest"` each hit replaces the last one over `release`: the pad recipe. `cells.activeVoices` is then `1` while the latest hit plays and never exceeds the cap during a steal. With `steal: "none"` the new hit is dropped and `trigger` returns `null`. For clock-scheduled dynamics automate `params.volume` (linear gain; convert dB with `dbToGain` from `@audiorective/effects`).

## Sound

`Sound` is what every player plays per hit: a note name (`"C4"`, the built-in triangle tone), an `AudioBuffer`, or a `SoundFactory`. `Sampler`, `PadBank` pads, `StepSequencer` lanes and `ClipLauncher` `{ sound }` clips all take it, so one object serves a button and a lane.

```typescript
type SoundFactory = (context: BaseAudioContext, hit: SoundHit) => AudioScheduledSourceNode | SoundVoice;
type SoundHit = Readonly<{ when: number; velocity: number; pitch: number; duration: number; detune?: number; expression?: HitExpression }>;
type HitExpression = Readonly<{ pitch?: readonly HitPoint[]; gain?: readonly HitPoint[] }>; // HitPoint: { time: seconds from `when`, value }
type SoundVoice = Readonly<{ output: AudioNode; sources: readonly AudioScheduledSourceNode[]; duration?: number }>;
```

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

The voice rules, the same for every player:

- The factory never connects or starts nodes. Return the nodes unconnected and unstarted; schedule envelopes from `hit.when`. The player connects `output` (behind one velocity gain), starts every source at `hit.when`, stops every source, fades the voice out over `release`, disconnects the nodes when the sources have ended and updates its cells.
- Velocity is applied once, by the player, after the factory's output. `hit.velocity` is for timbre only; scaling gain by it in the factory applies it twice.
- A voice without its own `duration` is held for `hit.duration`, then faded out over `release`. `hit.duration` is the step length for a sequencer lane, the clip length for a launcher clip, and `Infinity` for `trigger` and `noteOn`, which are held until `voice.stop()` or `noteOff`.
- A `SoundVoice` with `duration` is a one-shot: its sources stop that many seconds after `hit.when` however long the hit is held.
- `hit.pitch` is semitones from the natural pitch. A factory applies it itself; a buffer follows it as `playbackRate = 2 ** (pitch / 12)`. A buffer plays from `offset` for `duration` seconds of buffer (default to its end, its length divided by the rate), mirroring `AudioBufferSourceNode.start(when, offset, duration)`; a sequencer step's or clip's length does not cut it. For a factory or tone the `duration` option becomes `hit.duration`.
- A buffer with `loop: true` repeats until the voice is stopped or, for a hit with a finite `duration` (a sequencer step, `trigger({ duration })`), until that long has passed; it then fades over `release` like any held voice, and a choke or `stopAll` fades it the same way. `loopStart` and `loopEnd` (seconds into the buffer, `loopEnd` default the buffer's end) pick the repeated region, so the part before `loopStart` plays once as an intro; a region where `loopEnd` is not after `loopStart` loops the whole buffer, as `AudioBufferSourceNode` does. The loop plays at the hit's pitch, and `offset` is where the first pass starts. A looping voice has no end of its own, so `duration` is the hold time, not a portion of the buffer. A factory or tone ignores `loop`. `Sampler.trigger` and `Sampler.noteOn` take it per hit (`noteOn("C4", { loop: true })` sustains until `noteOff`), and `PadBank` pads take it per pad and per hit.
- `hit.detune` (cents) and `hit.expression` (curves in seconds from `hit.when`: `pitch` in cents on top of `detune`, linear between points with the first value held before the first point and the last after the last; `gain` a multiplier of the level) are absent for a plain hit. A buffer and a note name follow them sample-accurately (`detune` on the source, a gain stage for the `gain` curve); a factory reads them itself, as it reads `hit.pitch`. `Sampler.noteOn(note, { detune, expression })` and `playSound` pass them on; a `MidiClip` hands a note's `detune` and `expression` to a `Sampler` this way (see `midi.md`).
- A note name plays a triangle oscillator at that note's frequency times `2 ** (hit.pitch / 12)` through a 4 ms attack and, for a finite `hit.duration` (at least 50 ms), an exponential decay over it; with `Infinity` it sustains at the tone's peak (0.5, headroom for several voices) until stopped.
- `hit.when` is never in the past.

## Voice

`trigger()` and `noteOn()` return a `Voice`, freed by the player when it ends. You never construct one.

```typescript
interface Voice {
  readonly note: number | null; // MIDI note, or null from trigger
  readonly when: number; // AudioContext seconds it starts
  readonly playing: ReadonlyCell<boolean>; // true until it has ended (stopped, stolen, choked or ran out), scheduled ahead included
  readonly started: ReadonlyCell<boolean>; // false while scheduled ahead, true once the context clock reaches `when`; stays false for a voice stopped before it starts
  stop(when?: number): void; // fade out over `release` from `when` (default now), then end
}
```

`stop()` with no time or a past time ends the voice for its callers at once (`playing` is `false`, `activeVoices` drops) while the nodes ring out over `release` and then disconnect. A later `stop(when)` replaces an earlier pending one, like `AudioScheduledSourceNode.stop`; stopping a voice that has not started yet drops it silently (`playing` goes `false`, `started` stays `false`), like Web Audio's `stop` before `start`. Calling `stop()` again after the voice has been released does nothing.

## `playSound`

`playSound(context, sound, destination, hit, options?)` is the voice machinery under `Sampler`, `PadBank`, sequencer lanes and launcher clips, exported for blocks that own their own routing. It returns a `Voice`.

```typescript
const voice = playSound(ctx, zap, bus, { when, velocity: 1, pitch: 0, duration: 0.25 }, { release: 0.01 });
```

`options` (`PlaySoundOptions`): `release` (seconds, or a function read each time the voice is released; default `0.005`), `note` (the MIDI note the voice reports, default `null`), `hold` (default `true`; `false` leaves `hit.duration` informational so only `stop` ends an open-ended voice) and `onFree` (called once when every node is disconnected, after a release has rung out). `assertSound(value)` throws unless `value` is a note name, an `AudioBuffer` or a function, and `noteNumber(note)` returns the MIDI number of a number or note name (`"C4"` is 60) or throws. Use `Sampler` unless you need your own gating, as `PadBank` does for choke.

## BufferPlayer

Buffer-backed **single-playhead transport** — the "deck". One persistent source you `start()`, `stop()`, and loop on the sample-accurate AudioContext clock. Where `Sampler` fires throwaway voices, `BufferPlayer` keeps its source alive for the whole play session, so its **`rate` is a real schedulable `AudioParam`** — ramp it for tempo/pitch moves (vinyl spin-down, tempo-match). Use it for beat-locked loops and stems; use `Sampler` for SFX, `FilePlayer` for streamed long-form.

```typescript
import { BufferPlayer, AudioBufferCache } from "@audiorective/core";

const cache = new AudioBufferCache(ctx);
const deck = new BufferPlayer(ctx, { loop: true, loopEnd: 3.69 }); // loopEnd = musical length, guards opus decode tail
deck.output.connect(ctx.destination);
deck.buffer = await cache.load("/loops/break.opus");

deck.start(ctx.currentTime + 0.1); // sample-accurate, phase-locked to a shared t0
deck.params.volume.linearRampToValueAtTime(0, ctx.currentTime + 2);

// DJ spin-down — schedule on the live source's playbackRate
const at = ctx.currentTime;
deck.params.rate
  .cancelScheduledValues(at)
  .setValueAtTime(deck.params.rate.read(), at)
  .exponentialRampToValueAtTime(0.04, at + 1.3);
```

**Constructor options** (`BufferPlayerOptions`):

| Option         | Type                  | Default | Description                                                                              |
| -------------- | --------------------- | ------- | ---------------------------------------------------------------------------------------- |
| `buffer`       | `AudioBuffer \| null` | `null`  | Initial buffer (hot-swappable via `.buffer =`, applies next `start()`)                   |
| `loop`         | `boolean`             | `false` | Loop the buffer                                                                          |
| `loopStart`    | `number`              | `0`     | Loop start (seconds)                                                                     |
| `loopEnd`      | `number`              | `0`     | Loop end (seconds); `0` → buffer end. Set it for musical-loop length / decode-tail guard |
| `playbackRate` | `number`              | `1`     | Starting rate; also the rate a restart re-anchors to                                     |
| `volume`       | `number`              | `1`     | Output gain 0–1                                                                          |

**Public surface:**

```typescript fragment: signature listing, not runnable code
player.buffer: AudioBuffer | null      // hot-swap; takes effect on next start(). Reads and writes `params.buffer`
player.output: AudioNode               // output gain; connect → Spatial / EQ / destination
player.params.volume: SchedulableParam // output gain 0..1
player.params.rate: SchedulableParam   // playback rate — schedulable (the point of this primitive)
player.params.buffer: Param<AudioBuffer | null> // `player.buffer` reads and writes it; tracked by effects
player.params.loop: Param<boolean>      // `player.loop` reads and writes it; applies to a playing source immediately
player.params.loopStart: Param<number> // `player.loopStart`
player.params.loopEnd: Param<number>   // `player.loopEnd`
player.cells.isPlaying: ReadonlyCell<boolean> // written only by the player

player.start(when?: number, offset?: number): void  // sample-accurate; no-op while playing or with no buffer
player.stop(when?: number): void                     // immediate, or future-dated (plays until `when`)
player.loop = true; player.loopStart = 0; player.loopEnd = 3.69;  // same as writing params.loop / loopStart / loopEnd; write through to the live source
player.dispose(): void
```

**Why `rate` is schedulable but the others aren't special.** An `AudioBufferSourceNode` is one-shot — `stop()` permanently kills it, so each `start()` builds a fresh node with a fresh `playbackRate`. `BufferPlayer` keeps `params.rate` a **stable reference** (so `useValue(player.rate)` gives a live pitch readout) and re-points it at the new node's `playbackRate` via [`SchedulableParam.rebind`](./core-params.md#schedulableparam) on every `start()`. Consequences:

- Scheduled rate automation belongs to the **current play session**. `stop()` ends it; the next `start()` re-anchors to the base rate (no stale spin-down carries over).
- `params.volume` binds once to the persistent output gain — it never rebinds, and fades just work across starts.
- `read()` returns the live `playbackRate` during an automation; `.value` returns the last `ParamSync`-sampled value (~10 Hz).

A phase-locked multi-stem "instrument" (e.g. a beat made of layered loops) is **N `BufferPlayer`s** sharing one `start(t0)` and ramped together — the library primitive stays one buffer; the layering is composition.

## FilePlayer

Streaming track player backed by `HTMLAudioElement`. Suitable for music and long-form audio where fully decoding into an `AudioBuffer` would be prohibitive. Has a single playhead; use `Sampler` when you need polyphony.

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

**Constructor options** (`FilePlayerOptions`):

| Option         | Type                         | Default       | Description                         |
| -------------- | ---------------------------- | ------------- | ----------------------------------- |
| `src`          | `string`                     | —             | Initial source URL                  |
| `loop`         | `boolean`                    | `false`       | Loop playback                       |
| `volume`       | `number`                     | `1`           | Output gain 0–1                     |
| `playbackRate` | `number`                     | `1`           | Playback rate                       |
| `crossOrigin`  | `string \| null`             | `"anonymous"` | CORS attribute on the audio element |
| `preload`      | `"none"\|"metadata"\|"auto"` | `"metadata"`  | `<audio>` preload hint              |

**Public surface:**

```typescript fragment: signature listing, not runnable code
player.audio: HTMLAudioElement         // escape hatch for direct DOM access
player.output: AudioNode               // MediaElementSource → connect here
player.src: string | null              // getter/setter; setter loads + resets state; the getter is tracked by effects
player.params.volume: SchedulableParam
player.params.loop: Param<boolean>
player.params.playbackRate: Param<number>
player.cells.isPlaying: ReadonlyCell<boolean>    // cells are written only by the player,
player.cells.currentTime: ReadonlyCell<number>   // from the element's events and its own methods; updates at timeupdate (~4 Hz)
player.cells.duration: ReadonlyCell<number>      // NaN until loadedmetadata fires
player.cells.error: ReadonlyCell<MediaError | null> // the element's error after a load/decode failure; null again once src is set
player.position: number                // the playhead read live from the element; plain getter, read it per frame

// property forms of the params
player.loop = true;
player.playbackRate = 1.5;

player.play(): Promise<void>   // rejects like HTMLMediaElement.play(): NotAllowedError, AbortError, NotSupportedError
player.pause(): void
player.seek(t: number): void
player.stop(): void            // pause + seek(0)
player.onEnded(cb: () => void): () => void   // returns an unsubscribe
player.dispose(): void
```

**`play()` rejects with the element's own `DOMException`, exactly as `HTMLMediaElement.play()` does:** `NotAllowedError` when the browser blocks autoplay before a user gesture, `AbortError` when a `src` change or `pause()` interrupts the request, `NotSupportedError` when there is no `src` or the media cannot be decoded. Nothing is swallowed, so catch it where the user can act: `player.play().catch((error) => { if (error.name === "NotAllowedError") showPressPlayNotice(); })`, ignoring `AbortError`. `player.cells.isPlaying` stays the state to render. A plain control bar that reports its own play failures is [`mountPlayer` with `fromFilePlayer(player)`](./widgets.md#plain-player-controls).

```typescript prelude=player:FilePlayer
// React example — bind transport cells to UI
const isPlaying = useValue(player.cells.isPlaying);
const currentTime = useValue(player.cells.currentTime);
const duration = useValue(player.cells.duration);
```
