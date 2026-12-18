# Which app code should an agent reuse?

Use the package guide to choose the public API. Follow an app when the task also needs a specific interaction, device or saved project format. The useful unit of reference is a particular behavior inside an app.

This review covers the 22 entries in the [showroom catalog](../apps/web/src/data/apps.json) at [14364c95](https://github.com/rytho-ai/audiorective/tree/14364c950076b606b58d38ebca0dcf1245241f02). It compares source paths with public package contracts. It does not certify every runtime path or establish that reading an app caused a grading difference.

## Decisions

- **Fix guidance first.** Show the package call alongside the product-specific choice. Correct the Light Table measurement description. Avoid teaching an entire product preset format, mixer view or animation loop as the default.
- **Two small refactors are justified.** Glass Piano and Glass Trumpet repeat URL fetching and decoding already provided by core. Keep their individual tuning, fallback and gain rules.
- **Investigate two package needs.** DAW Studio estimates a value its runtime already computes. Slab Sampler and Sound Loom both retain recent audio. Neither finding warrants a new core primitive yet.

## Where a reference can mislead

### Guitar Studio has two different persistence problems

For a pedal chain, use [EffectChain](../docs/effects-mixing.md#effectchain) to serialize effects and restore them into a stable chain. Check returned issues before reporting success. For a complete rig, [PresetData](../apps/guitar-studio/src/engine/presets.ts) includes the amp, microphone, input, scenes and the shell's knob units. Its versioned storage preserves earlier sessions.

[Board](../apps/guitar-studio/src/engine/board.ts) maps shell IDs to effect instances. [orderIds](../apps/guitar-studio/src/presets-ui.ts) reads order from `chain.cells.effects` and maps instances back to IDs. The map is useful for identity. The shell also stores the desired order for presets. The app's `apply` updates the shell, removes obsolete pedals and awaits new pedal preparation. Do not promise transactional rollback from that sequence. Use [chain.restore](../packages/effects/src/EffectChain.ts) for a chain-only load that must survive failure.

### Two mixer functions share a name

The public [mountMixer](../packages/widgets/src/mixer.ts) accepts widget options. DAW Studio's [mountMixer](../apps/daw-studio/src/views/mixer/mixer.ts) takes the whole app to support its own menus, sidechains and strip layout. For ordinary mixer controls start with the widget. For the routing model follow [setTrackRouting and setTrackEffects](../apps/daw-studio/src/demo/song.ts) and the [bus guide](../docs/daw-mixing.md#mixer-buses-and-sends). A generic clip grid can start with [ClipLauncher](../docs/launcher.md) without adopting a project.

### DJ cue and level meters depend on where you tap

A [Channel send](../packages/effects/src/Channel.ts) follows gain, pan and mute. [Strip](../apps/dj-booth/src/engine/strip.ts) branches before that channel. [createDjEngine](../apps/dj-booth/src/engine/engine.ts) puts the crossfader later still. [createPhones](../apps/dj-booth/src/engine/phones.ts) uses browser APIs for device selection. A cue that must survive both faders needs the earlier branch. A post-fader send upstream of the crossfader can satisfy a crossfader-only requirement. Test those controls separately and test teardown independently of toolkit use.

Light Table has both a module probe for the glow and an analyzer per processed connection. In [patchCable and traceSignal](../apps/light-table/src/main.js), follow `mix → e.g → meter → e.to.in`. Two cables from one source can display different waveforms. A source-only probe cannot show that difference.

## Evidence for package work

### Track processing latency in @audiorective/daw

[effectsLatencySamples](../apps/daw-studio/src/views/mixer/mixer.ts) estimates five milliseconds per limiter for a strip label. [ownLatency](../packages/daw/src/mixer.ts) already totals the live effects and plug-in hosts. [Workspace](../packages/daw/src/runtime.ts) exposes the overall output latency. A master total cannot answer how many samples a specific strip adds. This affects the information shown to the user. The mixer already handles compensation.

**Probe a read-only track value** before exposing a new API. Distinguish a track's own processing from bus paths and compensation delays. Check an empty track, a limiter, a plug-in that changes latency, track removal and project replacement. Decide how to represent a track with no live runtime. Keep the current label explicitly scoped to limiters until then.

### Recent audio in @audiorective/recorder

[SkipBack](../apps/slab-sampler/src/engine/capture.ts) stores 40 seconds of stereo chunks from [AudioRecorder](../packages/recorder/src/AudioRecorder.ts) by absolute frame number. It fills gaps and rejects expired windows. [Platter](../apps/sound-loom/src/platter.js) keeps 60 seconds of mono output inside an audio worklet and copies the latest take on request.

**Probe bounded frame storage** with chronological reads across wraparound, partial fills, gaps, clear and expired ranges. Confirm the worklet can write without allocating per audio block. Leave bar snapping, pad assignment, needle effects and export in the apps. If the two environments require different ownership or timing, keep their implementations separate.

### Repetition that does not establish a missing API

- Thirteen apps have identical `openAudio` bodies and nine have identical `channel` wrappers. Compare [Glass Piano](../apps/glass-piano/src/audio.js) and [Glass Trumpet](../apps/glass-trumpet/src/audio.js). These are short page ownership decisions around existing engine and channel APIs. A global shared engine would impose a lifetime choice on library users.
- Brass Rain, Draw to Music, Glassblower, Singing Garden, Sound Clay and Sound Loom share the same [tone helper](../apps/brass-rain/src/stage.js). It builds an oscillator envelope and gives it to [playSound](../docs/core-playback.md#playsound). Their partial weights, strike rules and envelopes are musical choices. Sound Loom's [delay-line resonator](../apps/sound-loom/src/platter.js) processes a signal differently. Keep one teaching example for a struck sound. These implementations do not establish a common resonator contract.
- [Slab Sampler](../apps/slab-sampler/src/engine/performer.ts) caches reversed whole buffers. [Sonic Kaleidoscope](../apps/sonic-kaleidoscope/src/main.js) reverses selected windows. Both follow the [buffer reversal recipe](../docs/core-playback.md#recipe-reverse-a-buffer). The copying policy depends on the lifetime and size of the audio.
- The two URL loaders can call [loadAudioBuffer](../packages/core/src/loadAudioBuffer.ts) inside their existing per-sample failure handlers. [Slab Sampler](../apps/slab-sampler/src/engine/material.ts) already does this for factory material. Keep the [gallery's streamed progress and cancellation](../apps/earshot-gallery/src/engine/stems.ts) and local file decoding separate. Verify a missing sample still permits fallback before switching loaders.

## Reference map for all 22 apps

Group each app by the first decision a reference author needs to make. Each recommendation applies to the linked behavior only.

### Recommended examples for a specific interaction

| App                                                  | Follow this path                                                                                                                         | Reuse boundary                                                                                                                                                                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DJ Booth](../apps/dj-booth/README.md)               | [Jog control](../apps/dj-booth/src/features/arc/controller.ts) and [chunked recording](../apps/dj-booth/src/features/record/recorder.ts) | Use [LivePlayer](../docs/player.md#scratch) for scratching. Keep device selection and splitter fallback in the app.                                                                                             |
| [Singing Garden](../apps/singing-garden/README.md)   | [schedule, sing and spatial](../apps/singing-garden/src/main.js)                                                                         | Reuse stable gain and pan nodes during a drag. For camera-relative 3D attenuation use [Spatial](../docs/core-processors.md#spatial).                                                                            |
| [Draw Synth](../apps/draw-synth/README.md)           | [toTable](../apps/draw-synth/src/engine/wave.ts) and [DrawnVco](../apps/draw-synth/src/engine/voice.ts)                                  | Reuse custom table updates for drawn waves. Start conventional oscillators with the [synth modules](../docs/synth.md).                                                                                          |
| [Auto Pitch](../apps/auto-pitch/README.md)           | [Detector graph](../apps/auto-pitch/src/engine/audio.ts) and [reading history](../apps/auto-pitch/src/engine/app.ts)                     | Plot `reading.time` and preserve unvoiced gaps. [ShiftGlide](../apps/auto-pitch/src/engine/corrector.ts) is a correction policy. A pitch display only needs [LivePitch](../docs/analysis-signal.md#live-pitch). |
| [Rhythm Game](../apps/rhythm-game/README.md)         | [Event conversion](../apps/rhythm-game/src/engine/engine.ts) and [tap calibration](../apps/rhythm-game/src/engine/calibration.ts)        | Reuse heard-time conversion and robust offsets. Leave scoring thresholds in the game.                                                                                                                           |
| [Earshot Gallery](../apps/earshot-gallery/README.md) | [Persistent engine](../apps/earshot-gallery/src/engine/engine.ts) and [scene binding](../apps/earshot-gallery/src/engine/scene.ts)       | Reuse listener and source attachment across scene remounts. The pool and exhibit acoustics belong to this environment.                                                                                          |
| [Light Table](../apps/light-table/README.md)         | [patchCable, traceSignal and releaseWire](../apps/light-table/src/main.js)                                                               | Reuse per-cable metering and cancellation of cable settings. Endpoint replacement and Escape rollback need separate handling.                                                                                   |
| [Glassblower](../apps/glassblower/README.md)         | [strikeCup and ring](../apps/glassblower/src/main.js)                                                                                    | Reuse the separation of tuning and overtone generation. The fill-to-pitch relationship is an instrument design choice.                                                                                          |

### Product-specific choices to explain before reuse

| App                                                        | Follow this path                                                                                                                        | Reuse boundary                                                                                                                                                                                                                                    |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Music Pinball](../apps/music-pinball/README.md)           | [physics, capture and roll](../apps/music-pinball/src/main.js)                                                                          | Reuse the speed cap and bounded physics step together. Replay checks audio time inside the drawing loop and skips late hits. For reliable independent playback use [scheduled windows](../docs/clock.md#offline-rendering-and-custom-scheduling). |
| [Guitar Studio](../apps/guitar-studio/README.md)           | [String pitch messages](../apps/guitar-studio/src/studio/audio-strings.ts) and [StudioAudio](../apps/guitar-studio/src/studio/audio.ts) | Reuse bends on a ringing string. Keep Classic Rig scenes and microphone settings out of generic chain serialization.                                                                                                                              |
| [Skiff Rack](../apps/skiff-rack/README.md)                 | [computeVoices](../apps/skiff-rack/src/engine/voices.ts) and [rack engine](../apps/skiff-rack/src/engine/rack-engine.ts)                | Voice propagation follows this rack's jack metadata and MIDI settings. Start generic patch wiring with [createRack](../docs/rack.md#createrack).                                                                                                  |
| [Draw to Music](../apps/draw-to-music/README.md)           | [rub, paint and draw](../apps/draw-to-music/src/main.js)                                                                                | Reuse stroke splitting to keep erased intervals silent. The playhead advances by frame delta. Choose audio-clock scheduling for a sequencer.                                                                                                      |
| [Sound Clay](../apps/sound-clay/README.md)                 | [measure, tap and playSlot](../apps/sound-clay/src/main.js)                                                                             | Reuse the saved sound profile independently of geometry. Keep the material-to-partial mapping local.                                                                                                                                              |
| [Brass Rain](../apps/brass-rain/README.md)                 | [strike, couple and playback](../apps/brass-rain/src/main.js)                                                                           | Reuse separate voices for colliding bodies. The gesture loop replays a moving magnet, so it cannot guarantee a repeated note sequence.                                                                                                            |
| [No-Input Mixer](../apps/no-input-mixer/README.md)         | [Worklet setup](../apps/no-input-mixer/src/main.js) and [Returns](../apps/no-input-mixer/src/feedback.js)                               | Read delayed samples before writing feedback. The internal delay lines, drive and cut behavior define this instrument.                                                                                                                            |
| [Tape Decay](../apps/tape-decay/README.md)                 | [startLoop](../apps/tape-decay/src/audio.js) and [advanceTape, snapshot and filterPeaks](../apps/tape-decay/src/main.js)                | Reuse one loop with independently saved wear settings. The filtered trace estimates the changing signal. Use [PCM peaks](../packages/core/src/peaks.ts) for a conventional overview.                                                              |
| [Sonic Kaleidoscope](../apps/sonic-kaleidoscope/README.md) | [Fragment collection and grains](../apps/sonic-kaleidoscope/src/main.js)                                                                | Reuse ahead-of-time grain scheduling and forward/reverse selection. Bound memory when retaining a pair of buffers per fragment.                                                                                                                   |

### Use an existing helper for the sample loader

| App                                              | Follow this path                                                           | Reuse boundary                                                                                                                                                |
| ------------------------------------------------ | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Glass Piano](../apps/glass-piano/README.md)     | [sampleKey, strike, release and setPedal](../apps/glass-piano/src/main.js) | Reuse voice ownership. Refactor URL loading. The three-semitone grid assumes regularly spaced samples. An arbitrary bank needs a search over available roots. |
| [Glass Trumpet](../apps/glass-trumpet/README.md) | [changeBreath, sync and sound](../apps/glass-trumpet/src/main.js)          | Reuse pitch expression on an existing voice. Refactor URL loading while preserving per-sample normalization, valve logic and the oscillator fallback.         |

### Probe a package capability

| App                                            | Follow this path                                                                                                               | Reuse boundary                                                                                                                                                             |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [DAW Studio](../apps/daw-studio/README.md)     | [captureScenes](../apps/daw-studio/src/views/session/capture.ts) and [warp preview](../apps/daw-studio/src/views/wave/warp.ts) | Reuse a single undoable commit after temporary edits. Probe track latency. For remote recordings use the [package example](../docs/daw.md#play-while-recordings-download). |
| [Slab Sampler](../apps/slab-sampler/README.md) | [SkipBack](../apps/slab-sampler/src/engine/capture.ts) and [detectOnsets](../apps/slab-sampler/src/engine/chop.ts)             | Probe recent audio retention. The local onset detector uses short energy windows to avoid downloading a model. Keep that tradeoff explicit.                                |
| [Sound Loom](../apps/sound-loom/README.md)     | [loomScore](../apps/sound-loom/src/main.js) and [Platter](../apps/sound-loom/src/platter.js)                                   | Keep frame-based acceleration, needle processing and stitch history together. Use ordinary player scrubbing for a plain deck. Probe recent audio retention.                |

## Verification

The review traced source and public exports. Seven targeted Vitest files covered buffer loading, effect chains, DAW mixer edits and latency, Guitar Studio rig rendering and recorder capture. A separate Chromium offline check ran the app's `patchCable` twice from the same oscillator at 48 kHz. Half a second after muting one cable, the two analyzer buffers had root mean square levels of 0.492 and 0. The check exercised the audio path only. No full interactive walkthrough of all 22 apps was performed.
