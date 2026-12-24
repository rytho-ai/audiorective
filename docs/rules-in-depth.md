---
title: Rules in depth
---

This page holds the detail behind the always-on rules and routing tables of the `audiorective` skill. `SKILL.md` keeps one or two lines per rule and points here.

## Audio and UI separation

**Audio graphs and playback live as methods on audio-layer objects** (`AudioProcessor` subclasses and headless capability classes). UI components call those methods and read state. They never orchestrate audio logic.

- **Audio layer owns:** graph construction, envelope shaping, parameter automation, transport logic, and anything touching `AudioContext.currentTime`.
- **UI layer:** reads state (`useValue(processor.params.foo)`, `useValue(player.cells.isPlaying)`), sets params (`processor.params.foo.value = x`), and calls audio methods (`synth.filterSweep()`).
- **Read-only cells change through methods.** State an owner must validate is a read-only entry in `owner.cells`. Read it there and change it with the owner's method (`player.setSelection(range)`), never by assignment.
- **Views borrow.** Disposing a widget leaves a caller-supplied player or model alive and playing. The caller disposes what it created.

Keep UI callbacks thin, such as `() => synth.filterSweep()`. See [Architecture](./architecture.md).

## Client-only runtime

Pure entries (`core/peaks`, `core/automation` curves, `@audiorective/midi`, `effects/equalizer-bands`, `daw/project`, `daw/dawproject`) import no audio runtime and work in Node. Everything that touches an `AudioContext` is client-only.

`createEngine` builds a real `AudioContext`, and a server has none. There is no SSR mode. In Next.js, Remix or Astro, mount the audio subtree behind a client-only boundary (`next/dynamic(..., { ssr: false })` or `client:only`), and keep `createEngine` at module scope inside that subtree. `'use client'` is not a boundary, because the server still evaluates the module.

`EngineEnvironmentError` means an audio module leaked across the boundary. Do not patch it with a lazy accessor, a nullable engine or a `typeof window` guard. Find the import path that reaches the engine module and move it inside the client-only subtree. See [Server-rendered frameworks](./client-boundary.md).

## Autoplay

The `AudioContext` starts suspended by browser autoplay policy. Resume it from a user gesture: `engine.core.resume()` in a click handler, or `engine.core.autoStart(document)` to resume on the first click, key or touch.

## React quick start

The provider starts the engine on the first gesture. `useValue` subscribes a component to a param, and the component writes back directly:

```tsx fragment: requires application-local modules
import { createEngineContext, useValue } from "@audiorective/react";
import { engine } from "./audio/engine";

export const { EngineProvider, useEngine } = createEngineContext(engine);

function VolumeSlider() {
  const { synth } = useEngine();
  const volume = useValue(synth.params.volume);
  const setVolume = (e: React.ChangeEvent<HTMLInputElement>) => {
    synth.params.volume.value = +e.target.value; // write straight to the processor
  };
  return <input type="range" min={0} max={1} step={0.01} value={volume} onChange={setVolume} />;
}

export function App() {
  return (
    <EngineProvider>
      <VolumeSlider />
      <button onClick={() => engine.synth.fadeOut()}>Fade</button>
    </EngineProvider>
  );
}
```

Install: `npm install @audiorective/core@next @audiorective/react@next`. A processor owns nodes, exposes them as params, and puts audio behavior in methods. Build nodes as locals before `super()`.

## Version mismatches

The skill and the npm packages install separately, so a project may have an older package than these docs. When a documented API fails (`X is not a function`, an `undefined` import, a missing export or a type error):

1. Read `references/changelog.md` (the changelog) to find the version that introduced or changed the API.
2. Check the installed version: `node -p "require('@audiorective/core/package.json').version"`.
3. If the API postdates the installed version, tell the user to upgrade (`npm i @audiorective/core@next`, all `@audiorective/*` together; `next` while 3.0 is a prerelease) rather than hand-rolling the missing API. APIs under **Unreleased** need a repository build or packed artifact.

## Choosing a capability: full notes

When a request matches no capability package or widget, build on core with your own `AudioProcessor`. Import the narrowest subpath. Capability modules import only core, `sequencer` and `launcher` borrow a transport you supply, and `widgets` and `daw` never import each other (the app wires them).

These examples expand on the [capability guide](./capabilities.md).

- **Editable sequenced hits with future choke groups:** `pads` `PadBank` + clock window `own(hit, when)`; `routePad(id, node)` gives a pad its own effect. Not an irreversible future `voice.stop(when)` on a `Sampler` voice.
- **Audition an audio clip or shared range already placed in a Project:** `workspace.auditionAudioClip(clipId)` or `workspace.auditionRange(range, { trackIds })`; see [DAW](./daw.md). Not seeking and starting the arrangement.
- **Automate a non-looping waveform selection in source seconds:** `WavePlayer.attachSourceAutomation(binding)` with core automation. Not an app-owned play token and duplicated time mapping.
- **Play, edit and save a DAWproject with WebCLAP devices:** `@audiorective/daw` + `@audiorective/host/webclap`; pass `workspace.player` to `mountPlayer`. Not separate project or player state.
- **Read, edit or write `.dawproject` files in Node (no audio):** `@audiorective/daw/project` + `@audiorective/daw/dawproject` only (`portabilityReport(project)` lives there). Not the `@audiorective/daw` root or `daw/runtime`.
- **Step patterns, a drum machine, humanize, ratchets, per-step values:** `clock` + `sequencer` (+ `pads` for choke groups); `new StepSequencer({ kick: "X...", hat: { pattern, rate, swing, sound } }, { context, onHit, transform })` then `clock.attach(seq)` (or `workspace.transport.attach(seq)`), add `widgets` `mountStepGrid`; [Sequencer](./sequencer.md) (includes the runnable drum machine), and [Sequencer advanced](./sequencer-advanced.md) only for a custom `transform`, per-step field semantics or shared transports. No `daw`. If the pattern is not a lane/step grid, skip `StepSequencer`: schedule `window.rulers.<r>.grid(n)` points in `onTick` with `window.own`, [Clock](./clock-advanced.md#typing-the-window). Not a private scheduling loop, forking the sequencer, or pulling in a Project.
- **Session view, clip launcher, scene launching:** standalone `launcher` `ClipLauncher` (buffers, source factories or step-sequencer pattern clips on a clock): [Launcher](./launcher.md). The DAW Session (`workspace.cells.session`) is the same launcher over the song's scenes and slot clips (`sessionFor(project)`), audio in memory and MIDI through a device or instrument; pattern clips go standalone.
- **An editable curve driving a parameter, effect macro, or clip gain:** `core/automation` for parameters or `workspace.trackMacroAutomation(trackId, macroId)`. For clips use `Project.setAudioClipGainAutomation` and `createAutomationOverlay`. Not hand-scheduled ramps.

For a short audio take, open the microphone from the Record click with `await MicrophoneInput.open(context)` (it rejects with `getUserMedia`'s own `DOMException`, so branch on `error.name`), `mic.connect(recorder)`, and `await recorder.record()`; `mic.dispose()` releases the device. To start on a bar line for N bars, `clock.attach(recorder)` and `record({ quantize: "1m", length: "4m" })`; the take carries `startBeat` for placing it. Copy the take into an `AudioBuffer` with the [recipe](./recorder.md#recipe-a-take-as-an-audiobuffer). The clip owner keeps the PCM. See [Recorder](./recorder.md).

For MIDI, notes are beats with velocity 0..1 and play into an instrument (a `Sampler`, a `WebClapHost` or a two-method `{ noteOn, noteOff }` adapter). `new MidiClip(notes, { instrument })` is the note model and the clock scheduler: `clock.attach(clip)` plays it and `clip.edit(draft => ...)` changes it. For a take, the app obtains the `MIDIInput` and resumes its AudioContext, then `const take = await new MidiRecorder(context, input).record({ quantize: "1m", length: "4m" })` from `@audiorective/midi/web` (after `clock.attach(recorder)`) resolves `take.notes` for `new MidiClip(take.notes)`. A live keyboard is `await MidiKeyboard.open(context, { instrument })`, opened from a click. See [MIDI](./midi.md).

## Which core section to read

[Core](./core.md) splits the API reference across six pages. Read only the page and section you need:

| Task                                                            | Page and section                                                                              |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Param vs SchedulableParam vs Cell, `bind` rules, `.value` / `$` | [Params and State](./core-params.md): Plain or schedulable; Cell or Param?; Reference         |
| Automation ramps that don't behave                              | [Params and State](./core-params.md): Automation gotchas                                      |
| Wiring processors together, bypass, latency compensation        | [Processors and Graphs](./core-processors.md): Graph helpers (`defineGraph`), Latency (PDC)   |
| Playing samples, loops, or a streamed track                     | [Sound Playback](./core-playback.md)                                                          |
| A playhead, a beat grid, or page events against scheduled sound | [Time](./core-time.md)                                                                        |
| Engine lifecycle, autoplay, `createEngine`                      | [The Engine](./core-engine.md): AudioEngine                                                   |
| Spatial audio, spectrum/waveform analysis                       | [Processors and Graphs](./core-processors.md): Spatial; Analysis → Live analysis              |
| PCM min/max summaries and source-frame/time metadata            | [Rendering, PCM and WAV](./core-pcm.md): PCM peak summaries; [Core](./core.md): Common errors |

## Which reference to read

| If you're doing…                                                                                                          | Also read                                                             |
| ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Designing a whole audio app (multiple sources, multiple UIs, spatial)                                                     | `references/designing-audio-apps.md`                                  |
| Choosing a playback primitive (Sampler vs BufferPlayer vs FilePlayer)                                                     | `references/choosing-playback.md`                                     |
| Sequencing, transport, tempo, a step sequencer or drum machine, re-queueing hits after an edit                            | `references/clock.md` + `references/sequencer.md`                     |
| Deciding what goes in the audio layer vs the UI; Cell vs Param; which layer or package owns a feature                     | `references/architecture.md`                                          |
| Writing or modifying an `AudioProcessor` subclass                                                                         | the `audio-processor-authoring` skill                                 |
| Waveforms, spectrum/EQ, meters, mixer controls, source-bound curves, steps and clip inspectors                            | `references/widgets.md`                                               |
| Custom drawing, per-cell/visual plugins, source/view mappings, arrangement gestures and zoom                              | `references/widgets-advanced.md`                                      |
| Plain Play/Pause, time, seek and volume controls without a waveform                                                       | `references/widgets.md` → Plain player controls                       |
| Curves, transport beat loops, finite native bindings, macro target adapters                                               | `references/automation.md`                                            |
| Source-time automation on a stretched WavePlayer selection                                                                | `references/player.md` + `references/automation.md`                   |
| Stretching audio, moving an interior transient, seamless loops, cancelling a pitch-preserving render                      | `references/effects.md` → TimeStretch                                 |
| MIDI files, piano-roll layout/drawing/plugins, note drag/resize and caller-owned audition                                 | `references/midi.md`                                                  |
| Capturing Web MIDI messages and projecting a note take against the audio clock                                            | `references/midi.md` → Record a MIDI take                             |
| A staff from MIDI notes, key and meter rules, marks, repeats, drum notation, MusicXML                                     | `references/score.md`                                                 |
| Notation data saved in a song with undo, agent operations, repeats playback or a MusicXML import into a Project           | `references/daw-score.md`                                             |
| Takes, tempo, beat MIDI, clip editing/stretch/warp, Session launch, step sequencing, bus routing and DAWproject save/open | `references/daw.md`                                                   |
| Edit a running Project, wait with `flush()`, or rebuild with `sync()`                                                     | `references/daw-workspace.md` → Apply Project edits to the live graph |
| Host a WebCLAP device, choose a CLAP ID from a bundle, bind a Param or save a patch                                       | `references/host.md` + `references/daw.md`                            |
| Observing player state (`cells`), loading phases, cancel, cached sources, audition                                        | `references/player.md` + `references/widgets.md`                      |
| React UI bound to an engine                                                                                               | `references/react.md`                                                 |
| Next.js / Remix / Astro / any app that renders on a server                                                                | `references/client-boundary.md`                                       |
| 3D scene with spatial audio (three.js)                                                                                    | `references/threejs.md` + `architecture.md`                           |
| 3D scene with spatial audio (PlayCanvas)                                                                                  | `references/playcanvas.md` + `architecture.md`                        |
| PixiJS (2D) audio visualizer or interactive canvas                                                                        | `references/pixijs.md`                                                |
| Sharing state between React and an imperative view (three.js, Canvas2D, WebGPU)                                           | `references/architecture.md`                                          |
| Adding effects, bypass, ducking, effect chains, replacing Tone.js effects, offline export                                 | `references/effects.md`                                               |
| Understanding rationale ("why does this exist?")                                                                          | `references/overview.md`                                              |

## Common errors

| Symptom                                                                        | Cause                                                                                | Fix                                                                                                                                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EngineEnvironmentError: createEngine() is client-only…` during a build        | An engine module is evaluated on the server                                          | Move the importer inside the client-only island: `client-boundary.md`                                                                                                            |
| `EngineEnvironmentError: … no AudioContext constructor` in jsdom               | DOM without Web Audio                                                                | `createEngine(setup, { context })` with a mock, or a real browser                                                                                                                |
| No sound; `engine.core.state.value` stays `"suspended"`                        | Autoplay policy                                                                      | `engine.core.resume()` from a user gesture, or `autoStart` (on by default in React)                                                                                              |
| `NotAllowedError` from `FilePlayer.play()` or `MicrophoneInput.open()`         | Autoplay blocked, or microphone denied                                               | Call from a click, catch it and tell the user: `core-playback.md`, `recorder.md`                                                                                                 |
| `X is not a function` / `undefined` import on a documented API                 | Installed package predates the docs                                                  | Check `changelog.md`, upgrade all `@audiorective/*`                                                                                                                              |
| UI silently stops updating, no error                                           | Two copies of `alien-signals` in the bundle                                          | Dedupe or alias it: `installation.md`                                                                                                                                            |
| `LatencyUnknownError: X's path latency is unknown`                             | Latency query on a processor with no `defineGraph` or `connect` edge                 | Wire with `defineGraph` or `processor.connect(...)`, not a raw node `.connect()`                                                                                                 |
| `defineGraph: X is a bare AudioWorkletNode`                                    | A worklet node used as an edge endpoint                                              | Wrap it in an `AudioProcessor` that declares `latency` (`audio-processor-authoring` skill)                                                                                       |
| `defineGraph: X used as sink has no input`                                     | Routing audio into an instrument or player                                           | Only effects have `input`; check the edge direction                                                                                                                              |
| `WorkletUnavailableError`                                                      | Context without `audioWorklet`                                                       | A browser with AudioWorklet, or the `granular` `PitchShift` engine                                                                                                               |
| A playhead, beat grid or sync sits a constant distance from the sound          | Anchor and reads use different clocks (`currentTime` vs `time.heard`)                | Anchors and maths in context time, `time.heard` only to draw: `core-time.md` (Which time base)                                                                                   |
| A drawn playhead jitters by 10 ms; a key press is judged off by a render block | Drawing from `currentTime`, or comparing `event.timeStamp` (ms) with context seconds | Draw from `engine.core.time.heard`; convert with `heardAt(event.timeStamp)`: `core-time.md` (Page time and audio time)                                                           |
| An MCP `play` or `listen` succeeds but nothing is heard; reads look stale      | Context `suspended`, or the server drives a different tab                            | Call `audiorective_status` first; ask the person to click the page; `return (await audioBlockedResult(ctx)) ?? …` and `audio: ctx` in `connectMcpBridge`: `mcp.md` (Page status) |
| A live Signalsmith stretch node is silent                                      | Created with `numberOfInputs: 0`                                                     | `numberOfInputs: 1`, as `LivePlayer` does: `player.md`                                                                                                                           |
| A fade-out clicks                                                              | A linear ramp starts at the previous automation event                                | `cancelScheduledValues`, `setTargetAtTime(0, …)`, then `setValueAtTime(0, end)`                                                                                                  |
| A custom worklet renders silent offline, or `process()` fails quietly          | Port messages not yet taken; error not surfaced                                      | `await processor.settled()`; read `processor.workletError` (`audio-processor-authoring` skill)                                                                                   |
| `AudioEngine is disposed.` (`InvalidStateError`)                               | `resume()` or `suspend()` after `dispose()`                                          | Create a new engine; `dispose()` is final                                                                                                                                        |

## Errors by area: full prefix list

Every thrown message is listed, with cause and fix, in the reference for its area.

| Message starts with or mentions                                                                                                                                                                                                                                                           | Read                                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `Waveform…`, `Step grid…`, `Zoom…`, `Timeline zoom needs a positive increasing scale range.`, `Playhead…`, `Plugin…`, `Selection plugin…`, `Parameter control…`, `Level meter…`, `Frequency plot…`, `Spectrum…`, `EQ editor…`, `Automation overlay…`, `Automation lane…`, `Warp markers…` | `references/widgets.md` → Common errors                                                     |
| `FilePlayer has no src to play.`, `No audio is loaded.`, `Audio is still loading.`, `The audio context is closed.`                                                                                                                                                                        | `references/widgets.md` → Common errors                                                     |
| `WavePlayer…`, `Audio request…`, `Audio download…`, `Audio file…`, `Enter an audio URL.`, `Load progress…`, `Position…`, `Start time…`, `Selection must satisfy…`, `Source automation…`, `Stretch…`, `No audio source…`, `WavePlayer needs…`, `Time must be finite…`                      | `references/player.md` → Common errors                                                      |
| `AudioRecorder…`, `MicrophoneInput…`, `RollingAudioBuffer…`                                                                                                                                                                                                                               | `references/recorder.md` → Common errors                                                    |
| `Pad Bank…`, `Pad hit…`, `Unknown pad.`                                                                                                                                                                                                                                                   | `references/pads.md` → Common errors                                                        |
| `Step Sequencer…`                                                                                                                                                                                                                                                                         | `references/sequencer.md` → Common errors                                                   |
| `Sample Library…`, `Sample lease…`                                                                                                                                                                                                                                                        | `references/samples.md` → Common errors                                                     |
| `Clock owned event time…`, `bpm must…`, `TempoParam…`, `renderTimeline…`, `… must be a finite number…`                                                                                                                                                                                    | `references/clock.md` → Common errors                                                       |
| `EffectChain…`, `Equalizer…`, `Effect…`, `SendBus…`                                                                                                                                                                                                                                       | `references/effects.md` → Common errors                                                     |
| `Piano roll…`, `MIDI…`, `MidiClip…`, `MidiRecorder…`, `MidiKeyboard…`, `Invalid MIDI file.`, `Only MIDI format…`, `SMPTE…`                                                                                                                                                                | `references/midi.md` → Common errors                                                        |
| `Project…`, `AudioMedia…`, `renderSession…`, `renderMixRange…`, `Clip gain…`, `Workspace clip stretch…`, `Workspace audition…`, `Workspace range audition…`, `Clip Launcher…`, `Audio clip gain automation…`                                                                              | `references/daw.md`, `references/launcher.md` → Common errors                               |
| `WebCLAP…`                                                                                                                                                                                                                                                                                | `references/host.md` → Common errors                                                        |
| `defineModule…`, `Module "…`, `createCatalog:…`, `AudioEngine.keyed:…`, `defineGraph: … delay-free loop…`, `defineGraph: fade…`                                                                                                                                                           | `references/modules.md` → Common errors                                                     |
| `createRack:…`, `Refused: …` (a rack verdict)                                                                                                                                                                                                                                             | `rack.md`                                                                                   |
| `summarizePeaks:…`, `peakFrameRange:…`, `encodeWav:…`, `AudioEngine disposed…`, `AudioEngine is disposed.`, `AudioProcessor.connect:…`, `createEngine:…`, `Event transform…`, `loadAudioBuffer:…`, `registerWorklet:…`                                                                    | `references/core-pcm.md` → PCM peak summaries; `references/core.md` → Common errors         |
| `devtools:…`, `measureLatency:…`, `useEngine…`, `attach:…`                                                                                                                                                                                                                                | `references/devtools.md`, `references/react.md`, `references/playcanvas.md` → Common errors |
| `TimeStretch…`, `Rubber Band…`                                                                                                                                                                                                                                                            | `references/effects.md` → TimeStretch                                                       |
| `AutomationCurve…`, `AutomationBinding…`, `AutomationClip…`                                                                                                                                                                                                                               | `references/automation.md` → Common errors                                                  |
