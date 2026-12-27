---
title: "DAW: The Live Workspace"
---

A `Workspace` plays a `Project` in the browser: it follows every edit, hosts plug-ins and page-made instruments, and reports levels and warnings.

## Live browser workspace

```typescript
import { Project } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";
import { openWorkspace, saveWorkspace } from "@audiorective/daw";

const project = new Project({ bpm: 120 });
const track = project.addTrack("Synth", "midi");
const workspace = await Workspace.create(context, project, {
  destination: context.destination,
  workletUrl: "/assets/webclap-worklet.js",
});
// Reads the CLAP ID, name, vendor and version from the bundle and adds the device as one Undo step; playback keeps running.
const device = await workspace.addWebClapDevice(track.id, "/plugin/oxo-synth2.wclap");
const iframe = document.querySelector<HTMLIFrameElement>("#plugin-editor")!;
const host = workspace.host(device.id); // lookup by device ID, not track ID
const detachEditor = host?.hasEditor ? await host.mountEditor(iframe) : undefined;
await workspace.play();
workspace.seek(1.5);
project.setTrackVolume(track.id, 0.7);
project.setVolumeAutomation(track.id, [
  { time: 0, value: 1, shape: "linear" },
  { time: 2, value: 0.5, shape: "hold" },
]);
await workspace.flush();
const bytes = await saveWorkspace(workspace); // checkpoints live plug-in state, then encodes
detachEditor?.();
workspace.dispose();
project.dispose(); // `create` borrows the project, so the caller disposes it

const reopened = await openWorkspace(context, bytes, {
  destination: context.destination,
  workletUrl: "/assets/webclap-worklet.js",
  resolveBundle: ({ pluginId }) => (pluginId === device.pluginId ? device.bundleUrl : undefined),
});
// Inspect reopened.cells.warnings.value and reopened.project before playing.
```

To start on an exact audio time, such as the downbeat after a count-in, pass it: `await workspace.play({ at })` with `at` in `AudioContext` seconds. The song position sounds at exactly `at` and nothing sounds before it, whatever moment the call is made, so a metronome count-in placed with `countInClicks(workspace.clock.bars, startBeat, { when: at, bpm })` ends one beat before the first note. An `at` that is earlier than the soonest start the workspace can make (now plus the lead it needs to prepare media) starts at that soonest time. From the call on, `workspace.player.isPlaying` reads `true` while the position holds until `at`; call the method a little before `at` (a few tenths of a second) so the preparation fits.

For a song built from remote recordings, [play while recordings download](./daw.md#play-while-recordings-download). Create the Workspace from the Project and let ready tracks play. If the first beat needs a particular recording, await its `media.loaded` before calling `workspace.play()`.

A file from another application may hold compressed audio. `openWorkspace` and `workspace.open` decode it before the song starts (see `openWorkspace` in the Reference). With `openDawProject` alone (Node, no decoder), such clips have `clip.media.pending` set to `true`. You can move, trim and save them but not play them, and `Workspace.create` cannot play them either, so open the file with `openWorkspace`.

To put a plug-in on a track from a bundle URL alone, use `workspace.addWebClapDevice(trackId, bundleUrl)`. It loads the bundle once to read its identity, so you copy no descriptor field by hand.

## File > Open in a running app

`openWorkspace` makes a **new** Workspace, so everything the page bound to the old one (mixer strips, `cells` subscriptions, widgets over `workspace.project`) must be rebuilt. Use it for the first load, or when a separate engine should open the file. For File > Open in a running app, keep the Workspace and replace its song:

```typescript
import { Project } from "@audiorective/daw/project";
await workspace.open(bytes); // Uint8Array, Blob, File or a Project; options: { resolveBundle?, instruments?, stretch?, workletUrl?, warnings?, ownsProject? }
await workspace.open(new Project({ bpm: 120 })); // File > New: an empty or in-memory song
```

### Stop at the end of the song

The transport keeps counting after the last clip, so tails ring out and a recording can go on. To stop there, check the position in the loop that draws the playhead:

```ts
function drawPlayhead() {
  const playing = workspace.player.isPlaying.value;
  const tail = 2; // seconds for reverbs and delays to ring out
  if (playing && !workspace.loop.cells.enabled.value && workspace.position >= workspace.duration + tail) workspace.stop();
  requestAnimationFrame(drawPlayhead);
}
drawPlayhead();
```

Playback that starts in the middle of the song starts its effects empty, as in other DAWs: the reverb of a note before that point is not heard. `renderMixRange` plays `prerollSeconds` before its range first, so an export has those tails.

To keep the song across page reloads, see [Save in the browser and reopen](./daw-files.md#save-in-the-browser-and-reopen).

`workspace.cells` holds every observable value as a read-only cell. For a MIDI piano roll, pass `project.tempoMap.secondsToBeat(workspace.position) - clip.time` as its playhead (beats from the clip's start). `workspace.cells.warnings` holds the load notices; never mutate it.

For a recorded take, call `workspace.takeAnchor()` before you arm `AudioRecorder` or call `MidiRecorder.record()`. When you add the result to `Project`, place it with `workspace.takePosition(anchor, take, measuredInputLatencySeconds)`. It returns project seconds, so for a MIDI take convert with `project.tempoMap.secondsToBeat(...)` before `addMidiTake`, which takes beats.

## Apply Project edits to the live graph

Workspace batches edits made directly to its Project and applies them to clips, tempo, mixer settings, volume automation, routes, built-in inserts and hosted patch state, and to the track list. Playback goes on.

- Use `await workspace.flush()` when the caller must wait for application (`{ loading: false }` skips plug-ins that still load), and observe `workspace.cells.error` for application errors.
- Adding, removing, undoing or redoing a track is an edit like any other, and the song plays on. A new track loads its instruments, plug-ins and effects first, then joins at the playhead with a short fade; other edits and `play()` do not wait for a plug-in that still loads. A removed one fades out. A track that brings latency (a limiter, some plug-ins) [shifts the others by it](./daw-mixing.md#latency-compensation). Changes to a track's device list apply the same way (see [Editing a running project](./daw-editing.md#editing-a-running-project)).
- A new track that cannot be built is reported in `cells.error` (`editStatus` answers `"failed"`). The rest of the edit applies, the song can be played and saved, and the track is tried again when it changes.
- `await workspace.sync()` rebuilds every track and stops playback. Call it after a `sync()` that failed (`cells.needsSync` is `true`, and edits wait until it succeeds) or to load again a plug-in that was missing.
- `workspace.checkpoint()` waits for light edits, folds live plug-in state into `Project` and returns it. `saveWorkspace()` and `saveWorkspaceTo()` call it before encoding.

To notice every saved change, such as for a dirty flag, read `project.cells.content` (see `Project.cells`).

## Track and master levels

`workspace.cells.levels` is a tracked cell with the post-fader peaks of the master and of each track in dBFS, and the master's loudness. `loudness` is the BS.1770-4 loudness of the **master** (see [Live loudness](./analysis-signal.md#live-loudness)), each field `number | null`:

```ts
import { effect } from "alien-signals";

effect(() => {
  const { integratedLUFS, momentaryLUFS, truePeakDbTP } = workspace.cells.levels.value.loudness;
  console.log(integratedLUFS, momentaryLUFS, truePeakDbTP);
});
workspace.resetLoudness(); // e.g. a Reset button on the meter
```

```ts
import { effect } from "alien-signals";
import type { ProjectTrack } from "@audiorective/daw/project";

declare const track: ProjectTrack;
declare const meter: { set(track: number, master: number): void }; // your meter view
effect(() => {
  const { master, tracks } = workspace.cells.levels.value;
  meter.set(tracks[track.id] ?? -Infinity, master);
});
```

The cell holds the instantaneous peak. `mountLevelMeter` draws its `source` as given, with no hold of its own, so hold the maximum in your callback if the UI needs a hold marker.

## Page-made instruments

A MIDI track without an instrument plug-in can play a sound the page makes itself. `WorkspaceOptions.instruments` maps track IDs to core [`Sampler`](./core.md) options, and the track's notes play through its mixer channel.

```ts
import type { SoundFactory } from "@audiorective/core";
import type { ProjectTrack } from "@audiorective/daw/project";
import { Workspace } from "@audiorective/daw/runtime";

declare const kickTrack: ProjectTrack, keysTrack: ProjectTrack;
declare const pianoBuffer: AudioBuffer;
const kick: SoundFactory = (context, hit) => {
  const osc = new OscillatorNode(context);
  osc.frequency.setValueAtTime(150, hit.when);
  osc.frequency.exponentialRampToValueAtTime(50, hit.when + 0.1);
  const gain = new GainNode(context);
  gain.gain.setValueAtTime(1, hit.when);
  gain.gain.exponentialRampToValueAtTime(0.001, hit.when + 0.3);
  osc.connect(gain);
  return { output: gain, sources: [osc], duration: 0.3 };
};
const workspace = await Workspace.create(context, project, {
  instruments: { [kickTrack.id]: { sound: kick }, [keysTrack.id]: { sound: pianoBuffer, rootNote: 60, release: 0.2 } },
});
```

`instruments` can also be a function of a MIDI track's `id`, `name` and `kind`, so a saved song reopens without mapping names to IDs:

```ts
import { openWorkspace } from "@audiorective/daw";
import type { SoundFactory } from "@audiorective/core";

declare const kick: SoundFactory;
declare const pianoBuffer: AudioBuffer;
const sounds: Record<string, { sound: SoundFactory | AudioBuffer; rootNote?: number }> = {
  Drums: { sound: kick },
  Keys: { sound: pianoBuffer, rootNote: 60 },
};
const workspace = await openWorkspace(context, bytes, { instruments: (track) => sounds[track.name] });
```

## Sampler saved in the song

A MIDI track can carry its own samples in the song file. `project.setTrackSampler(trackId, { zones })` gives the track a **saved sampler**: a list of zones, each with a sample, the keys it answers to and how it plays. A fresh `Workspace` with no `instruments` then plays the song as saved, which an `instruments` entry (code, not file content) cannot do.

**Who plays a MIDI track.** The first of these that exists:

| Order | Source                               | Set by                         | In the file |
| ----- | ------------------------------------ | ------------------------------ | ----------- |
| 1     | The track's first instrument plug-in | `project.addDevice`            | yes         |
| 2     | An `instruments` entry for the track | `WorkspaceOptions.instruments` | no          |
| 3     | The track's patch                    | `project.setTrackPatch`        | yes         |
| 4     | The track's saved sampler            | `project.setTrackSampler`      | yes         |

A source lower in the table is ignored when a higher one exists. An ignored sampler stays in the song, silent in that Workspace.

**Effect plug-ins.** A WebCLAP device whose `role` is `"effect"` plays no notes. It works on the sound of the source above it, in the order of `track.devices` and before the track's built-in effects. The Workspace learns the role from the plug-in itself when it loads and writes it into the song. `instrumentDevice(track)` returns the device that plays the notes, or `undefined` when a built-in source does.

### Sampler zones

<!-- api: daw SamplerZoneInput TrackSamplerInput -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

What `setTrackSampler` takes for one zone. Omitted fields take their defaults: `rootNote` 60 (the zone's key when `lowNote` equals `highNote`), `lowNote` 0, `highNote` 127, `release` 0.005, `volume` 1, `id` the first free `z1`, `z2`, ... An `id` that names a zone the track already has may leave `audio` out and keeps that zone's sample.

```typescript fragment: generated from the declarations
type SamplerZoneInput = Readonly<{
  id?: string;
  name?: string;
  audio?: ProjectAudio;
  rootNote?: number;
  lowNote?: number;
  highNote?: number;
  release?: number;
  volume?: number;
  chokeGroup?: string;
  loopStart?: number;
  loopEnd?: number;
  lowVelocity?: number;
  highVelocity?: number;
  tune?: number;
}>;
```

| Member         | What it does                                                                                                                                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`           | Zone ID; see `SamplerZone.id`. It names the zone in the file and in later edits.                                                                                                                                                          |
| `name`         | Display name; see `SamplerZone.name`.                                                                                                                                                                                                     |
| `audio`        | The sample, copied, so later changes to your arrays do not reach the song; see `SamplerZone.audio`. 1 or 2 equal-length `Float32Array`s of finite samples. May be left out only for a zone the track already has, which keeps its sample. |
| `rootNote`     | MIDI note at which the sample plays unshifted, integer 0-127.                                                                                                                                                                             |
| `lowNote`      | Lowest MIDI note the zone plays, integer 0-127.                                                                                                                                                                                           |
| `highNote`     | Highest MIDI note the zone plays, integer 0-127, at least `lowNote`.                                                                                                                                                                      |
| `release`      | Seconds of fade-out on release, 0 to 30.                                                                                                                                                                                                  |
| `volume`       | Zone level, 0 to 1.                                                                                                                                                                                                                       |
| `chokeGroup`   | Choke group, 1 to 64 letters, digits, `-` or `_`; see `SamplerZone.chokeGroup`. Omitted for no group.                                                                                                                                     |
| `loopStart`    | Sustain loop start in seconds into the sample, with `loopEnd`; see `SamplerZone.loopStart`. A zone that leaves both out plays once.                                                                                                       |
| `loopEnd`      | Sustain loop end in seconds into the sample, with `loopStart`; see `SamplerZone.loopStart`.                                                                                                                                               |
| `lowVelocity`  | Lowest velocity the zone answers to, 0 to 1, default 0; see `SamplerZone.lowVelocity`.                                                                                                                                                    |
| `highVelocity` | Highest velocity the zone answers to, 0 to 1, at least `lowVelocity`, default 1; see `SamplerZone.lowVelocity`.                                                                                                                           |
| `tune`         | Fine tuning in cents, -100 to 100, default 0; see `SamplerZone.tune`.                                                                                                                                                                     |

What `setTrackSampler` takes: 1 to 128 zones.

```typescript fragment: generated from the declarations
type TrackSamplerInput = Readonly<{
  zones: readonly SamplerZoneInput[];
}>;
```

| Member  | What it does                                                      |
| ------- | ----------------------------------------------------------------- |
| `zones` | The zones, 1 to 128; they replace the track's sampler as a whole. |

<!-- /api -->

```ts
import { Project } from "@audiorective/daw/project";

declare const project: Project;
declare const sampleRate: number;
declare const strings: Float32Array; // one note of a sampled instrument, played at C3

const keys = project.addTrack("Strings", "midi");
project.setTrackSampler(keys.id, {
  zones: [{ id: "strings", name: "Strings", audio: { sampleRate, channels: [strings] }, rootNote: 48, lowNote: 36, highNote: 84, release: 0.3 }],
});
```

**Make a drum kit.** Use one zone per key. This kit answers to the General MIDI keys for kick, snare and closed hat, so a standard drum clip plays it:

```ts
import { Project } from "@audiorective/daw/project";

declare const project: Project;
declare const sampleRate: number;
declare const samples: Readonly<{ kick: Float32Array; snare: Float32Array; hat: Float32Array }>;

const kit = [
  { key: 36, name: "Kick", pcm: samples.kick },
  { key: 38, name: "Snare", pcm: samples.snare },
  { key: 42, name: "Hat", pcm: samples.hat },
] as const;

const drums = project.addTrack("Drums", "midi");
project.addMidiClip(
  drums.id,
  { duration: 4, notes: [36, 42, 38, 42].map((pitch, beat) => ({ pitch, velocity: 0.9, start: beat, duration: 0.25 })) },
  0,
);
project.setTrackSampler(drums.id, {
  zones: kit.map(({ key, name, pcm }) => ({
    id: name.toLowerCase(),
    name,
    audio: { sampleRate, channels: [pcm] },
    lowNote: key,
    highNote: key, // one key, so rootNote is the key and the sample plays unshifted
  })),
});

// Louder kick, hat cut short: keep each sample by its id, change only the zone's fields.
project.setTrackSampler(drums.id, {
  zones: [
    { id: "kick", name: "Kick", lowNote: 36, highNote: 36, volume: 1 },
    { id: "snare", name: "Snare", lowNote: 38, highNote: 38, volume: 0.8 },
    { id: "hat", name: "Hat", lowNote: 42, highNote: 42, volume: 0.5, release: 0.02 },
  ],
});
```

With no `instruments`, `Workspace.create(context, project)` or `openWorkspace(context, bytes)` plays the kit.

**Choke groups.** Zones that share a `chokeGroup` cut each other:

```ts fragment: continues the drum-kit example above, where `drums` is its track
project.setTrackSampler(drums.id, {
zones: [
{ id: "closed", lowNote: 42, highNote: 42, chokeGroup: "hat" },
{ id: "open", lowNote: 46, highNote: 46, chokeGroup: "hat" },
],
});

````

**Hold a note with a sustain loop.** A sample has a finite length, so a longer note would go silent. Give the zone `loopStart` and `loopEnd` (seconds into the sample at its natural pitch; both or neither, `0 <= loopStart < loopEnd <=` the sample's length) and it plays the part before `loopStart` once, repeats the loop region for the note's whole length, then fades over `release`. The loop keeps its place at any transposition, live, in renders and in a reopened file. A choke releases a looping voice like any other. The engine does not crossfade the seam, so bake a smooth loop into the sample (a region of whole cycles, or one you crossfaded yourself):

```ts fragment: continues the sampler examples above, where `keys` is a MIDI track and `organ` one sampled note at C3
project.setTrackSampler(keys.id, {
  zones: [{ id: "organ", audio: { sampleRate, channels: [organ] }, rootNote: 48, loopStart: 0.25, loopEnd: 0.75 }],
});
```

**Choose a zone by velocity.** Give zones the same keys and different `lowVelocity` / `highVelocity` (0 to 1, ends included, defaults 0 and 1) to record a soft and a loud version of one instrument:

```ts fragment: continues the sampler examples above, where `keys` is a MIDI track, `soft` and `loud` the same note played gently and hard
project.setTrackSampler(keys.id, {
  zones: [
    { id: "soft", audio: { sampleRate, channels: [soft] }, rootNote: 60, highVelocity: 0.5 },
    { id: "loud", audio: { sampleRate, channels: [loud] }, rootNote: 60, lowVelocity: 0.5001 },
  ],
});
```

**Which zones sound.** A note sounds every zone whose key range holds its pitch and whose velocity range holds its velocity. Zones that overlap in both layer, as overlapping key ranges always have; a note that matches no zone is silent. Velocity is compared as the note sounds: MIDI carries it in 127 steps, so velocity 0.5 plays as 64/127 (0.504) in a clip, a live `playNote` and an offline render alike, and falls in a zone starting at 0.5001. A zone switches on at its boundary, with no crossfade between layers. Round robin, release samples and engine-made loop crossfades are not supported.

**In the file.** A saved sampler survives `saveWorkspace` and `openWorkspace` sample for sample. A sample that is missing or cannot be decoded is skipped on open, and `cells.warnings` names the zone and track. The track's other zones still play.

**Other DAWs.** Another DAW opens the track with its notes and no sound. `portabilityReport(project)` says so in its `limitations`, and `exportAudioFallbackTo` renders the track's sound for those who need to hear it.

## Resolve saved plug-in bundles

Bundle URLs from project files are hints: an app approves a URL through `WorkspaceOptions.resolveBundle`.

To open a file saved from a running workspace with the same plug-ins, pass `workspace.deviceOptions`.

```ts
import { openWorkspace } from "@audiorective/daw";
const workspace = await openWorkspace(context, file, {
  resolveBundle: ({ pluginId }) => (pluginId === "com.oxo.music.oxosynth2" ? "/plugin/oxo-synth2.wclap" : undefined),
});
````

## Device parameters

One row shape lists the parameters of a WebCLAP plug-in and of a built-in effect, and one method changes either.

```ts
const rows = workspace.deviceParameters(device.id); // { id, name, kind, min, max, default, value, step?, unit?, text? }[], tracked
const cutoff = rows.find(({ name }) => name === "filter freq")!;
project.edit("Darker", () => project.setDeviceParameter(device.id, cutoff.id, 20)); // heard at once, one Undo step, saved
const slot = effectDeviceId(track.id, "lp"); // a built-in effect is "trackId:slotId": slot IDs are unique only inside a track
project.edit("Open the filter", () => project.setDeviceParameter(slot, "frequency", 4000)); // the data setTrackEffects writes
```

- **Files.** A file saved from the Workspace reopens with the same values heard. How the table is stored, and what other DAWs read, is in [DAWproject support](./dawproject-support.md).

## Warnings with a code

`workspace.cells.warnings` is a list of sentences. `workspace.cells.warningEntries` is the same list as objects, so an app can filter by severity or react to one cause without matching text:

```ts
import { WORKSPACE_WARNING_CODES, type WorkspaceWarning, type Workspace } from "@audiorective/daw/runtime";

declare const workspace: Workspace;
const entries: readonly WorkspaceWarning[] = workspace.cells.warningEntries.value;
const errors = entries.filter((entry) => entry.severity === "error"); // a device that does not sound
const missing = entries.some((entry) => entry.code === "device.no-bundle");
const when = new Date(entries[0]?.time ?? 0); // time is Date.now() of the moment the Workspace recorded it
```

Offline renders (`renderMixRange`, `renderStems`, `renderSession`) return both lists too, and so do the MCP tools `listen` and `export_stems`.

### Warning codes

<!-- api: daw WORKSPACE_WARNING_CODES WorkspaceWarning WorkspaceWarningCode WorkspaceWarningSeverity -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

Every code a Workspace records, with its severity. A code names the cause, not the wording: sentences may change, codes do not, so branch on `code`. `"error"` means audio is missing or wrong (a device that does not sound), `"warning"` means the song plays but differs from what the file or the caller asked for.

```typescript fragment: generated from the declarations
WORKSPACE_WARNING_CODES: {
  readonly "device.no-bundle": "error";
  readonly "device.clap-id-mismatch": "error";
  readonly "device.load-failed": "error";
  readonly "device.state-not-stored": "warning";
  readonly "effect.insert-dry": "warning";
  readonly "generator.not-defined": "warning";
  readonly "generator.failed": "warning";
  readonly "latency.clamped": "warning";
  readonly "sidechain.source-missing": "warning";
  readonly "sidechain.input-missing": "warning";
  readonly "stretch.varispeed": "warning";
  readonly "stretch.render-failed": "warning";
  readonly "warp.stretch-unavailable": "warning";
  readonly "warp.too-long": "warning";
  readonly "warp.voices": "warning";
  readonly "warp.load-failed": "warning";
  readonly "stem.muted": "warning";
  readonly "stem.no-instrument": "warning";
  readonly "file.read": "warning";
}
```

One entry of `workspace.cells.warningEntries`. Frozen.

```typescript fragment: generated from the declarations
type WorkspaceWarning = Readonly<{
  code: WorkspaceWarningCode;
  severity: WorkspaceWarningSeverity;
  message: string;
  time: number;
}>;
```

| Member     | What it does                                                                      |
| ---------- | --------------------------------------------------------------------------------- |
| `code`     | Stable cause; see `WORKSPACE_WARNING_CODES`.                                      |
| `severity` | `"error"` when audio is missing or wrong, else `"warning"`.                       |
| `message`  | The readable sentence, the same string as the matching entry of `cells.warnings`. |
| `time`     | When the Workspace recorded it, in milliseconds since the epoch (`Date.now()`).   |

A code of `WORKSPACE_WARNING_CODES`.

```typescript fragment: generated from the declarations
type WorkspaceWarningCode = keyof typeof WORKSPACE_WARNING_CODES;
```

How serious a warning is; fixed per code.

```typescript fragment: generated from the declarations
type WorkspaceWarningSeverity = (typeof WORKSPACE_WARNING_CODES)[WorkspaceWarningCode];
```

<!-- /api -->

## Mount playback controls

Pass `workspace.player` to `mountPlayer` for play, pause and seeking. Its seek bar follows the project duration in seconds, including clip and tempo edits.

```typescript
import { openWorkspace } from "@audiorective/daw";
import { mountPlayer } from "@audiorective/widgets/player";

const options = { destination: context.destination }; // Route to speakers in this app.
const workspace = await openWorkspace(context, file, options);
const controls = mountPlayer(container, { player: workspace.player });

// On teardown or before mounting controls for another Workspace:
controls.dispose();
workspace.dispose(); // also disposes the project it opened
```

The same view works with `Workspace.create()` and `openWorkspace()`. Pass a `destination` for audible output, or connect `workspace.output` to your own graph. The widget only borrows the transport, so your app decides when to stop at the end or loop a region.
