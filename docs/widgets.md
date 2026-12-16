---
title: Widgets
---

`@audiorective/widgets` mounts browser views over your existing audio and model owners. A view reads tracked values and sends edits through the owner's commands. Call its `dispose()` when removing it; borrowed playback, authored data and audio routing remain with your app.

| Job                                           | View / entry                                                                                |
| --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Playback bar, long track or stream            | `mountPlayer`, `@audiorective/widgets/player`                                               |
| Load, select and audition a region of a file  | `mountWaveformSelector`, widgets root                                                       |
| Draw existing peaks without audio             | `mountWaveform`, `@audiorective/widgets/waveform`                                           |
| Edit MIDI notes                               | `mountPianoRoll`, `@audiorective/widgets/piano-roll`; [MIDI](./midi.md)                     |
| Steps, pads, scenes, meters and clip controls | Widgets root                                                                                |
| Gestures over app-rendered arrangement DOM    | `@audiorective/widgets/arrangement`; [advanced](./widgets-advanced.md#arrangement-gestures) |
| Timeline clip waveform, edge trim and move    | `@audiorective/widgets/clip`; [advanced](./widgets-advanced.md#timeline-clips)              |

Mount behind a client-only boundary in an app that also renders on the server. These views need the DOM. Try the [waveform showroom](/showroom/waveform) or [piano-roll showroom](/showroom/piano-roll). See [Widgets: advanced](./widgets-advanced.md) for custom renderers, plugins, time projections and interaction details.

## Mount a selector

The selector shows a waveform of a file, lets the user select a range and auditions it. Pass a shared [WavePlayer](./player.md) when the app owns playback, and route its output once in the app.

```typescript
import { mountWaveformSelector } from "@audiorective/widgets";

// player is the app-owned WavePlayer; its output is already routed.
const selector = mountWaveformSelector(root, {
  player,
  controls: false,
  audition: false,
  onSelectionChange: (selection) => console.log(selection),
});
selector.setZoom(2);
selector.setAmplitudeZoom(4);
selector.scrollTo(1); // committed output seconds
const viewport = selector.getViewport();
// When this view closes:
selector.dispose(); // leaves player, selection, playback and pending loads alive
```

For a selector-owned player, pass `createPlayer: () => new WavePlayer(context)` instead of `player`, and connect `selector.output` to your destination or effects. Catch `ready` and `load` rejections.

Selection callbacks, viewport, playhead and renderer times use committed **output seconds**. The `grid` option uses **original source seconds**. The [selector API](./widgets-advanced.md#selector-api) lists the handle, state and loading behavior.

<a id="interaction"></a>
<a id="selector-api"></a>
<a id="loading-feedback"></a>
<a id="displaying-committed-edits"></a>

## Plain player controls

Use a [FilePlayer](./core-playback.md#fileplayer) for a long track or stream: a control bar does not decode a waveform. Given an existing player:

```typescript prelude=player:FilePlayer
import { fromFilePlayer, mountPlayer } from "@audiorective/widgets/player";

const controls = mountPlayer(root, { player: fromFilePlayer(player) });
// controls.dispose() removes only this view; the caller still owns player.
```

Adapters support `FilePlayer`, `WavePlayer` and `BufferPlayer`, and a Workspace's `player` fits directly. [Plain player adapters](./widgets-advanced.md#plain-player-adapters) cover the differences and custom renderers.

<a id="pick-an-adapter"></a>
<a id="interaction-and-renderer"></a>

## Parameter controls and metering

`mountParameter` binds a slider, fader or knob to a numeric `.value`, and `mountLevelMeter` shows a peak level. A control takes its range, scale and label from the parameter, and an explicit option wins. A log scale needs a positive minimum.

```typescript prelude=filter:Filter
import { mountParameter, mountLevelMeter } from "@audiorective/widgets";

const cutoff = mountParameter(controls, {
  param: filter.params.frequency,
  orientation: "rotary",
  scale: "log",
  min: 20,
  max: 20_000,
  step: 1,
  label: "Cutoff",
  format: (value) => `${Math.round(value)} Hz`,
});
const peak = mountLevelMeter(meters, {
  source: () => channel.cells.level.value, // tracked post-fader peak in dBFS
});
```

Use the callback source for an existing dBFS peak such as Channel's `cells.level`. When the app already has genuine PCM to analyze, pass a PCM source:

```typescript prelude=analyser:AnalyserNode
import { mountLevelMeter } from "@audiorective/widgets";

const pcm = mountLevelMeter(meters, {
  source: {
    sampleCount: analyser.fftSize,
    read: (samples) => analyser.getFloatTimeDomainData(samples),
  },
});
```

## Mixer controls

`mountMixer` binds volume and pan to a `Readable<MixerState>` and sends `Partial<MixerStripSettings>` to `editTrack`. Project arrays can be projected without a mirrored writable store:

```typescript
import { readonlyCell } from "@audiorective/core";
import { mountMixer } from "@audiorective/widgets";

const mixer = mountMixer(root, {
  state: readonlyCell(() => {
    void workspace.project.cells.revision.value;
    return { tracks: workspace.project.tracks, masterVolume: workspace.project.masterVolume };
  }),
  editTrack(id, patch) {
    if (patch.volume !== undefined) workspace.project.setTrackVolume(id, patch.volume);
    if (patch.pan !== undefined) workspace.project.setTrackPan(id, patch.pan);
    if (patch.muted !== undefined) workspace.project.setTrackMuted(id, patch.muted);
    if (patch.solo !== undefined) workspace.project.setTrackSolo(id, patch.solo);
  },
  editMaster: (gain) => workspace.project.setMasterVolume(gain),
});
```

Use `onSelect`, `selected`, `labels` and `appendControls` for app-specific controls. [Markup and extension lifetime](./widgets-advanced.md#mixer-markup-and-extension-controls) lists the styling hooks.

## Automation lane

`mountAutomationLane` edits a caller-owned curve. Give `points` an object with a tracked readonly `.value`; an `AutomationCurve` fits directly. The lane previews locally and calls `onCommit` once per finished gesture.

```typescript
import { mountAutomationLane } from "@audiorective/widgets";

// curve is the existing AutomationCurve; length is the owner's tracked beat length.
const length = cell(4);
const lane = mountAutomationLane(root, {
  points: curve,
  duration: () => length.value,
  timeUnit: "beats",
  maxValue: 1.5,
  defaultValue: 1,
  // minValue: -1 and scale: "log" (minValue above 0) suit pan and frequency; newPointShape: "hold" makes clicks steps.
  onCommit(next) {
    try {
      curve.value = next;
    } catch (error) {
      showEditError(error);
    } // caller-owned notice for owner validation
  },
});
```

Set `minValue` and `maxValue` in the parameter's own units, such as `-1` and `1` for pan, so points and `onCommit` need no offset math. Use `scale: "log"` for a frequency lane. Report owner rejections from `onCommit`, because deleting an `AutomationCurve`'s final point is one.

For Project arrays, pass `points: readonlyCell(() => { void project.cells.revision.value; return currentTrack().volumeAutomation; })` and commit with `project.setVolumeAutomation(trackId, next)`. Read the latest track rather than a captured array. A running Workspace applies light Project edits automatically; [DAW](./daw.md) covers flush and error handling.

## Automation overlay

`view.attach(createAutomationOverlay({ points, fromView, toView, defaultValue, maxValue, onCommit }))` edits the same kind of curve over a waveform or other time view. Supply the inverse conversions between the view's time unit and the owner's curve time, and pass the **original curve**, not preconverted points. [One curve in two views](./widgets-advanced.md#one-curve-in-two-time-views) shows the mapping and how to switch between tools.

## Clip envelope editor

`mountClipEnvelopeEditor` edits linear `{ gain, fadeIn, fadeOut }` in clip-local seconds. Use a tracked readonlyCell projection for a Project envelope and commit through `project.setAudioClipEnvelope(clipId, next)`.

```typescript
import { readonlyCell } from "@audiorective/core";
import { mountClipEnvelopeEditor } from "@audiorective/widgets";

// currentAudioClip() reads the current tracked clip, not an old snapshot.
const inspector = mountClipEnvelopeEditor(inspectorRoot, {
  duration: () => currentAudioClip().duration,
  envelope: readonlyCell(() => currentAudioClip().envelope ?? { gain: 1, fadeIn: 0, fadeOut: 0 }),
  onChange: (next) => project.setAudioClipEnvelope(clipId, next),
});
```

## Sample browser

`mountSampleBrowser` lists a [SampleLibrary](./samples.md#sample-library), previews its samples and hands the chosen one to your app. The app owns file input and placement. In `choose(id)`, acquire the buffer, retain or copy it to the destination, then release the lease.

```typescript
import { mountSampleBrowser } from "@audiorective/widgets";

const browser = mountSampleBrowser(browserRoot, {
  library, // the app-owned SampleLibrary, directly
  choose: useSample, // app command: acquire, place/copy, then release the lease
  onError: reportError,
});
// browser.dispose() releases this view; library and preview remain available.
```

## Step grid and pads

`mountStepGrid(root, { sequencer })` edits a [StepSequencer](./sequencer.md), or any model with the structural `StepGridSequencer` lanes. Define all custom parameter IDs before mounting. Step indices passed to `formatStep(label, step)` and to plugin helpers are **zero-based**: use `${label} step ${step + 1}` for visible numbering.

To edit a MIDI clip's notes (a drum pattern saved in a project) instead of a sequencer, mount `stepGridModel(clip.midi, { lanes: { hat: 42, snare: 38, kick: 36 }, edit })`: see [Step grid over a MIDI clip](./widgets-advanced.md#step-grid-over-a-midi-clip).

For a per-step helper, attach a `StepGridPlugin` with `context.onCell(cell => ...)`. Write authored changes through `cell.step`. [Step grid plugins](./widgets-advanced.md#step-grid-plugins) show the attachment.

`mountPadGrid(root, { pads, press })` calls `press(id)` for pointer or focused keyboard input. Return a release callback when the sound is gated, and nothing for a one-shot.

<a id="step-grid-plugins"></a>

## Bar ruler

`mountBarRuler` (from `@audiorective/widgets/arrangement`) draws a bar line and number per bar for a project with tempo changes. Pass `tempoMap: () => project.tempoMap` and `signature: () => project.signature` so tempo edits redraw it. Put the ruler at the top of the scrolling arrangement and pass that scroller as `viewport`. `handle.element` is what `attachTimelineZoom` takes as `ruler()`. [Bar ruler](./widgets-advanced.md#bar-ruler) has an example.

## Clip Grid

`mountClipGrid(root, { launcher, launch?, cancel?, labels? })` renders buttons for an app-owned scene layout over an `@audiorective/launcher` `ClipLauncher` (or `workspace.cells.session.value`). Call `setLayout({ tracks, scenes })` whenever the grid changes. Omit empty slots from each scene's layout instead of passing `null` as a `ClipGridClip`:

```typescript
const tracks = Object.values(launcher.tracks);
grid.setLayout({
  tracks: tracks.map((track) => ({ track, label: track.name })),
  scenes: launcher.scenes.map((scene, index) => ({
    label: scene.name,
    clips: tracks.flatMap((track) => {
      const clip = track.clips[index];
      return clip ? [{ track, clip, label: `${track.name} ${index + 1}` }] : [];
    }),
  })),
});
```

The grid is a plain table of buttons with `data-clip-state` as its only visual state. For progress bars or colors, read the launcher's cells and build the grid in your framework. See the [DAW example](./daw-session.md#clip-launcher) for wiring.

## Spectrum and EQ editor

`mountSpectrum` projects borrowed FFT dB values onto a log-frequency axis, and `mountEqEditor` edits borrowed band controls. Feed the spectrum with `read: (bins) => analyser.getFloatFrequencyData(bins)`. For the EQ editor, each band has a stable ID, label and reactive `frequency`, with optional `gain` and `q` controls, and `readResponse` fills **linear magnitudes**. The editor can run against standalone Params and generated analysis data, or borrow feedback from [the DAW runtime](./daw-mixing.md#effects).

## Warp markers

`view.attach(createWarpMarkers({ anchors, sampleRate, sourceFrames, sourceFrameAt, onCommit, disabled? }))` edits borrowed source/output frame pairs on a seconds view. Pass the player's `ReadonlyCell<readonly WaveStretchAnchor[]>` as `anchors`, and commit through the owner. [Warp editing](./widgets-advanced.md#warp-markers) covers composition.

## Use the waveform without audio

`mountWaveform(root, { data, playhead?, label?, renderer? })` accepts precomputed peaks or an existing AudioBuffer and creates no audio graph. Use `setData` to replace data and `setPlayhead` to follow an external player. [Waveform and selection APIs](./widgets-advanced.md#waveform-api) cover data shapes. For MIDI views use [MIDI and Piano Roll](./midi.md); piano-roll times are beats.

<a id="waveform-api"></a>
<a id="selection-plugin-api"></a>
<a id="replace-waveform-drawing"></a>
<a id="piano-roll"></a>
<a id="write-a-visual-plugin"></a>
<a id="timeline-range-gesture"></a>

Continue with [waveform/selection](./widgets-advanced.md#waveform-api), [custom drawing](./widgets-advanced.md#replace-waveform-drawing), [piano roll](./widgets-advanced.md#piano-roll), [visual plugins](./widgets-advanced.md#write-a-visual-plugin) or [arrangement range gestures](./widgets-advanced.md#timeline-range-gesture).

## Style

Default waveform styles mount with the widget. Set `--waveform-accent` on its host; [all theme variables](./widgets-advanced.md#style) and step-grid properties are listed in advanced. Mixer ships no stylesheet: [style it](./widgets-advanced.md#mixer-markup-and-extension-controls) within your own container.

## Reference

### mountParameter

<!-- api: widgets mountParameter ParameterOptions ParameterHandle ParameterValue -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Mount a slider, fader or knob over a borrowed, preferably reactive numeric parameter. It follows tracked changes and takes missing options from the parameter's own metadata. Home and End set the endpoints, arrows adjust, and dragging a knob vertically adjusts it (Shift for finer movement). For an app-owned command, pass a structural `param` whose `value` getter reads the tracked owner and whose setter invokes the command.

```typescript fragment: generated from the declarations
function mountParameter(root: HTMLElement, options: ParameterOptions): ParameterHandle;
```

```typescript fragment: generated from the declarations
type ParameterOptions = {
  param: ParameterValue;
  min?: number;
  max?: number;
  step?: number;
  scale?: "linear" | "log";
  orientation?: "horizontal" | "vertical" | "rotary";
  label?: string;
  format?: (value: number) => string;
};
```

| Member        | What it does                                                                                             |
| ------------- | -------------------------------------------------------------------------------------------------------- |
| `param`       | Borrowed mutable parameter; all edits write directly to its value.                                       |
| `min`         | Inclusive native-unit bound; defaults to param.min and must be finite.                                   |
| `max`         | Inclusive native-unit bound; defaults to param.max and must exceed min.                                  |
| `step`        | Positive native-unit increment; defaults to param.step, otherwise continuous.                            |
| `scale`       | Pointer-to-value mapping; defaults to param.scale, then "linear", and "log" requires a positive minimum. |
| `orientation` | Control presentation; defaults to "horizontal".                                                          |
| `label`       | Accessible caption; defaults to param.label, then "Parameter".                                           |
| `format`      | Readout formatter; defaults to param.display, then five-significant-digit text.                          |

```typescript fragment: generated from the declarations
interface ParameterHandle {
  readonly element: HTMLElement;
  dispose(): void;
}
```

| Member      | What it does                                                             |
| ----------- | ------------------------------------------------------------------------ |
| `element`   | Mounted control root; removed when this view is disposed.                |
| `dispose()` | Releases resources owned by this attachment or view; safe to call twice. |

```typescript fragment: generated from the declarations
type ParameterValue = {
  value: number;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly scale?: "linear" | "log";
  readonly label?: string;
  readonly display?: (value: number) => string;
};
```

| Member    | What it does                                                                                          |
| --------- | ----------------------------------------------------------------------------------------------------- |
| `value`   | Editable amount in the parameter's native units; never implicitly normalized.                         |
| `min`     | Optional inclusive native-unit bound; required on the value or widget options.                        |
| `max`     | Optional inclusive native-unit bound; required on the value or widget options.                        |
| `step`    | Optional positive native-unit increment; omission permits continuous editing.                         |
| `scale`   | Optional pointer-to-value mapping; used unless widget options override it. A core `Param` carries it. |
| `label`   | Optional control caption; used unless widget options override it.                                     |
| `display` | Optional native-value formatter; presentation only, without changing stored values.                   |

<!-- /api -->

### mountLevelMeter

<!-- api: widgets mountLevelMeter LevelMeterOptions LevelMeterHandle LevelMeterSource LevelMeterPCMSource LevelSnapshot -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Display borrowed peak data. Disposal releases only this view's animation-frame sampling loop. A callback source is sampled once per animation frame, need not read tracked state, and creates no analyser or synthetic samples. `getLevel()` returns linear amplitude. A PCM source measures mono sample peak and RMS, including values above full scale. The caller owns the analyser and its route.

```typescript fragment: generated from the declarations
function mountLevelMeter(root: HTMLElement, options: LevelMeterOptions): LevelMeterHandle;
```

```typescript fragment: generated from the declarations
type LevelMeterOptions = {
  source: LevelMeterSource;
  label?: string;
};
```

| Member   | What it does                                                                        |
| -------- | ----------------------------------------------------------------------------------- |
| `source` | Borrowed dBFS peak reader or mono PCM reader; disposal does not release the source. |
| `label`  | Accessible meter caption; defaults to "Sample peak".                                |

```typescript fragment: generated from the declarations
interface LevelMeterHandle {
  readonly element: HTMLDivElement;
  getLevel(): LevelSnapshot;
  dispose(): void;
}
```

| Member       | What it does                                                             |
| ------------ | ------------------------------------------------------------------------ |
| `element`    | Mounted meter root; removed when this view is disposed.                  |
| `getLevel()` | Returns the most recent linear peak and RMS snapshot; RMS may be null.   |
| `dispose()`  | Releases resources owned by this attachment or view; safe to call twice. |

Peak in dBFS, read once per animation frame; no tracked state is required. NaN/-Infinity mean silence; +Infinity is full scale with overload. Or genuine linear PCM.

```typescript fragment: generated from the declarations
type LevelMeterSource = (() => number) | LevelMeterPCMSource;
```

Borrowed mono PCM. The view measures genuine sample peak and RMS.

```typescript fragment: generated from the declarations
type LevelMeterPCMSource = Readonly<{
  read(samples: Float32Array<ArrayBuffer>): void;
  sampleCount?: number;
}>;
```

| Member        | What it does                                                                             |
| ------------- | ---------------------------------------------------------------------------------------- |
| `read`        | Fills the supplied mono buffer with linear PCM samples; called once per animation frame. |
| `sampleCount` | Buffer length, default 2048.                                                             |

Linear amplitudes; RMS is unknown for a peak-only dBFS source.

```typescript fragment: generated from the declarations
type LevelSnapshot = Readonly<{
  peak: number;
  rms: number | null;
}>;
```

| Member | What it does                                                                          |
| ------ | ------------------------------------------------------------------------------------- |
| `peak` | Nonnegative linear sample peak; 1 is full scale and values above 1 indicate overload. |
| `rms`  | Nonnegative linear root-mean-square amplitude; null for a peak-only source.           |

<!-- /api -->

### mountMixer

<!-- api: widgets mountMixer MixerOptions MixerState MixerStrip MixerStripSettings MixerMeter -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Keyed controls over borrowed state: volume and pan per strip, plus a master strip when both `state.masterVolume` and `editMaster` exist. Omit unsupported master, mute or solo controls; the widget creates no solo logic or routing, which the caller owns. Volume spans 0..1.5 and pan -1..1. Rows and controls keep their identity across owner updates and reorder, so extensions keep their subscriptions and focus. `meter(id)` receives a track ID, or `null` for a mounted master. Its `source` is the same dBFS callback or PCM reader `mountLevelMeter` takes, and its optional `dispose` runs when that meter is removed. `appendControls(id, strip)` adds app controls and may return a cleanup. Run that cleanup yourself too when you remove the extension early, and keep it idempotent. Ships no stylesheet.

```typescript fragment: generated from the declarations
function mountMixer(
  root: HTMLElement,
  options: MixerOptions,
): {
  dispose(): void;
};
```

```typescript fragment: generated from the declarations
type MixerOptions = {
  state: Readable<MixerState>;
  editTrack(id: string, patch: Partial<MixerStripSettings>): void;
  editMaster?(gain: number): void;
  meter?(id: string | null): MixerMeter | undefined;
  onSelect?(id: string): void;
  selected?(id: string): boolean;
  appendControls?(id: string, root: HTMLElement): void | (() => void);
  labels?: Partial<{
    pan: string;
    volume: string;
    master: string;
    mute: string;
    solo: string;
  }>;
};
```

| Member           | What it does                                                                                   |
| ---------------- | ---------------------------------------------------------------------------------------------- |
| `state`          | Expose tracked owner getters through readonlyCell(() => ...).                                  |
| `editTrack`      | Commits a partial strip edit by identifier; values retain linear volume and -1..1 pan.         |
| `editMaster`     | Shown only with masterVolume; the caller owns the audio routing.                               |
| `meter`          | Called once per strip, and once for the master with `null`. Return undefined to show no meter. |
| `onSelect`       | Optional callback when a strip is selected; receives its stable identifier.                    |
| `selected`       | Optional selection predicate by strip identifier; omitted means no selected highlight.         |
| `appendControls` | Return strip cleanup; also run it when independently removing your appended controls.          |
| `labels`         | Optional control-caption overrides; missing entries use built-in English text.                 |

```typescript fragment: generated from the declarations
type MixerState = Readonly<{
  tracks: readonly MixerStrip[];
  masterVolume?: number;
}>;
```

| Member         | What it does                                                               |
| -------------- | -------------------------------------------------------------------------- |
| `tracks`       | Track strips in display order; an empty list leaves only the master strip. |
| `masterVolume` | Omit when a master fader is unsupported.                                   |

```typescript fragment: generated from the declarations
type MixerStrip = MixerStripSettings &
  Readonly<{
    id: string;
    name: string;
  }>;
```

| Member   | What it does                                                       |
| -------- | ------------------------------------------------------------------ |
| `volume` | User volume as a linear factor, 0..1.5; 1 is unity.                |
| `pan`    | Stereo position, -1 left to 1 right; 0 is centered.                |
| `muted`  | Omit when mute is unsupported.                                     |
| `solo`   | Omit when solo is unsupported; the caller implements solo routing. |
| `id`     | Stable strip identifier passed to edit and selection callbacks.    |
| `name`   | Visible strip caption; independent of its stable identifier.       |

```typescript fragment: generated from the declarations
type MixerStripSettings = Readonly<{
  volume: number;
  pan: number;
  muted?: boolean;
  solo?: boolean;
}>;
```

| Member   | What it does                                                       |
| -------- | ------------------------------------------------------------------ |
| `volume` | User volume as a linear factor, 0..1.5; 1 is unity.                |
| `pan`    | Stereo position, -1 left to 1 right; 0 is centered.                |
| `muted`  | Omit when mute is unsupported.                                     |
| `solo`   | Omit when solo is unsupported; the caller implements solo routing. |

Borrowed dBFS or PCM for one strip/master. Optional cleanup releases caller resources when its meter is removed.

```typescript fragment: generated from the declarations
type MixerMeter = Readonly<{
  source: LevelMeterSource;
  dispose?(): void;
}>;
```

| Member    | What it does                                                                        |
| --------- | ----------------------------------------------------------------------------------- |
| `source`  | Borrowed dBFS peak reader or PCM source; the mixer samples it through a meter view. |
| `dispose` | Releases resources owned by this attachment or view; safe to call twice.            |

<!-- /api -->

### mountAutomationLane

<!-- api: widgets mountAutomationLane AutomationLaneOptions AutomationLaneHandle AutomationPointShape AutomationScale -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Draw and edit a borrowed envelope, committing once per gesture. `points` needs only a tracked readonly `.value`, so an `AutomationCurve` fits directly. External updates keep the control DOM and focus. Click the graph to add a point and drag to move one. The picker sets an exact time and value, linear or hold, and deletes. The first pointer edit after zero anchors the default at zero. `timeUnit` is `seconds` or `beats`, and the widget does no beat/second conversion. A point added after every existing point also gives the old last point the `newPointShape`, because the "hold" an owner such as the DAW project stores on a curve's last point only marks its end. Other existing points keep their shape, and a new point never copies a neighbor's shape. A diamond in the middle of every linear segment between points that differ bends it. Drag it up or down (or Alt-drag anywhere on the segment) to set the leaving point's `curve`, double-click it to straighten, or use the Bend input (-1 to 1) from the keyboard. A bend is one commit, moving a point keeps its curve, and a hold has none. A value picked by pointer is rounded to hundredths on a linear axis and to four significant digits on a log axis. `defaultValue` is clamped into the range. Escape, pointer cancellation, capture loss, external point replacement or disposal discard stale previews without a commit. In an idle numeric field, Escape restores the owner value and lets the event continue. A later invalid `duration` cancels previews, clears the graph and disables inputs without throwing; a valid one restores them. `AutomationCurve` requires a nonempty curve, so deleting its final point is an owner validation error: catch it in `onCommit` and report it. A generic array owner may accept an empty list. A refused or throwing command restores the source values without replacing controls.

```typescript fragment: generated from the declarations
function mountAutomationLane(root: HTMLElement, options: AutomationLaneOptions): AutomationLaneHandle;
```

```typescript fragment: generated from the declarations
interface AutomationLaneOptions {
  readonly duration: () => number;
  readonly maxValue: number;
  readonly minValue?: number;
  readonly scale?: AutomationScale;
  readonly newPointShape?: AutomationPointShape;
  readonly defaultValue: number;
  readonly points: {
    readonly value: readonly AutomationPoint[];
  };
  readonly timeUnit?: "seconds" | "beats";
  readonly label?: string;
  readonly labels?: LaneLabels;
  onCommit(points: readonly AutomationPoint[]): void;
}
```

| Member          | What it does                                                                                                                                                                                   |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `duration`      | Positive length in timeUnit (seconds or beats) at mount. Tracked changes cancel previews; later non-positive/non-finite lengths disable input until valid.                                     |
| `maxValue`      | Inclusive upper editing bound in the target parameter's native units; above `minValue`.                                                                                                        |
| `minValue`      | Inclusive lower editing bound in the target parameter's native units, for example -1 for pan or 20 for a frequency. Default 0. Must be above 0 with `scale: "log"`.                            |
| `scale`         | Vertical axis: "linear" (default) spaces values evenly; "log" spaces them by ratio, so a 20 to 20000 Hz cutoff gives every octave the same height. "log" needs `minValue` above 0.             |
| `newPointShape` | Shape of a point added by clicking the graph or pressing the add button: "linear" (default) ramps to the next point, "hold" steps. Existing points keep their shape and the picker changes it. |
| `defaultValue`  | Amount shown when the curve has no points, in the target parameter's native units, between `minValue` and `maxValue`.                                                                          |
| `points`        | Borrowed tracked snapshots; AutomationCurve and readonlyCell projections fit directly.                                                                                                         |
| `timeUnit`      | Picker/input coordinates; default seconds. No unit conversion is performed.                                                                                                                    |
| `label`         | Optional curve caption; omitted to use the lane's built-in caption.                                                                                                                            |
| `labels`        | Optional control-text overrides; missing entries use the built-in English labels.                                                                                                              |
| `onCommit()`    | One owner command per finished gesture, in timeUnit and the caller's scalar unit.                                                                                                              |

```typescript fragment: generated from the declarations
interface AutomationLaneHandle {
  dispose(): void;
}
```

| Member      | What it does                                                             |
| ----------- | ------------------------------------------------------------------------ |
| `dispose()` | Releases resources owned by this attachment or view; safe to call twice. |

The shape of a point added by a click, double-click or the add button: a ramp to the next point, or a step that holds until it.

```typescript fragment: generated from the declarations
type AutomationPointShape = "linear" | "hold";
```

How a value maps onto the height of an automation lane or overlay: evenly, or by ratio (frequencies, where each octave gets the same height).

```typescript fragment: generated from the declarations
type AutomationScale = "linear" | "log";
```

<!-- /api -->

### createAutomationOverlay

<!-- api: widgets createAutomationOverlay AutomationOverlayOptions -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Borrowed curve editor over a waveform or other time view: double-click adds, drag or arrow keys move, Enter toggles shape, Delete removes. Drags preview locally until release. Supply `fromView` and `toView` for the view's time unit and pass the original curve, not preconverted points. `snap` receives view time, and Alt bypasses it. Finished gestures commit once; cancellation and external replacement leave authored data intact and keep the mounted identity. A `"linear"` segment between points that differ shows a diamond at its middle: drag it up or down to bend the segment (the leaving point's `curve`, -1 to 1), double-click it or press Enter, Delete or Backspace on it to straighten it again, Arrow Up and Down on it (or Shift + Arrow Up and Down on the point the segment leaves) to bend it by 5% of the axis. One bend, like one move, is one `onCommit`. The diamond is focusable (`role="slider"`, -1 to 1).

```typescript fragment: generated from the declarations
function createAutomationOverlay(options: AutomationOverlayOptions): TimeViewPlugin;
```

```typescript fragment: generated from the declarations
interface AutomationOverlayOptions {
  points: {
    readonly value: readonly AutomationPoint[];
  };
  onCommit(points: readonly AutomationPoint[]): void;
  fromView(time: number): number;
  toView(time: number): number;
  viewBreakpoints?: readonly number[];
  maxValue: number;
  minValue?: number;
  scale?: AutomationScale;
  newPointShape?: AutomationPointShape;
  defaultValue: number;
  snap?(time: number): number;
  label?: string;
  disabled?: Readable<boolean>;
}
```

| Member            | What it does                                                                                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `points`          | Borrowed tracked snapshots; replacement cancels stale drags and updates retained handles/focus in place.                                                              |
| `onCommit()`      | One owner edit after release or a key edit; Escape, pointercancel, capture loss and detach cancel previews.                                                           |
| `fromView()`      | Maps a view time (seconds on the waveform) to the curve's own time unit.                                                                                              |
| `toView()`        | Maps a curve time (its own unit) to view seconds.                                                                                                                     |
| `viewBreakpoints` | Interior times where the view-to-source slope changes. Affects drawing only.                                                                                          |
| `maxValue`        | Inclusive upper editing bound in the target parameter's native units; above `minValue`.                                                                               |
| `minValue`        | Inclusive lower editing bound in the target parameter's native units, for example -1 for pan or 20 for a frequency. Default 0. Must be above 0 with `scale: "log"`.   |
| `scale`           | Vertical axis: "linear" (default) spaces values evenly; "log" spaces them by ratio. "log" needs `minValue` above 0. Arrow Up and Down move a point by 5% of the axis. |
| `newPointShape`   | Shape of a point added by double-click: "linear" (default) ramps to the next point, "hold" steps. Enter toggles an existing point.                                    |
| `defaultValue`    | Amount shown when the curve has no points, in the target parameter's native units, between `minValue` and `maxValue`.                                                 |
| `snap()`          | Rounds a candidate curve time (seconds or beats, the curve's own unit) to the grid.                                                                                   |
| `label`           | Optional curve caption; omitted to use the overlay's built-in caption.                                                                                                |
| `disabled`        | True cancels editing and yields input to other tools. Default false.                                                                                                  |

<!-- /api -->

### mountClipEnvelopeEditor

<!-- api: widgets mountClipEnvelopeEditor ClipEnvelopeEditorOptions ClipEnvelope -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Editable clip envelope values over caller-owned settings. A tracked `duration` change updates the fade limits in place, and combined fades are limited to the current duration. External envelope changes refresh the same fields. `dispose()` removes only the editor's observer and DOM; the caller keeps its Project and history.

```typescript fragment: generated from the declarations
function mountClipEnvelopeEditor(
  root: HTMLElement,
  options: ClipEnvelopeEditorOptions,
): {
  element: HTMLDivElement;
  dispose(): void;
};
```

```typescript fragment: generated from the declarations
type ClipEnvelopeEditorOptions = Readonly<{
  duration: () => number;
  envelope: Readable<ClipEnvelope>;
  onChange(envelope: ClipEnvelope): void;
  labels?: Partial<Record<keyof ClipEnvelope, string>>;
}>;
```

| Member     | What it does                                                                         |
| ---------- | ------------------------------------------------------------------------------------ |
| `duration` | Tracked clip-local seconds; updates mounted fade limits in place.                    |
| `envelope` | Borrowed reactive settings; the widget reports edits without replacing this reader.  |
| `onChange` | Reports edited linear gain and second-based fades; caller commits them to the model. |
| `labels`   | Optional captions for gain and fades; omitted entries use built-in English text.     |

Linear gain and edge fades in clip-local seconds.

```typescript fragment: generated from the declarations
type ClipEnvelope = Readonly<{
  gain: number;
  fadeIn: number;
  fadeOut: number;
}>;
```

| Member    | What it does                                                                            |
| --------- | --------------------------------------------------------------------------------------- |
| `gain`    | Nonnegative linear amplitude factor; 1 is unity.                                        |
| `fadeIn`  | Leading fade length in clip-local seconds, constrained by the remaining clip duration.  |
| `fadeOut` | Trailing fade length in clip-local seconds, constrained by the remaining clip duration. |

<!-- /api -->

### mountSampleBrowser

<!-- api: widgets mountSampleBrowser SampleBrowserOptions SampleBrowserState SampleRow -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Browse a caller-owned Sample Library. Import controls and placement belong to the caller. A `SampleLibrary` fits `library` directly. In `choose(id)`, acquire the buffer, retain or copy it to the destination, then release the lease. Disposing the browser leaves the library and its preview alive.

```typescript fragment: generated from the declarations
function mountSampleBrowser(
  root: HTMLElement,
  options: SampleBrowserOptions,
): {
  dispose(): void;
};
```

```typescript fragment: generated from the declarations
type SampleBrowserOptions = {
  library: {
    state: Readable<SampleBrowserState>;
    preview(id: string): Promise<void>;
    stopPreview(): void;
    remove(id: string): void;
  };
  choose(id: string): void | Promise<void>;
  onError(error: unknown): void;
  labels?: Partial<{
    preview: string;
    stop: string;
    use: string;
    remove: string;
    loading: string;
  }>;
};
```

| Member    | What it does                                                                          |
| --------- | ------------------------------------------------------------------------------------- |
| `library` | Borrowed library state and commands; disposing the view does not dispose the library. |
| `choose`  | Accepts a sample by stable identifier; may complete asynchronously.                   |
| `onError` | Receives failures from preview, choose or removal commands.                           |
| `labels`  | Optional control-caption overrides; missing entries use built-in English text.        |

```typescript fragment: generated from the declarations
type SampleBrowserState = Readonly<{
  rows: readonly SampleRow[];
  previewId: string | null;
  previewPlaying: boolean;
}>;
```

| Member           | What it does                                                                     |
| ---------------- | -------------------------------------------------------------------------------- |
| `rows`           | Visible library entries in display order; may be empty.                          |
| `previewId`      | Identifier of the previewed sample; null when no sample is selected for preview. |
| `previewPlaying` | Whether library preview audio is currently playing.                              |

```typescript fragment: generated from the declarations
type SampleRow = Readonly<{
  id: string;
  name: string;
  status: "loading" | "ready" | "error";
  duration?: number;
  error?: string;
}>;
```

| Member     | What it does                                                                         |
| ---------- | ------------------------------------------------------------------------------------ |
| `id`       | Stable sample identifier forwarded to library commands.                              |
| `name`     | Visible sample caption; independent of its stable identifier.                        |
| `status`   | Import lifecycle phase; error indicates that the sample is unavailable for playback. |
| `duration` | Seconds; absent until decoded.                                                       |
| `error`    | Optional import failure text; absent when no failure is reported.                    |

<!-- /api -->

### mountPadGrid

<!-- api: widgets mountPadGrid PadGridOptions PadControl -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Keyboard and pointer input for borrowed pads. Each press owns its own release. `press(id)` runs for pointer or focused keyboard input. Return a release callback when the sound is gated, or nothing for a one-shot. Releases run on key or pointer release, focus loss and destruction. The app owns mapping and sound.

```typescript fragment: generated from the declarations
function mountPadGrid(
  root: HTMLElement,
  { pads, press }: PadGridOptions,
): {
  dispose(): void;
};
```

```typescript fragment: generated from the declarations
type PadGridOptions = Readonly<{
  pads: readonly PadControl[];
  press(id: string): void | (() => void);
}>;
```

| Member  | What it does                                                                         |
| ------- | ------------------------------------------------------------------------------------ |
| `pads`  | Pads in display order; an empty list draws no hit buttons.                           |
| `press` | Triggers a pad by identifier; an optional returned release runs when the press ends. |

```typescript fragment: generated from the declarations
type PadControl = Readonly<{
  id: string;
  label: string;
  key?: string;
}>;
```

| Member  | What it does                                                     |
| ------- | ---------------------------------------------------------------- |
| `id`    | Stable pad identifier forwarded to press callbacks.              |
| `label` | Visible pad caption; independent of its stable identifier.       |
| `key`   | Optional keyboard binding; omission leaves the pad pointer-only. |

<!-- /api -->

### mountClipGrid

<!-- api: widgets mountClipGrid ClipGridOptions ClipGridLayout ClipGridClip ClipGridTrack ClipGridLauncher -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Renders a caller-owned scene layout over a launcher's cells; call `setLayout` when the layout changes. A scene with `index` launches the launcher's scene `index`, so its `emptySlots` rule applies. Without it the row launches exactly its `clips`, at most one per track. Omit empty slots from a scene's `clips` instead of passing `null`. `data-clip-state` is `idle`, `queued` or `active`, kept in sync with the launcher's `playing` and `queued` cells, and is the grid's only visual state. The app owns `launcher.quantize`, which sets the quantize of every launch. The grid is a plain table of buttons: a scene button per row, a button per clip, Cancel for queued launches, a return-all button and a stop per track. It has no progress, per-clip colors, one-shot marker, gate or repeat press handling, and no keyboard model beyond focusable buttons. For a performance grid that needs those, read the launcher's cells (`clip.playing`, `clip.queued`, `clip.position`, `launcher.queued`) and build it in your framework. `dispose()` removes the grid's DOM and subscription.

```typescript fragment: generated from the declarations
function mountClipGrid(
  root: HTMLElement,
  options: ClipGridOptions,
): {
  setLayout: (layout: ClipGridLayout) => void;
  dispose(): void;
};
```

```typescript fragment: generated from the declarations
type ClipGridOptions = {
  launcher: ClipGridLauncher;
  launch?(command: () => void): void;
  cancel?(): void;
  labels?: Partial<{
    scene: string;
    cancel: string;
    arrangement: string;
    idle: string;
    playing: string;
    empty: string;
    queued(beat: number): string;
  }>;
};
```

| Member     | What it does                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `launcher` | The launcher whose cells the grid shows and whose commands its buttons call. The quantize of every launch is `launcher.quantize`. |
| `launch`   | Wraps every launch, stop and scene command a button issues, so an app can start playback first; default: run it at once.          |
| `cancel`   | Replaces the cancel button's `launcher.cancelQueued()`, so an app can also drop launches it is still preparing.                   |
| `labels`   | Optional button and status-text overrides; missing entries use built-in English text.                                             |

```typescript fragment: generated from the declarations
type ClipGridLayout = Readonly<{
  tracks: readonly Readonly<{
    track: ClipGridTrack;
    label: string;
  }>[];
  scenes: readonly Readonly<{
    label: string;
    index?: number;
    clips: readonly Readonly<{
      track: ClipGridTrack;
      clip: ClipGridClip;
      label: string;
    }>[];
  }>[];
}>;
```

| Member   | What it does                                                                   |
| -------- | ------------------------------------------------------------------------------ |
| `tracks` | Visible track columns in display order; an empty list draws no track columns.  |
| `scenes` | Visible scene rows in display order; may represent subsets of launcher scenes. |

The part of a launcher clip the grid reads and drives (an `@audiorective/launcher` `Clip` satisfies it).

```typescript fragment: generated from the declarations
interface ClipGridClip {
  readonly playing: Readable<boolean>;
  readonly queued: Readable<boolean>;
  launch(): void;
}
```

| Member     | What it does                                                       |
| ---------- | ------------------------------------------------------------------ |
| `playing`  | Whether this clip currently owns playback on its track.            |
| `queued`   | Whether this clip is waiting for a launch boundary.                |
| `launch()` | Requests playback using the launcher's resolved quantization rule. |

The part of a launcher track the grid reads and drives (an `@audiorective/launcher` `Track` satisfies it).

```typescript fragment: generated from the declarations
interface ClipGridTrack {
  readonly playing: Readable<unknown>;
  readonly queued: Readable<unknown>;
  stop(): void;
}
```

| Member    | What it does                                                                              |
| --------- | ----------------------------------------------------------------------------------------- |
| `playing` | Currently active clip or another truthy playback marker; falsy means no session playback. |
| `queued`  | Pending track change or another truthy marker; falsy means no pending change.             |
| `stop()`  | Requests a stop at the launcher's resolved quantization boundary.                         |

The part of a launcher the grid reads and drives (a `ClipLauncher` satisfies it).

```typescript fragment: generated from the declarations
interface ClipGridLauncher {
  readonly playing: Readable<readonly unknown[]>;
  readonly queued: Readable<
    readonly Readonly<{
      beat: number | null;
    }>[]
  >;
  launchScene(scene: number | readonly never[]): void;
  stopAll(): void;
  cancelQueued(): boolean;
}
```

| Member           | What it does                                                                                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `playing`        | Currently active session clips; an empty array means arrangement playback.                                                                                                                                                                                         |
| `queued`         | Pending changes; an empty array disables the cancel button.                                                                                                                                                                                                        |
| `launchScene()`  | Receives a scene's slot index (a layout scene with `index`) or its `ClipGridClip` objects: typed `never[]` so a launcher that takes its own clip type (`Clip[]`) satisfies this. The index form lets the launcher apply its own rules for the scene's empty slots. |
| `stopAll()`      | Requests all session tracks to stop and return to arrangement playback.                                                                                                                                                                                            |
| `cancelQueued()` | Withdraws pending launches; returns whether any queued change was cancelled.                                                                                                                                                                                       |

<!-- /api -->

### mountSpectrum

<!-- api: widgets mountSpectrum SpectrumOptions FrequencyRange -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Display borrowed FFT magnitudes in dB on a log frequency axis. `read` receives `fftSize / 2` entries; a Web Audio analyser fills them with `getFloatFrequencyData`. The caller owns the analyser and its connection. Destroying the view releases its animation frame.

```typescript fragment: generated from the declarations
function mountSpectrum(
  root: HTMLElement,
  options: SpectrumOptions,
): {
  element: HTMLDivElement;
  dispose(): void;
};
```

```typescript fragment: generated from the declarations
type SpectrumOptions = FrequencyRange & {
  label?: string;
  sampleRate: number;
  fftSize: number;
  read(bins: Float32Array<ArrayBuffer>): void;
};
```

| Member       | What it does                                                                       |
| ------------ | ---------------------------------------------------------------------------------- |
| `minHz`      | Positive lower frequency bound in hertz; defaults to 20.                           |
| `maxHz`      | Upper frequency bound in hertz; defaults to 20000, limited to Nyquist for spectra. |
| `minDb`      | Lower plot bound in dB; defaults to -100 for spectra or -24 for EQ.                |
| `maxDb`      | Upper plot bound in dB; defaults to 0 for spectra or 24 for EQ.                    |
| `label`      | Accessible plot caption; defaults to "Frequency spectrum".                         |
| `sampleRate` | Source sample-frame rate in hertz, used to map FFT bins to frequencies.            |
| `fftSize`    | FFT length in sample frames; the spectrum contains half this many bins.            |
| `read`       | Fills the supplied FFT bins with dB magnitudes; called once per animation frame.   |

```typescript fragment: generated from the declarations
type FrequencyRange = {
  minHz?: number;
  maxHz?: number;
  minDb?: number;
  maxDb?: number;
};
```

| Member  | What it does                                                                       |
| ------- | ---------------------------------------------------------------------------------- |
| `minHz` | Positive lower frequency bound in hertz; defaults to 20.                           |
| `maxHz` | Upper frequency bound in hertz; defaults to 20000, limited to Nyquist for spectra. |
| `minDb` | Lower plot bound in dB; defaults to -100 for spectra or -24 for EQ.                |
| `maxDb` | Upper plot bound in dB; defaults to 0 for spectra or 24 for EQ.                    |

<!-- /api -->

### mountEqEditor

<!-- api: widgets mountEqEditor EqEditorOptions EqBand -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/widgets. Edit the JSDoc in packages/widgets/src, not this block. -->

Edits borrowed band parameters and plots the effect's measured or calculated response. `readResponse` fills linear magnitudes (not dB) at the supplied frequencies. Drag a band or use Left and Right to change its frequency. Bands with a gain also use vertical drag and Up or Down. Page Up, Page Down and the wheel adjust Q when a band supplies it. It works on standalone Params with generated analysis data, or on feedback borrowed from the DAW runtime.

```typescript fragment: generated from the declarations
function mountEqEditor(
  root: HTMLElement,
  options: EqEditorOptions,
): {
  element: HTMLDivElement;
  dispose(): void;
};
```

```typescript fragment: generated from the declarations
type EqEditorOptions = FrequencyRange & {
  label?: string;
  bands: readonly EqBand[];
  minQ?: number;
  maxQ?: number;
  readResponse(frequencies: Float32Array<ArrayBuffer>, magnitudes: Float32Array<ArrayBuffer>): boolean | void;
};
```

| Member         | What it does                                                                                                   |
| -------------- | -------------------------------------------------------------------------------------------------------------- |
| `minHz`        | Positive lower frequency bound in hertz; defaults to 20.                                                       |
| `maxHz`        | Upper frequency bound in hertz; defaults to 20000, limited to Nyquist for spectra.                             |
| `minDb`        | Lower plot bound in dB; defaults to -100 for spectra or -24 for EQ.                                            |
| `maxDb`        | Upper plot bound in dB; defaults to 0 for spectra or 24 for EQ.                                                |
| `label`        | Accessible plot caption; defaults to "Frequency response".                                                     |
| `bands`        | Borrowed live controls; external parameter or preset writes update the mounted controls and response in place. |
| `minQ`         | Positive lower resonance bound for gestures; defaults to 0.1.                                                  |
| `maxQ`         | Upper resonance bound for gestures, greater than minQ; defaults to 20.                                         |
| `readResponse` | Fill linear magnitudes from the caller's effect or composed response. False means unavailable.                 |

```typescript fragment: generated from the declarations
type EqBand = Readonly<{
  id: string;
  label: string;
  frequency: NumericControl;
  gain?: NumericControl;
  q?: NumericControl;
}>;
```

| Member      | What it does                                                                     |
| ----------- | -------------------------------------------------------------------------------- |
| `id`        | Stable band identifier used to retain the same draggable control across updates. |
| `label`     | Accessible band caption; independent of its stable identifier.                   |
| `frequency` | Editable center or cutoff in hertz, constrained to the plot's frequency bounds.  |
| `gain`      | Optional editable boost in dB; omitted for bands without a gain control.         |
| `q`         | Optional editable resonance amount; omitted for bands without a Q control.       |

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/widgets`

```text
values: createAutomationOverlay, createWarpMarkers, mountAutomationLane, mountClipEnvelopeEditor, mountClipGrid,
  mountEqEditor, mountLevelMeter, mountMixer, mountPadGrid, mountParameter, mountSampleBrowser, mountSpectrum,
  mountStepGrid, mountWaveformSelector, stepGridModel
types: AutomationLaneHandle, AutomationLaneOptions, AutomationOverlayOptions, AutomationPointShape, AutomationScale,
  ClipEnvelope, ClipEnvelopeEditorOptions, ClipGridClip, ClipGridLauncher, ClipGridLayout, ClipGridOptions,
  ClipGridTrack, EqBand, EqEditorOptions, FrequencyRange, LevelMeterHandle, LevelMeterOptions, LevelMeterPCMSource,
  LevelMeterSource, LevelSnapshot, MixerMeter, MixerOptions, MixerState, MixerStrip, MixerStripSettings,
  MountWaveformSelector, PadControl, PadGridOptions, ParameterHandle, ParameterOptions, ParameterValue,
  PluginAttachment, PluginTarget, SampleBrowserOptions, SampleBrowserState, SampleRow, SelectorPlayer, SelectorVersion,
  SpectrumOptions, StepGridBuiltInParameter, StepGridCellContext, StepGridDirection, StepGridGesture, StepGridHandle,
  StepGridLabels, StepGridLane, StepGridModel, StepGridModelOptions, StepGridNoteSource, StepGridOptions,
  StepGridParamSpec, StepGridPitchFilters, StepGridPlugin, StepGridPluginContext, StepGridRate, StepGridSequencer,
  StepGridStep, TimeViewPlugin, TimeViewPluginContext, WarpMarkerOptions, WaveStretchAnchor, WaveformPlugin,
  WaveformPluginContext, WaveformSelectorHandle, WaveformSelectorOptions, WaveformSelectorState, WidgetPlugin,
  WidgetPluginContext
```

### `@audiorective/widgets/waveform`

```text
values: createSelectionPlugin, mountWaveform
types: Selection, SelectionCommit, SelectionModel, SelectionPlugin, SelectionPluginOptions, SnapMode, Unsubscribe,
  WaveformData, WaveformHandle, WaveformOptions, WaveformPeaks, WaveformRenderFrame, WaveformRenderer,
  WaveformRendererInstance, WaveformViewport
```

### `@audiorective/widgets/piano-roll`

```text
values: mountPianoRoll, pianoRollModel
types: ClipPianoRollModel, PianoRollControls, PianoRollEditKind, PianoRollHandle, PianoRollLayout, PianoRollLayoutFrame,
  PianoRollModel, PianoRollModelOptions, PianoRollNewNote, PianoRollNoteEdit, PianoRollOptions, PianoRollRenderFrame,
  PianoRollRenderer, PianoRollViewport, PitchRange
```

### `@audiorective/widgets/player`

```text
values: defaultRenderer, fromBufferPlayer, fromFilePlayer, fromWavePlayer, mountPlayer
types: PlayerActions, PlayerFrame, PlayerHandle, PlayerLike, PlayerOptions, PlayerRenderer, PlayerRendererInstance,
  PlayerTimeline, WritableValue
```

### `@audiorective/widgets/clip`

```text
values: attachClipGesture, attachClipTrim, attachClipWaveform
types: ArrangementTimeMap, ClipGestureHandle, ClipGestureOptions, ClipMove, ClipTrimEdge, ClipTrimHandle,
  ClipTrimOptions, ClipWaveformHandle, ClipWaveformOptions, ClipWaveformSource
```

### `@audiorective/widgets/arrangement`

```text
values: attachTimeRangeGesture, attachTimelineZoom, mountBarRuler
types: BarRulerHandle, BarRulerOptions, BarRulerTempoMap, TimeRangeGestureOptions, TimelineRange, TimelineZoomHandle,
  TimelineZoomOptions
```

## Common errors

| Frequency widget message                                            | Fix                                                                                                       |
| ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `Frequency plot needs increasing frequency and decibel ranges.`     | Supply positive ordered frequencies and increasing dB limits.                                             |
| `Spectrum needs a valid FFT size and a range within Nyquist.`       | Pass a power-of-two FFT size from 32 through 32768 and limit the upper frequency to half the sample rate. |
| `EQ editor needs unique band IDs and increasing positive Q limits.` | Supply unique IDs and finite positive Q bounds in increasing order.                                       |

| Control message                                                                                      | Fix                                                                                                                  |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `Parameter control needs a finite increasing range and a positive minimum for log scale.`            | Provide a finite increasing range, above zero for log scale.                                                         |
| `Parameter control step must be positive.`                                                           | Supply a finite positive step, or omit it.                                                                           |
| `Automation overlay needs a positive maximum and an in-range default.`                               | Provide a positive finite maximum and a default between zero and that maximum.                                       |
| `Warp markers need a positive sample rate and source frame count.`                                   | Supply both from the clip's source.                                                                                  |
| `Warp markers need a seconds time view.`                                                             | Mount on a seconds-based waveform.                                                                                   |
| `Level meter sample count must be a positive integer.`                                               | Set `source.sampleCount` to the positive integer buffer length needed by a PCM reader; omit it for the 2048 default. |
| `Bar ruler needs a tempo map with beatToSeconds and secondsToBeat.`                                  | Pass `project.tempoMap` (or a getter returning it), or any object with both functions.                               |
| `Bar ruler needs a time signature with a positive integer numerator and a power-of-two denominator.` | Pass `project.signature`, such as `[4, 4]` or `[6, 8]`.                                                              |
| `Bar ruler needs a positive finite scale and a finite non-negative duration.`                        | Return a positive `pixelsPerSecond()` and a finite `duration()` in seconds.                                          |
| `Step grid model needs at least one lane with a MIDI pitch from 0 to 127.`                           | Pass `lanes: { kick: 36, snare: 38 }`: lane name to integer pitch.                                                   |
| `Step grid model needs a positive integer stepsPerBar and bars, and a positive beatsPerBar.`         | Use whole numbers such as `stepsPerBar: 16, bars: 2`, and `beatsPerBar` of `numerator * 4 / denominator`.            |
| `Step grid model needs an edit function or a source with edit().`                                    | Pass a `MidiClip` (`clip.midi` of a DAW clip), or give `options.edit` for a source that only has `notes`.            |
| `Step grid model pattern needs X, x, 1-9 or . characters, or velocities from 0 to 1.`                | Assign a pattern string such as `"X...x..."` or an array of velocities.                                              |

Messages thrown by the plain player adapters, waveform view, its plugins and the complete selector. Waveform loading and playback messages come from the borrowed player: see [WavePlayer](./player.md#common-errors).

| Message                                                                                    | Cause                                                                                                                                                          | Fix                                                                                                                                                  |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FilePlayer has no src to play.` (`NotSupportedError`)                                     | The plain player view requested FilePlayer playback with no `src`                                                                                              | Set `player.src` before pressing Play.                                                                                                               |
| `Timeline zoom needs a positive increasing scale range.`                                   | Invalid arrangement zoom limits                                                                                                                                | Use finite positive `minScale` and a larger `maxScale`.                                                                                              |
| `No audio is loaded.`                                                                      | A WavePlayer or BufferPlayer adapter has no buffer                                                                                                             | Load audio before pressing Play.                                                                                                                     |
| `Audio is still loading.`                                                                  | The WavePlayer adapter was asked to play before loading finished                                                                                               | Await `player.load(...)`.                                                                                                                            |
| `The audio context is closed.`                                                             | The BufferPlayer adapter cannot start a closed context                                                                                                         | Create a new context and player.                                                                                                                     |
| `Waveform selector is disposed.`                                                           | Calling `load` or `setSelection` after cleanup                                                                                                                 | Mount a new selector.                                                                                                                                |
| `Waveform is disposed.`                                                                    | Mutating a disposed waveform or attaching after waveform or selector cleanup                                                                                   | Mount a new view or selector.                                                                                                                        |
| `Waveform data needs finite peaks and a positive duration.`                                | Invalid peaks or duration                                                                                                                                      | Supply nonempty finite peaks, matching extrema arrays, and finite positive seconds.                                                                  |
| `Zoom must be finite and at least 1.`                                                      | Invalid zoom factor                                                                                                                                            | Use `1` to fit, or a larger finite factor.                                                                                                           |
| `Amplitude zoom must be finite and from 1 to 32.`                                          | Invalid display-only amplitude factor                                                                                                                          | Pass a finite factor from `1` through `32`.                                                                                                          |
| `Playhead must be finite or null.`                                                         | Invalid playhead                                                                                                                                               | Supply finite source seconds or `null` to hide it.                                                                                                   |
| `Plugin is already attached to this waveform.`                                             | Duplicate attachment of one instance                                                                                                                           | Reuse its attachment or detach it before attaching again.                                                                                            |
| `Step grid has no parameter "…".`                                                          | `setActiveParameter` with an id that is not a tab                                                                                                              | Use `velocity`, `offset`, `length`, `repeat`, `pitch`, `chance` or a declared custom param id.                                                       |
| `Step grid is disposed.`                                                                   | Attaching a plugin to a disposed step grid                                                                                                                     | Mount a new grid.                                                                                                                                    |
| `Plugin is already attached to this step grid.`                                            | Duplicate attachment of one plugin instance                                                                                                                    | Detach it first, or create one plugin per grid.                                                                                                      |
| `Step grid cell is disposed.`                                                              | An internal per-cell attachment host was reused after cleanup.                                                                                                 | Use a live grid attachment. If this appears through normal `onCell` calls, report the reproduction; cell contexts expose no public attach operation. |
| `Plugin is already attached to this step grid cell.`                                       | An internal per-cell host received a duplicate attachment.                                                                                                     | Report a reproduction from the live grid/plugin. Reusing `onCell` callbacks does not require managing this private host.                             |
| `Piano roll note edit failed.`                                                             | `roll.error` holds it when `onNoteAdd`, `onNoteEdit` or `onNoteDelete` threw a value that is not an `Error` (the value is its `cause`); the change was dropped | Throw `Error` objects from the callback and fix it                                                                                                   |
| `Step grid cell attachment failed.`                                                        | `grid.error` holds it when a later `onCell` setup threw a value that is not an `Error` (the value is its `cause`); that registration was detached              | Throw `Error` objects from cell setup and register the helper again                                                                                  |
| `Plugin attachment is disposed.`                                                           | Mounting an overlay from a disposed attachment                                                                                                                 | Stop asynchronous work during cleanup; use a live attachment context.                                                                                |
| `Selection plugin is not attached.`                                                        | Setting metadata before attachment or after detach                                                                                                             | Call `view.attach(selection)` before `selection.setSelection`.                                                                                       |
| `Selection plugin is already attached.`                                                    | Reusing a selection plugin across live views                                                                                                                   | Detach first, or create one plugin per view.                                                                                                         |
| `Waveform already has a Selection owner.`                                                  | Multiple selection plugins on one view                                                                                                                         | Keep one selection plugin per view.                                                                                                                  |
| `Automation lane needs a positive duration and maximum value.`                             | At mount, `duration()` is zero, negative or non-finite, or `maxValue` is invalid.                                                                              | Return finite `duration()` and supply finite `maxValue` above 0.                                                                                     |
| `Automation lane range needs a minimum below the maximum, and above 0 for a log scale.`    | `scale` is not `"linear"` or `"log"`, or `scale: "log"` with `minValue` of 0 or less.                                                                          | Use `scale: "log"` only with `minValue` above 0 (such as 20 Hz), or leave the scale linear.                                                          |
| `Automation overlay range needs a minimum below the maximum, and above 0 for a log scale.` | Same, for `createAutomationOverlay`.                                                                                                                           | Same fix.                                                                                                                                            |
| `Automation lane needs a 2D canvas.`                                                       | The browser could not create a 2D canvas context for the lane.                                                                                                 | Mount in a browser with canvas support; headless DOM stubs need a 2D context.                                                                        |
