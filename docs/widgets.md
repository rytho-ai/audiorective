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

Mount behind a client-only boundary in an app that also renders on the server. These views need the DOM; the audio-independent waveform and piano-roll entries create no audio context or nodes. Try the [waveform showroom](/showroom/waveform) or [piano-roll showroom](/showroom/piano-roll). See [Widgets: advanced](./widgets-advanced.md) for custom renderers, plugins, time projections and full interaction details.

## Mount a selector

Pass a shared [WavePlayer](./player.md) when the app owns playback. Route its output once in the app. Each view keeps its own zoom, drawing and snap settings while observing the same selection and load state.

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

`controls` and `audition` default to true and are independent. `controls: false` hides source/playback controls while retaining the waveform and status. Pointer selection previews stay local until release, when one edit updates the shared owner. Escape, pointer cancellation, capture loss, view removal or external owner replacement cancel that preview. With `audition: false`, completed range edits change metadata and clicks seek without starting playback. With default audition, drawing/resizing a range auditions it in a loop and clicking seeks and plays; clicking outside a selection clears it. Programmatic selection and keyboard edits do not start a stopped player. Handles move by 0.01 seconds with arrow keys, or 0.1 with Shift.

For a selector-owned player, supply `createPlayer: () => new WavePlayer(context)` instead of `player`. The app supplies and closes the context; the selector owns and disposes only the player it creates. Connect `selector.output` to your destination or effects. Playback gestures resume the supplied context. Supply optional `source: string | File` or call `load`; loading does not start playback. Catch `ready` and `load` rejections. `cancelLoad()` cancels the shared player's load, whereas detaching a borrowed view leaves it running.

Selection callbacks, viewport, playhead and renderer times use committed **output seconds**. Selector `grid: { beats, downbeats }` uses **original source seconds**, remapped after edits. Snap starts off; Alt bypasses pointer snapping. [Full selector API and loading](./widgets-advanced.md#selector-api) cover committed revisions and custom structural owners.

<a id="interaction"></a>
<a id="selector-api"></a>
<a id="loading-feedback"></a>
<a id="displaying-committed-edits"></a>

[Selector API, loading and revisions](./widgets-advanced.md#selector-api) describe the full handle and source/output mapping.

## Plain player controls

Use a [FilePlayer](./core-playback.md#fileplayer) for a long track or stream; a control bar does not decode a waveform. Given an existing player:

```typescript prelude=player:FilePlayer
import { fromFilePlayer, mountPlayer } from "@audiorective/widgets/player";

const controls = mountPlayer(root, { player: fromFilePlayer(player) });
// controls.dispose() removes only this view; the caller still owns player.
```

Adapters support `FilePlayer`, `WavePlayer` and `BufferPlayer`; a Workspace's `player` fits directly. The view shows only available seek/volume controls. Unknown duration displays `--:--` and disables seek until a positive finite duration arrives. A scrub freezes the shown position, seeks once on release and cancels when seeking becomes unavailable. Play failures requested by the view appear as a notice, including autoplay blocks; requests elsewhere report to their own caller. `AbortError` is ignored. [Adapters and custom player renderers](./widgets-advanced.md#plain-player-adapters) describe the structural contract and actions.

<a id="pick-an-adapter"></a>
<a id="interaction-and-renderer"></a>

[Adapter and renderer contracts](./widgets-advanced.md#plain-player-adapters) include unknown duration, scrub actions and notices.

## Parameter controls and metering

Bind a slider, fader or knob directly to a numeric `.value`. `mountParameter(root, { param, orientation, scale, min, max, step, label, format })` follows tracked changes and uses parameter metadata when options are omitted. `orientation` is `horizontal`, `vertical` or `rotary`; `scale` defaults to the param's own (`new Param({ min: 20, max: 20000, scale: "log" })` gives a log control with no option), and an explicit `scale` wins; log scale needs a positive minimum. Home/End set endpoints; arrows adjust; drag a knob vertically and use Shift for finer movement. For an app-owned command, a structural `value` getter reads the tracked owner and its setter invokes the command.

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

Use the callback for an existing dBFS peak such as Channel's `cells.level`; `-Infinity` means silence. The view samples the callback once per animation frame; it need not read tracked state and creates no analyser or synthetic samples. `NaN` displays silence; `+Infinity` displays full scale with overload. `getLevel()` returns **linear amplitude** `{ peak, rms }`; `rms` is `null` when the source supplies only a scalar peak.

When the app already has genuine PCM to analyse, pass a PCM source:

```typescript prelude=analyser:AnalyserNode
import { mountLevelMeter } from "@audiorective/widgets";

const pcm = mountLevelMeter(meters, {
  source: {
    sampleCount: analyser.fftSize,
    read: (samples) => analyser.getFloatTimeDomainData(samples),
  },
});
```

`sampleCount` defaults to 2048. PCM snapshots measure mono sample peak and RMS, including values above full scale. The caller owns the analyser and route. `dispose()` stops the view's sampling loop and leaves the audio owner alive.

## Mixer controls

`mountMixer` binds volume and pan to a `Readable<MixerState>`, then sends `Partial<MixerStripSettings>` to `editTrack`. Omit `muted` or `solo` when that control is unsupported; the widget creates neither solo logic nor routing. Master needs both `state.masterVolume` and `editMaster`. Track/master volume spans 0..1.5, pan -1..1.

Project arrays can be projected without a mirrored writable store:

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

`MixerStripSettings` is `{ volume, pan, muted?, solo? }`; `MixerStrip` adds stable `id` and `name`; `MixerState` has `tracks` and optional `masterVolume`. `meter(id)` receives a track ID, or `null` for a mounted master, and returns `{ source, dispose? }`. The source is the same per-animation-frame dBFS callback or genuine PCM reader accepted by `mountLevelMeter`. Optional caller cleanup runs when that meter is removed. Rows and controls keep their identity across owner updates and reorder. `onSelect`, tracked `selected`, labels and `appendControls` support app-specific controls; [markup and extension lifetime](./widgets-advanced.md#mixer-markup-and-extension-controls) list the public styling hooks.

## Automation lane

`mountAutomationLane` edits caller-owned curve snapshots. Give `points` an object with a tracked readonly `.value`; an `AutomationCurve` fits directly. `duration` is a tracked getter. The lane keeps its mounted controls synchronized, with local previews until one `onCommit` per finished gesture. Duration must be positive and finite at mount. A later invalid duration cancels previews, clears the graph and disables inputs without throwing or committing; a valid duration restores the same controls with current owner points. Escape cancels an active drag. In an idle numeric field it restores the owner value and lets the event continue, including native dialog dismissal.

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

**Range and axis.** `minValue` (default 0) and `maxValue` are the lane's inclusive bounds in the parameter's own units, so pan is `minValue: -1, maxValue: 1` and a filter cutoff `minValue: 20, maxValue: 20000`; points, the value field and `onCommit` use those units with no offset maths. `scale: "log"` spaces values by ratio so every octave of a cutoff gets the same height (it needs `minValue` above 0); the default `"linear"` spaces them evenly. A value picked by pointer is rounded to hundredths on a linear axis and to four significant digits on a log axis, and `defaultValue` is clamped into the range. `createAutomationOverlay` takes the same `minValue` and `scale`; Arrow Up and Down move an overlay point by 5% of the axis.

**Shape of a new point.** A point added by clicking the graph, by the overlay's double-click, by the add button, or the zero anchor the first click creates, has the shape `newPointShape`: `"linear"` by default (a ramp to the next point) or `"hold"` (a step that holds until the next point). It never copies the neighbouring point's shape. A point added after every existing point also gives the old last point the `newPointShape`, because the `hold` an owner such as the DAW project stores on a curve's last point only marks its end (with `newPointShape: "hold"` nothing changes). Other existing points keep their shape; the lane's shape picker and the overlay's Enter key change it.

`timeUnit` is `seconds` by default or `beats`; time fields, labels and picker use that unit. The widget performs no beat/second conversion. Click to add or drag to move a point; the picker allows exact time/value, linear/hold and deletion. The first pointer edit after zero anchors the default at zero. Segments that bend: a diamond marks the middle of every linear segment between points that differ; drag it up or down (or Alt-drag anywhere on the segment) to set the leaving point's `curve`, double-click it to straighten, and use the Bend input (-1 to 1; `labels.bend`) from the keyboard. A bend is one `onCommit`, like a move; moving a point keeps its curve, and a hold point has none. Escape, pointer cancellation, capture loss, external point replacement or disposal discard stale previews without a commit. External updates retain control DOM and focus. Owner updates flow through `.value`; the handle only needs `dispose()`. `AutomationCurve` requires a nonempty curve: deleting its final point is an owner validation error. Report the rejection or apply your own owner policy. Generic array owners may accept an empty list. A refused or throwing command restores the source values without replacing controls.

For Project arrays, pass `points: readonlyCell(() => { void project.cells.revision.value; return currentTrack().volumeAutomation; })` and commit with `project.setVolumeAutomation(trackId, next)`. Read the latest track rather than a captured array. A running Workspace applies light Project edits automatically; [DAW](./daw.md) covers flush/error handling.

## Automation overlay

`view.attach(createAutomationOverlay({ points, fromView, toView, defaultValue, maxValue, onCommit }))` uses the same readonly-value source over a waveform or other time view. Supply inverse conversions between the view's time unit and the owner's curve time; pass the **original curve**, not preconverted points. Optional readable `disabled` gates editing. Double-click adds; drag/arrows move; Enter toggles linear/hold; Delete removes. A diamond in the middle of every linear segment between points that differ bends it: drag up or down, double-click or Enter/Delete/Backspace to straighten, Arrow Up/Down on the diamond (or Shift+Arrow Up/Down on the point the segment leaves) to bend by 5% of the axis; each is one commit, and the diamond is focusable (`role="slider"`, -1 to 1). Optional `snap` receives view time, with Alt bypass. Finished gestures commit once; cancellation and external replacement leave authored data intact and preserve mounted identity. See [one curve in two views](./widgets-advanced.md#one-curve-in-two-time-views) for mapping and competing tools.

## Clip envelope editor

`mountClipEnvelopeEditor(root, { duration: () => currentClip().duration, envelope, onChange })` edits linear `{ gain, fadeIn, fadeOut }` in clip-local seconds. Use a tracked readonlyCell projection for a Project envelope and commit through `project.setAudioClipEnvelope(clipId, next)`. Tracked duration changes update fade limits in place; combined fades are limited to the current duration. External envelope changes refresh the same fields. `labels` localizes them; `dispose()` removes only the editor's observer and DOM. The Project's ClipEnvelope shape fits directly.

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

The caller retains its Project and history.

## Sample browser

`mountSampleBrowser(root, { library, choose, onError, labels? })` accepts a [SampleLibrary](./samples.md#sample-library) directly. The structural library reads `state` (`rows`, `previewId`, `previewPlaying`) and supplies `preview`, `stopPreview`, `remove`. The app owns file input and placement. In `choose(id)`, acquire the buffer, retain or copy it to the destination, then release the lease. Disposing the browser leaves the borrowed library and preview alive.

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

`mountStepGrid(root, { sequencer, formatStep?, labels?, laneLabel? })` accepts a [StepSequencer](./sequencer.md) directly, or the structural `StepGridSequencer` lane contract. It edits lane headers and per-step velocity, offset, length, repeat, pitch, chance and custom params; Fold hides inactive lanes. Define all custom parameter IDs before mounting: lane rows can change live, but the custom parameter tab set stays fixed for that view. Arrow keys navigate; Enter/Space toggle; Up/Down edit, PageUp/PageDown use coarse steps. All step indices passed to `formatStep(label, step)` and plugin helpers are **zero-based**: use `${label} step ${step + 1}` for visible numbering. Removing the view leaves its sequencer alive. A value drag (velocity, offset and the other tabs) calls the optional `sequencer.beginGesture()` when it starts and `commit()` on release or `cancel()` on a cancelled pointer, so a model that records history can make the drag one entry; a sequencer without it receives each write of the drag.

To edit a MIDI clip's notes (a drum pattern saved in a project) instead of a sequencer, mount `stepGridModel(clip.midi, { lanes: { hat: 42, snare: 38, kick: 36 }, edit })`: see [Step grid over a MIDI clip](./widgets-advanced.md#step-grid-over-a-midi-clip).

For a per-step helper, attach a `StepGridPlugin` with `context.onCell(cell => ...)`. Each cell supplies its tracked `step`, `laneId`, zero-based `stepIndex`, a dedicated positioned `root`, and scoped `listen`/`onCleanup`. Geometry and cleanup follow the cell automatically. Read step fields inside a core effect and register its disposer with `cell.onCleanup`; write authored changes through `cell.step`. [Step grid plugins](./widgets-advanced.md#step-grid-plugins) show the attachment and full keyboard, theme and structural contracts.

`mountPadGrid(root, { pads, press })` calls `press(id)` for pointer or focused keyboard input. Return a release callback for that specific press when the sound is gated; return nothing for a one-shot. Releases run on key/pointer release, focus loss and destruction. The app owns mapping and sound.

<a id="step-grid-plugins"></a>

[Per-cell and toolbar plugins](./widgets-advanced.md#step-grid-plugins) use scoped public attachment contexts.

## Bar ruler

`mountBarRuler(root, { tempoMap, signature?, pixelsPerSecond, duration, viewport?, playhead?, onSeek? })` (from `@audiorective/widgets/arrangement`) draws a bar line and number per bar with beat ticks when zoomed in, for a project with tempo changes. `tempoMap` is anything with `beatToSeconds` and `secondsToBeat`, or a getter for it: `tempoMap: () => project.tempoMap, signature: () => project.signature`. The ruler element is `duration() * pixelsPerSecond()` wide; put it at the top of the scrolling arrangement and pass that scroller as `viewport` so only the visible bars are drawn. Labels thin out by powers of two as you zoom out; every tracked source redraws it. `playhead: () => seconds | null` shows a line, and `onSeek(seconds)` fires for a click (not a drag), so it coexists with `attachTimeRangeGesture` on the same element. `handle.element` is what `attachTimelineZoom` takes as `ruler()`. Theme with `--ar-ruler-color`, `--ar-ruler-line`, `--ar-ruler-bar-line`, `--ar-ruler-beat-line`, `--ar-ruler-background`, `--ar-ruler-playhead`, `--ar-ruler-height`; the defaults follow the page's text colour, so light and dark themes work unchanged. Details: [Bar ruler](./widgets-advanced.md#bar-ruler).

## Clip Grid

`mountClipGrid(root, { launcher, launch?, cancel?, labels? })` renders buttons for an app-owned scene layout over an `@audiorective/launcher` `ClipLauncher` (or `workspace.cells.session.value`), read through its cells and driven through its commands. Use `setLayout({ tracks, scenes })` (a scene with `index` launches the launcher's scene `index`, so its `emptySlots` rule applies; without it the row launches exactly its `clips`) when the grid changes: `tracks` are `{ track, label }` and each scene is `{ label, clips: [{ track, clip, label }] }` with at most one clip per track, where `track` and `clip` are the launcher's `Track` and `Clip` objects. The widget exposes `data-clip-state` as `idle`, `queued` or `active` for theming and keeps button state in sync with the launcher's `playing` and `queued` cells. The quantize of every launch is `launcher.quantize`, which the app owns. Clip slots may be `null`; omit empty slots from each scene's layout instead of passing `null` as a `ClipGridClip`:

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

**Scope.** The grid is a plain table of buttons: a scene button per row (`launcher.launchScene(clips)`), a button per clip (`clip.launch()`), Cancel for all queued launches (`launcher.cancelQueued()`), a return-all button (`launcher.stopAll()`) and a `↩` per track (`track.stop()`). `data-clip-state` is its only visual state. It has no playback progress, per-clip colours, one-shot marker, gate or repeat press handling (`release()`), and no keyboard model beyond focusable buttons. For a performance grid that needs any of those, read the same launcher cells (`clip.playing`, `clip.queued`, `clip.position`, `launcher.queued`) and build the grid in your framework; the launcher is the contract, not the widget.

`launch(command)` wraps every command a button issues (an app can start playback first); `cancel()` replaces the Cancel button's `launcher.cancelQueued()`. The widget's `dispose()` removes its own DOM and subscription. See the [DAW example](./daw-session.md#clip-launcher) for wiring.

## Spectrum and EQ editor

`mountSpectrum(root, { sampleRate, fftSize, read })` projects borrowed FFT dB values onto a log-frequency axis. A Web Audio analyser can supply the values through `read: (bins) => analyser.getFloatFrequencyData(bins)`. The reader receives `fftSize / 2` entries. The widget releases its animation frame on destruction. The caller owns the analyser and its audio connection.

`mountEqEditor(root, { bands, readResponse })` edits borrowed numeric controls. Each band has a stable ID, label and reactive `frequency`, with optional `gain` and `q` controls. Pass a response function that fills **linear magnitudes** at the supplied frequencies. Drag or use Left and Right to change frequency. Gain-enabled bands also use vertical movement and Up or Down. Page Up, Page Down and the wheel adjust Q when supplied. The widget can run against standalone Params and generated analysis data, or it can borrow feedback from [the DAW runtime](./daw-mixing.md#effects).

## Warp markers

`view.attach(createWarpMarkers({ anchors, sampleRate, sourceFrames, sourceFrameAt, onCommit, disabled? }))` edits borrowed source/output frame pairs on a seconds view. The public `WaveStretchAnchor` is the player's type. Pass the existing `ReadonlyCell<readonly WaveStretchAnchor[]>` as `anchors`, or project an owner array with `readonlyCell(() => currentAnchors())`. Supply output-seconds-to-source-frame mapping and commit through the owner; the app performs audio processing and owns undo. [Warp editing](./widgets-advanced.md#warp-markers) covers gestures and composition.

## Use the waveform without audio

`mountWaveform(root, { data, playhead?, label?, renderer? })` accepts precomputed peaks or an existing AudioBuffer and creates no audio graph. `setData` replaces data; `setPlayhead` follows an external player. The handle has the same viewport, zoom, amplitude and scroll operations exposed by the selector. [Waveform and selection APIs](./widgets-advanced.md#waveform-api) cover data shapes and metadata selection. For MIDI views use [MIDI and Piano Roll](./midi.md); piano-roll times are beats.

<a id="waveform-api"></a>
<a id="selection-plugin-api"></a>
<a id="replace-waveform-drawing"></a>
<a id="piano-roll"></a>
<a id="write-a-visual-plugin"></a>
<a id="timeline-range-gesture"></a>

Continue with [waveform/selection](./widgets-advanced.md#waveform-api), [custom drawing](./widgets-advanced.md#replace-waveform-drawing), [piano roll](./widgets-advanced.md#piano-roll), [visual plugins](./widgets-advanced.md#write-a-visual-plugin) or [arrangement range gestures](./widgets-advanced.md#timeline-range-gesture).

## Style

Default waveform styles mount with the widget. Set `--waveform-accent` on its host; [all theme variables](./widgets-advanced.md#style) and step-grid properties are listed in advanced. Mixer ships no stylesheet and keeps its documented generic CSS hooks; [style the mixer](./widgets-advanced.md#mixer-markup-and-extension-controls) within your own container.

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
