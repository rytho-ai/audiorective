---
title: Core
---

`@audiorective/core` is the base that almost every other package builds on. It holds the audio engine, the processors that own Web Audio nodes, and the reactive state your UI reads.

Audio state has one owner: the processor. UI frameworks read and change it directly, so there is no second copy to keep in sync. The state is built on `alien-signals` 3.

## Quick start

A processor declares its params in a callback passed to `super()`. Here, `volume` is bound to a `GainNode`, so it can be scheduled like a native `AudioParam`. `bpm` is a plain value for the UI.

```typescript
import { AudioProcessor, Param, SchedulableParam } from "@audiorective/core";

class Synth extends AudioProcessor<{
  volume: SchedulableParam;
  bpm: Param<number>;
}> {
  private readonly _gain: GainNode;

  constructor(ctx: AudioContext) {
    const osc = new OscillatorNode(ctx, { frequency: 220 });
    const gain = new GainNode(ctx);
    osc.connect(gain);
    osc.start();
    super(ctx, ({ param }) => ({
      params: {
        volume: param({ default: 0.5, bind: gain.gain }),
        bpm: param({ default: 120 }),
      },
    }));
    this._gain = gain;
  }

  get output() {
    return this._gain;
  }
}

const ctx = new AudioContext();
const synth = new Synth(ctx);
synth.output.connect(ctx.destination);

synth.params.volume.value = 0.8;
synth.params.volume.linearRampToValueAtTime(0, ctx.currentTime + 2);
```

The `params` field is frozen and fully typed: `synth.params.volume` is a `SchedulableParam`, and `synth.params.bpm` is a `Param<number>`.

[Authoring Processors](./authoring-processors.md) walks through writing a processor step by step.

## Find your way

| Page                                          | What it covers                                                                                |
| --------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [Params and State](./core-params.md)          | `Param`, `SchedulableParam`, `Cell`, `effect` and `computed`; when a param can be scheduled   |
| [Processors and Graphs](./core-processors.md) | `AudioProcessor`, `defineGraph`, latency compensation (PDC), `Spatial`, meters                |
| [Time](./core-time.md)                        | Which clock to use for a position; page time and audio time with `engine.time`                |
| [Sound Playback](./core-playback.md)          | `loadAudioBuffer`, `Sampler`, `Sound`, `Voice`, `BufferPlayer`, `FilePlayer`                  |
| [Rendering, PCM and WAV](./core-pcm.md)       | `renderOffline`, peak summaries, `encodeWav`, `resamplePCM`                                   |
| [The Engine](./core-engine.md)                | `createEngine`, lifecycle, `autoStart`, run-time changes, shared contracts, `registerWorklet` |

## Other entries

- [`@audiorective/core/peaks`](./core-pcm.md#pcm-peak-summaries) summarizes PCM for waveform drawing (`summarizePeaks`, `peakFrameRange`, `PeakSummary`). It needs no Web Audio or DOM.
- WAV and PCM helpers come from the root: `encodeWav`, `encodeWavBytes`, `encodeWavHeader`, `encodeWavData`, `resamplePCM`, the `PCMData` type, and `pcmFromAudioBuffer(buffer, { copy? })`. They also need no Web Audio, and the root loads in plain Node.js.
- [`@audiorective/core/automation`](./automation.md) adds reactive curves, transport beat loops and native parameter scheduling.
- [`defineModule`](./modules.md) declares a processor as data: its params, named input and output jacks, and the paths between them.
- `@audiorective/core/internal` is for the toolkit's own packages. Apps do not import it, and it may change without notice.

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/core`

```text
values: AudioBufferCache, AudioEngine, AudioProcessor, BufferPlayer, Cell, DEFAULT_SYNC_INTERVAL_MS,
  EngineEnvironmentError, FilePlayer, Jack, LatencyUnknownError, MAX_VOICES, Meter, Module, Param, ParamSync,
  ReadonlyCell, Sampler, SchedulableParam, Spatial, TimeMap, VoiceMix, WorkletUnavailableError, applyEventTransforms,
  assertSound, batch, catalogEntry, cell, computed, createCatalog, createEngine, createMeter, defineGraph, defineModule,
  dsp, effect, encodeWav, encodeWavBytes, encodeWavData, encodeWavHeader, formatParamValue, fromNormalized, hash01,
  jack, loadAudioBuffer, loadMeters, noteNumber, param, pcmFromAudioBuffer, playSound, readonlyCell, registerWorklet,
  renderOffline, resamplePCM, resolveHitEdit, timeMapOf, toNormalized, untracked, withCancel
types: AudioEngineOptions, BeatEvent, BeatTiming, BufferPlayerOptions, BuildHelpers, BuildResult, CancellableEvent,
  Catalog, CatalogEntry, CellOptions, ChannelLevel, ChoiceParamSpec, ComputedAccessor, ConstructionOptions,
  ControlInOptions, DspIo, DspKernel, DspTable, DspTableSpec, EdgeList, EdgeOptions, EdgeVerdict, EncodeWavOptions,
  EngineResources, EventTransform, EventTransformContext, EventTransformInput, EventTransformUnit, FilePlayerOptions,
  GraphEdge, GraphHandle, GraphOptions, GraphSink, GraphSnapshot, GraphSource, HitExpression, HitPoint, HitTiming,
  JackDescription, JackDirection, JackOptions, JackSignal, JackSpec, Keyed, MappedAudioParam, MeterOptions, MeterTarget,
  ModDepth, ModuleBuildEnv, ModuleBuilt, ModuleDefinition, ModuleDescription, ModuleInstanceDescription, ModuleOf,
  ModuleOptions, ModuleParamSpec, ModulePath, ModulePathSpec, ModuleTable, ModuleType, ModuleWorklet, NormalizedSpec,
  NoteName, NumberParamSpec, OctaveDepth, PCMData, ParamBind, ParamCheck, ParamDescription, ParamKind, ParamOptions,
  ParamRange, ParamScale, ParamSpec, ParamValueDescription, ParamsOf, PcmFromAudioBufferOptions, PlayOptions,
  PlaySoundOptions, Random, Readable, RefusedEdge, RenderOfflineOptions, ReportValue, ResamplePCMOptions,
  ResampleQuality, SamplerOptions, SchedulableParamOptions, ScheduledEvent, SecondsOf, SignalAccessor, Sound,
  SoundFactory, SoundHit, SoundVoice, SpatialOptions, TableSetOptions, TableSetResult, TimeMapOptions, TimeWatch,
  TimeWatchOptions, TimeWatchStats, TimedBeatEvent, TimedEvent, ToggleParamSpec, ValueRange, ValuesOf, Voice, WavFormat,
  WorkletWatch
```

### `@audiorective/core/peaks`

```text
values: peakFrameRange, summarizePeaks
types: PeakSummary
```

### `@audiorective/core/automation`

```text
values: AutomationBinding, AutomationClip, AutomationCurve, audioParamTarget, curveProgress, curveThrough, expandCurves
types: AutomationClipOptions, AutomationClipTransport, AutomationClipWindow, AutomationPoint, AutomationStartOptions,
  AutomationTarget
```

### `@audiorective/core/internal`

For the toolkit's own packages only; apps do not import it. It may change without notice.

```text
values: curveKnots, dspSpecOf, leadPoints, normalizeAutomationPoint, windowPoints
types: DspMod, DspParam, DspPort, DspSpec
```

## Common errors

| Message                                                                                                      | Cause                                                                                                                                               | Fix                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `"<value>" is not one of the choices: <list>.`                                                               | A write to a param built with `choices` used a value outside the list.                                                                              | Write one of the listed values; read `param.choices`.                                                                      |
| `Param scale "log" needs a positive min; got <min>.`                                                         | `scale: "log"` on a `Param` or a `toNormalized` / `fromNormalized` spec whose `min` is missing, 0 or negative.                                      | Give `min` above 0 (such as 20 Hz), or use `scale: "linear"`.                                                              |
| `Normalized position needs a finite min below max; got <min> to <max>.`                                      | `toNormalized` or `fromNormalized` got a spec whose range is not finite and increasing.                                                             | Pass finite `min` and `max` with `min < max`.                                                                              |
| `Param position needs a numeric param with a finite min below max; this one has min <min>, max <max>.`       | `param.position = t` on a choice, a toggle or a number without a finite range.                                                                      | Give `min` and `max`, or write `.value`. Reading `position` gives `NaN` there.                                             |
| `Param position must be a finite number between 0 and 1; got <t>.`                                           | `param.position = t` with `NaN`, infinity or a non-number.                                                                                          | Pass a number; values outside 0..1 are clamped.                                                                            |
| `Param choices must not be empty.`                                                                           | `ParamOptions.choices` is `[]`.                                                                                                                     | List at least one value, or omit `choices`.                                                                                |
| `Param default <value> is not one of its choices: <list>.`                                                   | `default` is not in `choices`.                                                                                                                      | Make `default` one of the choices.                                                                                         |
| `Sound needs a note name like "C4", an AudioBuffer or a sound factory function.`                             | A `sound` (Sampler, pad, lane, clip) is not a note name, an `AudioBuffer` or a function.                                                            | Pass `"C4"`, a decoded `AudioBuffer` or a `SoundFactory`.                                                                  |
| `Sound hit needs finite seconds from 0 for loopStart and loopEnd.`                                           | A hit's or pad's `loopStart` or `loopEnd` is negative or not finite.                                                                                | Pass seconds into the buffer from 0, or omit them.                                                                         |
| `Sound hit needs finite seconds from 0 for offset and duration.`                                             | A hit's `offset` or `duration` is negative or not finite.                                                                                           | Pass seconds from 0, or omit them.                                                                                         |
| `Note needs a MIDI number from 0 to 127 or a note name like "C4".`                                           | `noteOn`, `noteOff` or `rootNote` got a value that is not a note.                                                                                   | Pass a MIDI number from 0 to 127 or a name like `"C4"`, `"F#3"`.                                                           |
| `Sound factory needs to return an AudioScheduledSourceNode or { output, sources } with at least one source.` | A sound factory returned something else, or a chain without sources.                                                                                | Return one source node, or `{ output, sources: [...] }` with the nodes unconnected and unstarted.                          |
| `Sound factory duration needs finite seconds from 0.`                                                        | A `SoundVoice.duration` is negative or not finite.                                                                                                  | Return finite seconds from 0, or omit it to hold for `hit.duration`.                                                       |
| `Sound hit needs a finite time in seconds.`                                                                  | `when` is NaN or infinite.                                                                                                                          | Pass finite audio-context seconds, or omit it for now.                                                                     |
| `Sound hit needs a velocity from 0 to 1.`                                                                    | `velocity` is NaN or infinite.                                                                                                                      | Pass a number from 0 to 1.                                                                                                 |
| `Supply either gain or gainFactor.`                                                                          | Two gain targets compete for the same voice.                                                                                                        | Set the score multiplier with gain or multiply the current gesture with gainFactor.                                        |
| `Supply a finite pitchCents or nonnegative gain or gainFactor, finite when and nonnegative ramp seconds.`    | Missing gesture or invalid numeric value.                                                                                                           | Supply a finite pitch or nonnegative gain and check the time and ramp.                                                     |
| `Sound hit needs finite cents for detune.`                                                                   | `detune` is NaN or infinite.                                                                                                                        | Pass finite cents, or omit it.                                                                                             |
| `Sound hit needs expression curves of finite points with times from 0.`                                      | An `expression.pitch`, `expression.gain` or `expression.timbre` is not a list of `{ time, value }` points with finite numbers and `time` 0 or more. | Pass points with finite values and seconds from 0, or omit the curve.                                                      |
| `Sound hit needs finite semitones for pitch.`                                                                | `pitch` is NaN or infinite.                                                                                                                         | Pass finite semitones.                                                                                                     |
| `Sampler is disposed.`                                                                                       | `trigger` or `noteOn` after `dispose()` or an aborted `signal`.                                                                                     | Create a new `Sampler`.                                                                                                    |
| `AudioEngine disposed before it became ready`                                                                | `untilReady()` was called on, or was pending when, a disposed engine.                                                                               | Create a new engine; `dispose()` is final. Do not await readiness across a teardown.                                       |
| `An immer producer returned a new value *and* modified its draft. …`                                         | Immer's message, thrown from `Cell.update` when an expression-bodied recipe such as `p => Object.assign(p, x)` mutates the draft and returns it.    | Use a block body, `p => { Object.assign(p, x); }`, or assign `cell.value = next` to replace the value.                     |
| `createEngine: setup returned reserved key "core"`                                                           | The object returned by `setup` has a `core` property, which the engine reserves for itself.                                                         | Rename that property; read the engine core as `engine.core`.                                                               |
| `Event transform "<id>" returned an event without a finite "beat".`                                          | A beat transform (the default unit) returned an event whose `beat` is missing or not finite.                                                        | Fix that transform; return finite beats, or set `unit: "second"` to work with `when`.                                      |
| `Event transform "<id>" returned an event without a finite "when".`                                          | A seconds transform (`unit: "second"`) returned an event whose `when` is missing or not finite.                                                     | Fix that transform; return finite seconds.                                                                                 |
| `Event transform "<id>" returned an event whose "durationBeats" is not a finite number above 0.`             | A beat transform returned an event with a `durationBeats` that is zero, negative or not finite.                                                     | Fix that transform; omit `durationBeats` or return a finite number above 0.                                                |
| `Event transform "<id>" has a unit other than "beat" or "second".`                                           | A transform's `unit` is something else, such as `"ms"`.                                                                                             | Use `"beat"` (or omit `unit`) or `"second"`.                                                                               |
| `Event transform "<id>" returned an event whose "duration" is not a finite number above 0.`                  | A seconds transform returned an event with a `duration` that is zero, negative or not finite.                                                       | Fix that transform; omit `duration` or return a finite number above 0.                                                     |
| `Event transform "<id>" returned an event whose "velocity" is not a finite number from 0 to 1.`              | A transform returned a hit with a `velocity` outside 0..1 or not finite.                                                                            | Fix that transform; clamp velocity to 0..1.                                                                                |
| `Event transform "<id>" must return an array of events.`                                                     | A transform returned something other than an array.                                                                                                 | Return an array (possibly empty) from `apply`.                                                                             |
| `<name>'s path latency is unknown: …`                                                                        | A latency query on a processor that appears in no `defineGraph` and has no `connect` edge (`LatencyUnknownError`).                                  | Wire it with `defineGraph`, its own or the engine's, or with `processor.connect(...)`, not a raw node `.connect()`.        |
| `meter: rate must be from 1 to 120 per second; got <n>`                                                      | `engine.meter` or `createMeter` got a `rate` outside 1..120.                                                                                        | Pass a rate from 1 to 120, or omit it for 30.                                                                              |
| `meter: decay must be a positive number of seconds; got <n>`                                                 | `decay` is zero, negative or not finite.                                                                                                            | Pass the seconds a decaying peak takes to fall by 20 dB, or omit it.                                                       |
| `meter: voices must be a whole number from 1 to 16; got <n>`                                                 | `voices` is not a whole number in range.                                                                                                            | Pass how many voices to report, or omit it to follow the module's `activeVoices`.                                          |
| `meter: <name> has no output to listen to`                                                                   | The target is a processor whose `output` is undefined.                                                                                              | Meter a jack, a node or a processor that has an output.                                                                    |
| `AudioEngine is disposed.`                                                                                   | `resume()` or `suspend()` was called after `dispose()` (rejects with a `DOMException` named `InvalidStateError`).                                   | Create a new engine; `dispose()` is final. Stop callers (gesture handlers, `autoStart`) before disposing.                  |
| `AudioProcessor.connect: <name> has no output`                                                               | `connect()` was called on a processor whose `output` getter returns `undefined`.                                                                    | Give the processor an `output`, or connect a node that has one.                                                            |
| `AudioProcessor.connect: <name> has no input`                                                                | `connect()` was given a processor destination whose `input` getter returns `undefined` (an instrument or output-only processor).                    | Connect to a processor that declares `input`, or to a node or param.                                                       |
| `<name> is disposed.`                                                                                        | `connect()` was called on a processor after `dispose()`.                                                                                            | Create a new processor; `dispose()` is final.                                                                              |
| `defineGraph: <name> is a bare AudioWorkletNode …`                                                           | A worklet node was used directly as an edge endpoint, so its latency is unknowable.                                                                 | Wrap it in an `AudioProcessor` that declares `latency`; as an `Effect` wet arm's `input` or `output` it is accepted as is. |
| `defineGraph: <name> used as source has no output` / `defineGraph: <name> has no output`                     | A processor with no `output` (an input-only sink) was used as an edge source or endpoint.                                                           | Check the edge direction; give the processor an `output` or route from a node that has one.                                |
| `defineGraph: <name> used as sink has no input`                                                              | A processor with no `input` was used as an edge sink.                                                                                               | Check the edge direction; give the processor an `input` or route to a node that has one.                                   |
| `loadAudioBuffer: failed to fetch <url> (<status>)`                                                          | The URL answered with a non-2xx HTTP status.                                                                                                        | Check the URL and server response; decode errors surface from `decodeAudioData` instead.                                   |
| `registerWorklet: this AudioContext has no audioWorklet, so "<name>" cannot be loaded. …`                    | The context has no `audioWorklet` (old browser, some test contexts); this is `WorkletUnavailableError`.                                             | Run in a browser with AudioWorklet support, or choose an engine that needs no worklet.                                     |
