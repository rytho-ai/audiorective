---
title: Choosing Playback
---

`@audiorective/core` has three ways to play audio: **`Sampler`**, **`BufferPlayer`** and **`FilePlayer`**. The wrong choice causes loops that drift, a rate you cannot automate, or a long file decoded into memory. This page picks the right one.

All three are output-only `AudioProcessor`s with `output` and `params.volume`. Connect EQ, `Spatial` and routing downstream. The full API is in [`core.md`](./core.md).

## The two axes

Two questions decide the choice:

1. **Source**: an in-memory `AudioBuffer` that you decoded up front, or a streamed file that an `HTMLAudioElement` loads progressively?
2. **Voice model**: **many overlapping** copies (polyphonic), or **one moving playhead** (single)?

There is no polyphonic primitive over a streamed source.

|                     | In-memory `AudioBuffer` | Streamed file (`HTMLAudioElement`) |
| ------------------- | ----------------------- | ---------------------------------- |
| **Polyphonic**      | `Sampler`               | —                                  |
| **Single playhead** | `BufferPlayer`          | `FilePlayer`                       |

> Live input (microphone, WebRTC, a remote `MediaStream`) is not covered. Route a `MediaStreamAudioSourceNode` into your graph by hand.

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

1. A long file you would rather stream than decode (music, podcast): **`FilePlayer`**.
2. Overlapping or retriggered hits (a hi-hat while the last one rings, layered one-shots): **`Sampler`**.
3. One in-memory source you `start`, `stop` or loop, especially beat-locked or with pitch or tempo automation: **`BufferPlayer`**.

## Per-primitive

### `Sampler` — the drum pad

**Use when** a sound may overlap: SFX, percussion, one-shots, stingers, a keyboard of one sample or one synth voice. The sound is a note name, a decoded `AudioBuffer` (`offset` and `duration` play a region) or a `SoundFactory`. `trigger()` and `noteOn()` each spawn a `Voice`. `polyphony` (default 32) and `steal` cap the overlap.

**Avoid when** you need a stable transport to schedule against. A `Voice` has `stop` and nothing else: no seek, loop region or playback-rate param. Use `BufferPlayer` for a schedulable rate.

**Single-voice pad (last trigger wins):** set `polyphony: 1`, `steal: "oldest"` and a short `release`. This replaces `Tone.Player` for sample pads, metronome clicks and clip players:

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

For several pads that cut each other off (a closed hat chokes an open hat), or hits a sequencer may cancel, use `PadBank` from [`@audiorective/pads`](./pads.md#pad-bank). It plays many pads with choke groups and returns a `Voice` per trigger.

### `BufferPlayer` — the deck

**Use when** one in-memory source on a single playhead needs a **sample-accurate `start(t0)`** or a **schedulable `rate`**: beat-locked loops and stems, vinyl spin-down, tempo-matched transitions, or anything phase-locked to other context-clocked sources.

**Avoid when** the source is long enough that decoding it is wasteful (use `FilePlayer`), or you want overlapping retriggers (use `Sampler`).

Read `player.cells.isPlaying` in an effect to react to the end. There is no ended event.

For a beat made of several stems, use one `BufferPlayer` per stem with a shared `start(t0)`, and ramp them together.

### `FilePlayer` — the track

**Use when** the source is long and streamed: music, podcasts, backing tracks. It has one playhead with `play`, `pause`, `seek` and `stop`, and reactive `cells.currentTime` and `cells.duration` for a scrubber.

For a plain playback bar, mount [`@audiorective/widgets/player`](./widgets.md#plain-player-controls) with `fromFilePlayer(player)`.

**Avoid when** you need beat-locking or sample-accurate scheduling. `FilePlayer` runs on the **media clock**, not the `AudioContext` sample clock, so it cannot phase-lock to context-clocked sources.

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

Higher-level modules reuse these primitives. `@audiorective/player`'s `WavePlayer` wraps `BufferPlayer` with a selection and offline stretch; `@audiorective/samples`'s `SampleLibrary` auditions through a `BufferPlayer` voice; `@audiorective/pads` plays pad voices with choke groups for sequencers. See [Player](./player.md), [Samples](./samples.md) and [Pads](./pads.md).

## Common mistakes

- **`FilePlayer` for a beat-locked loop.** It cannot phase-lock and its rate is not schedulable, so the loop drifts. Use `BufferPlayer`.
- **`Sampler` for a loop you want to pitch-ramp.** A `Voice` has no `playbackRate` to schedule. Use `BufferPlayer`, whose `params.rate` is a `SchedulableParam`.
- **A long track decoded into an `AudioBuffer`.** It wastes memory and loads slowly. Stream it with `FilePlayer`.
- **A "track" primitive for a microphone or WebRTC stream.** That is live input with no seek, loop or duration. Route the `MediaStreamAudioSourceNode` directly.

## See also

`core.md` (full API for each primitive) · `designing-audio-apps.md` (source-per-role, channel strips) · `architecture.md` (audio/UI separation).
