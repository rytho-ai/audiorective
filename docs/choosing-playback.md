---
title: Choosing Playback
---

`@audiorective/core` ships three ways to play audio: **`Sampler`**, **`BufferPlayer`**, and **`FilePlayer`**. They are not interchangeable — picking the wrong one shows up as subtle bugs (loops that drift off the beat, a rate you can't automate, a 60-minute file decoded into memory). This guide picks the right one.

All three are output-only `AudioProcessor`s: they expose `output` and `params.volume`, and you compose EQ / `Spatial` / routing downstream (`player.output → … → ctx.destination`). The full API for each is in `core.md`.

## The two axes

Every choice comes down to two independent questions:

1. **Source** — is the audio an in-memory `AudioBuffer` (you decoded it up front) or a streamed file (an `HTMLAudioElement` pulls it progressively, no full decode)?
2. **Voice model** — do you fire **many overlapping** copies (polyphonic), or drive **one moving playhead** (single)?

That yields the lineup. Three of the four combinations are real primitives; the only empty cell is **polyphonic over a streamed source** — overlapping a live download is nonsensical.

|                     | In-memory `AudioBuffer` | Streamed file (`HTMLAudioElement`) |
| ------------------- | ----------------------- | ---------------------------------- |
| **Polyphonic**      | `Sampler`               | —                                  |
| **Single playhead** | `BufferPlayer`          | `FilePlayer`                       |

> Live realtime input (microphone, WebRTC, a remote `MediaStream`) is **not** covered by any of these — it's a different category (a non-seekable live faucet, no transport). A dedicated primitive is future work; for now route a `MediaStreamAudioSourceNode` into your graph by hand.

## Decision flow

```dot
digraph choose_playback {
  rankdir=TB;
  node [shape=box];

  long [shape=diamond, label="Long-form file you'd rather\nstream than fully decode?\n(music, podcast, >~1 min)"];
  poly [shape=diamond, label="Need many overlapping or\nretriggered copies?\n(drum hits, SFX, stingers)"];
  file [label="FilePlayer\nplay / pause / seek / stop\nreactive currentTime + duration"];
  sampler [label="Sampler\ntrigger() / noteOn() → Voice\n(polyphonic, buffer or factory)"];
  buffer [label="BufferPlayer\nstart / stop / loop\nschedulable rate (beat-locked)"];

  long -> file [label="yes"];
  long -> poly [label="no"];
  poly -> sampler [label="yes"];
  poly -> buffer [label="no — one playhead,\nin memory"];
}
```

In words:

1. **Streamed long-form?** (music track, podcast, anything you'd rather not fully decode into RAM) → **`FilePlayer`**.
2. Otherwise, **need overlap / retriggering?** (a hi-hat hit while the last one rings, layered one-shots) → **`Sampler`**.
3. Otherwise — one in-memory source you `start`/`stop`/loop, especially **beat-locked or with pitch/tempo automation** → **`BufferPlayer`**.

## Per-primitive

### `Sampler` — the drum pad

**Use when** you trigger a sound that may overlap: SFX, percussion, one-shots, stingers, a keyboard of one sample or one synth voice. The sound is a note name, a decoded `AudioBuffer` (`offset`/`duration` play a region) or a `SoundFactory`. `trigger()` and `noteOn()` spawn a `Voice` each call; `polyphony` (default 32) + `steal` cap the overlap.

**Avoid when** you need a _stable_ transport you schedule against. A `Voice` has `stop` and nothing else: no seek, loop region or playback-rate param to ramp. For a schedulable rate, that's `BufferPlayer`.

**Single-voice pad (last trigger wins).** `polyphony: 1` + `steal: "oldest"` + a short `release`. This is the `Tone.Player` shape for sample pads, metronome clicks, and clip players:

| `Tone.Player`                  | `Sampler`                                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `start(when)`                  | `trigger({ when, velocity, pitch })`                                                                                           |
| `fadeOut`                      | `release` (constructor option or live `params.release`, seconds)                                                               |
| `reverse`                      | a reversed copy of the buffer as the `sound` ([recipe](./core-playback.md#recipe-reverse-a-buffer))                            |
| `mute`                         | `params.volume.value = 0`                                                                                                      |
| `volume` (dB, schedulable)     | `params.volume` (linear, schedulable; `10 ** (dB / 20)` for dB, [recipe](./effects-mixing.md#recipe-decibels-and-linear-gain)) |
| `onstop`                       | `cells.activeVoices` → `0`, or `voice.playing` on the returned handle                                                          |
| `load(url)` / `loaded`         | `AudioBufferCache.load(url)` then `sampler.sound = …`                                                                          |
| `new Tone.Player({ context })` | `new Sampler(ctx, { sound })` — live or `OfflineAudioContext`                                                                  |

For several pads that cut each other off (closed hat chokes open hat) and hits that a sequencer may still cancel, use `PadBank` from [`@audiorective/pads`](./pads.md#pad-bank): one `Sampler` plays one sound polyphonically; one `PadBank` plays many pads with choke groups and returns a `Voice` per trigger.

### `BufferPlayer` — the deck

**Use when** you have one in-memory source on a single playhead and you need **sample-accurate `start(t0)`** and/or a **schedulable `rate`**: beat-locked loops and stems, vinyl spin-down, tempo-matched transitions, anything that must stay phase-locked to other ctx-clocked sources.

**Avoid when** the source is long enough that decoding it all into an `AudioBuffer` is wasteful (→ `FilePlayer`), or when you want overlapping retriggers (→ `Sampler`).

Read `player.cells.isPlaying` (true from `start()` until `stop()` or the natural end) in an effect to react to the end; there is no ended event to wrap.

**Layered "instruments"** (a beat made of several stems) are **N `BufferPlayer`s** sharing one `start(t0)` and ramped together — the primitive stays one buffer; layering is composition.

### `FilePlayer` — the track

**Use when** the source is long-form and streamed: music, podcasts, backing tracks. Single playhead with `play`/`pause`/`seek`/`stop` and reactive `cells.currentTime` / `cells.duration` — built for a scrubber/progress UI.

For a plain playback bar, mount [`@audiorective/widgets/player`](./widgets.md#plain-player-controls) with `fromFilePlayer(player)`; the view borrows this player and handles unknown duration and seek dragging.

**Avoid when** you need beat-locking or sample-accurate scheduling. `FilePlayer` runs on the **media clock**, not the AudioContext sample clock, so it can't phase-lock to ctx-clocked sources and its rate/position aren't sample-accurate.

## Quick reference

|                  | `Sampler`                         | `BufferPlayer`                    | `FilePlayer`                               |
| ---------------- | --------------------------------- | --------------------------------- | ------------------------------------------ |
| Metaphor         | Drum pad                          | Deck / tape loop                  | Track                                      |
| Source           | `AudioBuffer` or sound factory    | `AudioBuffer`                     | `HTMLAudioElement` (streamed)              |
| Memory           | whole sample resident             | whole sample resident             | low — progressive                          |
| Voices           | polyphonic (overlap)              | one persistent playhead           | one playhead                               |
| Clock            | sample-accurate                   | sample-accurate                   | media clock                                |
| Schedulable rate | no (`pitch` per hit)              | **yes (`params.rate`)**           | no (immediate setter)                      |
| Transport        | none — `trigger()` / `noteOn()`   | `start`/`stop`/loop               | `play`/`pause`/`seek`/`stop`               |
| Reactive state   | `cells.activeVoices`              | `cells.isPlaying`                 | `cells.isPlaying`/`currentTime`/`duration` |
| Best for         | SFX, hits, one-shots, sample pads | beat-locked loops/stems, DJ moves | music, long-form, scrubbing                |

## Capability modules built on these

Higher-level modules reuse these primitives and import only core, so they stay standalone. `@audiorective/player`'s `WavePlayer` wraps `BufferPlayer` with a selection and offline stretch; `@audiorective/samples`'s `SampleLibrary` auditions through a `BufferPlayer` voice; `@audiorective/pads` plays pad voices with choke groups for sequencers. See [Player](./player.md), [Samples](./samples.md) and [Pads](./pads.md).

## Common mistakes

- **Using `FilePlayer` for a beat-locked loop.** It can't phase-lock (media clock) and the rate isn't schedulable — loops drift. Use `BufferPlayer`.
- **Using `Sampler` (polyphony 1) for a loop you want to pitch-ramp.** A `Voice` has no `playbackRate` AudioParam to schedule. Use `BufferPlayer`, whose `params.rate` is a `SchedulableParam`.
- **Decoding a long track into an `AudioBuffer` for `Sampler`/`BufferPlayer`.** Wasteful in memory and slow to load. Stream it with `FilePlayer`.
- **Reaching for a "track" primitive for a microphone / WebRTC stream.** That's live input, not a transport — no seek/loop/duration. Route the `MediaStreamAudioSourceNode` directly for now.

## See also

`core.md` (full API for each primitive) · `designing-audio-apps.md` (source-per-role, channel strips) · `architecture.md` (audio/UI separation).
