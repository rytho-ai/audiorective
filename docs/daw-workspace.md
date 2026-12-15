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

A file written by another application may hold audio the reader does not decode itself (Ogg Vorbis, Opus, MP3, FLAC, AAC, AIFF: whatever the browser decodes). `openWorkspace` and `workspace.open` give each such file to the context's `decodeAudioData`, resample the result to the context's rate with core's `resamplePCM` as `importAudioFiles` does, and open the clips as ordinary in-memory clips, so a file plays the same imported or opened, and the offline renders (`renderMixRange`, `renderSession`, `renderStems`, `exportAudioFallbackTo`) hear it. This happens before the song starts, and a large file costs its decode time at open. A file the browser cannot decode is named in `workspace.cells.warnings`, and its clips stay in the file unchanged, silent. Saving writes every compressed file back with its original bytes and path, edited clips included. The decoded start is the browser's: an MP3 with the LAME/Xing gapless header starts exactly, and one without it plays its encoder delay (1105 samples) late, because nothing in the file says otherwise. With `openDawProject` alone (Node, no decoder) the clips still exist with their place, length and window, and their `clip.media.pending` is `true`: they can be moved, trimmed and saved, but not read or played. `Workspace.create` over such a Project cannot play them, so open the file with `openWorkspace` instead.

`workspace.addWebClapDevice(trackId, bundleUrl)` is the way to put a plug-in on a track from a bundle URL alone: it loads the bundle once to read its identity, so no descriptor field is copied by hand and none can be guessed wrong.

## File > Open in a running app

`openWorkspace` makes a **new** Workspace, so everything the page bound to the old one (mixer strips, `cells.error` and `cells.levels` subscriptions, the Loop button over `workspace.loop`, widgets over `workspace.project`) would have to be torn down and rebuilt. Use it for the first load, or when a second, separate engine should open the file (a render workspace on another context). For File > Open in an app that is already running, keep the Workspace and replace its song:

```typescript
import { Project } from "@audiorective/daw/project";
await workspace.open(bytes); // Uint8Array, Blob, File or a Project; options: { resolveBundle?, instruments?, stretch?, workletUrl?, warnings?, ownsProject? }
await workspace.open(new Project({ bpm: 120 })); // File > New: an empty or in-memory song
```

`workspace.cells` holds every observable value as a read-only cell. For a MIDI piano roll, pass `project.tempoMap.secondsToBeat(workspace.position) - clip.time` as its playhead (beats from the clip's start). `workspace.cells.warnings` is a frozen array of load notices plus file-open notices passed through `WorkspaceOptions.warnings`; it is a tracked read, never mutated in place, and each new notice replaces it.

For recorded takes, capture `const anchor = workspace.takeAnchor()` before arming `AudioRecorder`; use `workspace.takePosition(anchor, take, measuredInputLatencySeconds)` when adding the result to `Project`. For `MidiRecorder`, capture the anchor the same way before `record()`; `takePosition` returns project seconds, so convert it with `project.tempoMap.secondsToBeat(...)` before `addMidiTake`, whose position is project beats.

## Apply Project edits to the live graph

Workspace batches edits made directly to its Project and applies changes to clips, tempo, mixer settings, volume automation, routes, built-in inserts and hosted patch state. It can also add or remove a bus with no new hosted device while preserving other tracks and transport.

- Use `await workspace.flush()` when the caller must wait for application, and observe `workspace.cells.error` for application errors.
- Observe `workspace.cells.needsSync.value` when adding or removing ordinary tracks, then call `await workspace.sync()` to rebuild the graph and stop transport at the current position. Changes to the hosted device list of tracks that stay do not need it (see [Editing a running project](./daw-editing.md#editing-a-running-project)).
- `workspace.checkpoint()` waits for light edits, folds live plug-in state into `Project` and returns it. `saveWorkspace()` and `saveWorkspaceTo()` call it before encoding.

`Project.title`, `tracks`, `tempoMap`, `markers`, `masterVolume` and `clipTimeSeconds()` are tracked reads, and `project.cells.revision` counts structural commits. A MIDI clip's notes belong to its `MidiClip.midi`, so a note edit does not advance `revision`; `project.cells.content` re-runs for structural commits and for note edits, and `content.value.midi.get(clipId)` holds that clip's current `notes` and `duration`. Read it from an effect that must notice every saved change, such as a dirty flag. Commands (`duplicateClip`, `resizeClip`, `splitClip`, `snapshot`, `MidiClip.playbackEvents`) read content untracked, so calling one inside an `effect` does not subscribe it.

DAWproject stores the master volume in its main channel. The companion audio export applies it to `mix.wav`. Track stems are tapped before master gain.

## Track and master levels

`workspace.cells.levels` is a tracked cell with the post-fader peaks of the master and of each track in dBFS, and the master's loudness.

`loudness` is the BS.1770-4 loudness of the **master** (see [Live loudness](./analysis.md#live-loudness)), each field `number | null`:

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

The cell holds the instantaneous peak. Peak hold and fall-back ballistics belong to the view: `mountLevelMeter` takes this dBFS value as its `source` and draws it as given, with no hold of its own, so hold the maximum in your callback if the UI needs a hold marker.

## Page-made instruments

A MIDI track without a WebCLAP device can play a sound the page makes itself: `WorkspaceOptions.instruments` maps track IDs to core [`Sampler`](./core.md) options and plays that track's notes through its mixer channel.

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

`instruments` can also be a function of each MIDI track's `id`, `name` and `kind`, so a saved song reopens without mapping names to ids first:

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

A MIDI track can carry its own samples in the song file. `project.setTrackSampler(trackId, { zones })` gives the track a **saved sampler**: a list of zones, each with its own sample, the keys it answers to and how it plays. A song opened in a fresh `Workspace` with no `instruments` then sounds as it did when it was saved, which a `WorkspaceOptions.instruments` entry (code, not file content) cannot do.

**Who plays a MIDI track.** The first of these that exists:

| Order | Source                               | Set by                         | In the file |
| ----- | ------------------------------------ | ------------------------------ | ----------- |
| 1     | The track's first WebCLAP device     | `project.addDevice`            | yes         |
| 2     | An `instruments` entry for the track | `WorkspaceOptions.instruments` | no          |
| 3     | The track's saved sampler            | `project.setTrackSampler`      | yes         |

A track with a device ignores its saved sampler and its entry; a track with an entry ignores its saved sampler (the sampler stays in the song, silent in that Workspace). An app that passes no `instruments` behaves exactly as before.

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
}>;
```

| Member       | What it does                                                                                                                                                                                                                              |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`         | Zone ID; see `SamplerZone.id`. It names the zone in the file and in later edits.                                                                                                                                                          |
| `name`       | Display name; see `SamplerZone.name`.                                                                                                                                                                                                     |
| `audio`      | The sample, copied, so later changes to your arrays do not reach the song; see `SamplerZone.audio`. 1 or 2 equal-length `Float32Array`s of finite samples. May be left out only for a zone the track already has, which keeps its sample. |
| `rootNote`   | MIDI note at which the sample plays unshifted, integer 0-127.                                                                                                                                                                             |
| `lowNote`    | Lowest MIDI note the zone plays, integer 0-127.                                                                                                                                                                                           |
| `highNote`   | Highest MIDI note the zone plays, integer 0-127, at least `lowNote`.                                                                                                                                                                      |
| `release`    | Seconds of fade-out on release, 0 to 30.                                                                                                                                                                                                  |
| `volume`     | Zone level, 0 to 1.                                                                                                                                                                                                                       |
| `chokeGroup` | Choke group, 1 to 64 letters, digits, `-` or `_`; see `SamplerZone.chokeGroup`. Omitted for no group.                                                                                                                                     |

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

**Make a drum kit.** One zone per key, from a sample for each drum. The kit below answers to the General MIDI keys for kick, snare and closed hat, so a standard drum clip plays it:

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

Hear it with no `instruments`: `await Workspace.create(context, project)` or `openWorkspace(context, bytes)` plays the kit.

**Choke groups.** Zones that share a `chokeGroup` cut each other, as in the example below.

```ts fragment: continues the drum-kit example above, where `drums` is its track
project.setTrackSampler(drums.id, {
zones: [
{ id: "closed", lowNote: 42, highNote: 42, chokeGroup: "hat" },
{ id: "open", lowNote: 46, highNote: 46, chokeGroup: "hat" },
],
});

````

**In the file.** Each zone's audio is a 32-bit float WAV entry of the `.dawproject`, `audiorective/sampler/<track ID>/<zone ID>.wav`, and the zone's keys, `release`, `volume`, `name` and `chokeGroup` are in `audiorective/state.json` under `samplers`, so the file holds the samples once, as audio, and not as text. A saved sampler survives `saveWorkspace` and `openWorkspace` sample for sample. Opening reads each WAV; a sample that is missing or cannot be decoded is skipped and `cells.warnings` (the `warnings` of `openDawProject`) says which zone of which track, while the track's other zones still play. `project.overview()` and `read_project` list each track's zones (`id`, `name`, `lowNote`, `highNote`, `rootNote`, `release`, `volume`, `sampleRate`, `channels`, `frames`, `seconds`) and never the samples.

**Other DAWs.** The standard DAWproject elements hold no sampler: another DAW opens the track with its notes and no sound unless it has an instrument of its own for them. `portabilityReport(project)` says so in its `limitations` when any track has a saved sampler; `exportAudioFallbackTo` renders the track's sound for those who need to hear it.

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

One row shape lists the parameters of a WebCLAP plug-in and of a built-in effect, and one method changes either, so an agent or an app does not tell them apart.

```ts
const rows = workspace.deviceParameters(device.id); // { id, name, kind, min, max, default, value, step?, unit?, text? }[], tracked
const cutoff = rows.find(({ name }) => name === "filter freq")!;
project.edit("Darker", () => project.setDeviceParameter(device.id, cutoff.id, 20)); // heard at once, one Undo step, saved
const slot = effectDeviceId(track.id, "lp"); // a built-in effect is "trackId:slotId": slot IDs are unique only inside a track
project.edit("Open the filter", () => project.setDeviceParameter(slot, "frequency", 4000)); // the data setTrackEffects writes
```

- **Files.** `saveDawProject` writes the table as the `ClapPlugin`'s `Parameters`: one `RealParameter` per row with `parameterID` (the CLAP ID), `name`, `min`, `max`, `value` and `unit="linear"`, so other DAWs can read the values; the default and `step` (which `RealParameter` has no field for) go to the `audiorective/host.json` sidecar. `openDawProject` reads `RealParameter`, `IntegerParameter` and `BoolParameter` with a `parameterID` (a row it cannot read is skipped with one warning; a `RealParameter` with `unit="normalized"` is a 0..1 fraction that the Workspace maps into the plug-in's range when it loads, `linear` or no unit is the plug-in's own value, any other unit is skipped with one warning); without the sidecar a default is the value. The plug-in's own report replaces a table that does not match it when it loads. A file saved from the Workspace reopens with the same values heard. Bitwig Studio drops a `ClapPlugin` and the sidecar, so it shows none of this.

## Warnings with a code

`workspace.cells.warnings` is the list of sentences. `workspace.cells.warningEntries` is the same list as objects, so an app can show a badge, filter by severity or react to one cause without matching text:

```ts
import { WORKSPACE_WARNING_CODES, type WorkspaceWarning, type Workspace } from "@audiorective/daw/runtime";

declare const workspace: Workspace;
const entries: readonly WorkspaceWarning[] = workspace.cells.warningEntries.value;
const errors = entries.filter((entry) => entry.severity === "error"); // a device that does not sound
const missing = entries.some((entry) => entry.code === "device.no-bundle");
const when = new Date(entries[0]?.time ?? 0); // time is Date.now() of the moment the Workspace recorded it
```

Offline renders (`renderMixRange`, `renderStems`, `renderSession`) return `warnings` as plain sentences and `warningEntries` as the same list with codes, and the MCP tools `listen` and `export_stems` pass both on.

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

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toString`          | Returns a string representation of a string.                                                                                                                                                                                                                                                                                                                                                                  |
| `charAt`            | Returns the character at the specified index.                                                                                                                                                                                                                                                                                                                                                                 |
| `charCodeAt`        | Returns the Unicode value of the character at the specified location.                                                                                                                                                                                                                                                                                                                                         |
| `concat`            | Returns a string that contains the concatenation of two or more strings.                                                                                                                                                                                                                                                                                                                                      |
| `indexOf`           | Returns the position of the first occurrence of a substring.                                                                                                                                                                                                                                                                                                                                                  |
| `lastIndexOf`       | Returns the last occurrence of a substring in the string.                                                                                                                                                                                                                                                                                                                                                     |
| `localeCompare`     | Determines whether two strings are equivalent in the current locale. Determines whether two strings are equivalent in the current or specified locale.                                                                                                                                                                                                                                                        |
| `match`             | Matches a string with a regular expression, and returns an array containing the results of that search. Matches a string or an object that supports being matched against, and returns an array containing the results of that search, or null if no matches are found.                                                                                                                                       |
| `replace`           | Replaces text in a string, using a regular expression or search string. Passes a string and {@linkcode replaceValue} to the `[Symbol.replace]` method on {@linkcode searchValue}. This method is expected to implement its own replacement algorithm. Replaces text in a string, using an object that supports replacement within a string.                                                                   |
| `search`            | Finds the first substring match in a regular expression search.                                                                                                                                                                                                                                                                                                                                               |
| `slice`             | Returns a section of a string.                                                                                                                                                                                                                                                                                                                                                                                |
| `split`             | Split a string into substrings using the specified separator and return them as an array.                                                                                                                                                                                                                                                                                                                     |
| `substring`         | Returns the substring at the specified location within a String object.                                                                                                                                                                                                                                                                                                                                       |
| `toLowerCase`       | Converts all the alphabetic characters in a string to lowercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleLowerCase` | Converts all alphabetic characters to lowercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                                                   |
| `toUpperCase`       | Converts all the alphabetic characters in a string to uppercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleUpperCase` | Returns a string where all alphabetic characters have been converted to uppercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                 |
| `trim`              | Removes the leading and trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                    |
| `length`            | Returns the length of a String object.                                                                                                                                                                                                                                                                                                                                                                        |
| `substr`            | Gets a substring beginning at the specified location and having the specified length.                                                                                                                                                                                                                                                                                                                         |
| `valueOf`           | Returns the primitive value of the specified object.                                                                                                                                                                                                                                                                                                                                                          |
| `codePointAt`       | Returns a nonnegative integer Number less than 1114112 (0x110000) that is the code point value of the UTF-16 encoded code point starting at the string element at position pos in the String resulting from converting this object to a String. If there is no element at that position, the result is undefined. If a valid UTF-16 surrogate pair does not begin at pos, the result is the code unit at pos. |
| `includes`          | Returns true if searchString appears as a substring of the result of converting this object to a String, at one or more positions that are greater than or equal to position; otherwise, returns false.                                                                                                                                                                                                       |
| `endsWith`          | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at endPosition – length(this). Otherwise returns false.                                                                                                                                                                              |
| `normalize`         | Returns the String value result of normalizing the string into the normalization form named by form as specified in Unicode Standard Annex #15, Unicode Normalization Forms.                                                                                                                                                                                                                                  |
| `repeat`            | Returns a String value that is made from count copies appended together. If count is 0, the empty string is returned.                                                                                                                                                                                                                                                                                         |
| `startsWith`        | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at position. Otherwise returns false.                                                                                                                                                                                                |
| `anchor`            | Returns an `<a>` HTML anchor element and sets the name attribute to the text value                                                                                                                                                                                                                                                                                                                            |
| `big`               | Returns a `<big>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `blink`             | Returns a `<blink>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `bold`              | Returns a `<b>` HTML element                                                                                                                                                                                                                                                                                                                                                                                  |
| `fixed`             | Returns a `<tt>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `fontcolor`         | Returns a `<font>` HTML element and sets the color attribute value                                                                                                                                                                                                                                                                                                                                            |
| `fontsize`          | Returns a `<font>` HTML element and sets the size attribute value                                                                                                                                                                                                                                                                                                                                             |
| `italics`           | Returns an `<i>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `link`              | Returns an `<a>` HTML element and sets the href attribute value                                                                                                                                                                                                                                                                                                                                               |
| `small`             | Returns a `<small>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `strike`            | Returns a `<strike>` HTML element                                                                                                                                                                                                                                                                                                                                                                             |
| `sub`               | Returns a `<sub>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `sup`               | Returns a `<sup>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `padStart`          | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the start (left) of the current string.                                                                                                                                                                                                                      |
| `padEnd`            | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the end (right) of the current string.                                                                                                                                                                                                                       |
| `trimEnd`           | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `trimStart`         | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimLeft`          | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimRight`         | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `matchAll`          | Matches a string with a regular expression, and returns an iterable of matches containing the results of that search.                                                                                                                                                                                                                                                                                         |
| `replaceAll`        | Replace all instances of a substring in a string, using a regular expression or search string.                                                                                                                                                                                                                                                                                                                |
| `at`                | Returns a new String consisting of the single UTF-16 code unit located at the specified index.                                                                                                                                                                                                                                                                                                                |
| `__@iterator@2873`  | Iterator                                                                                                                                                                                                                                                                                                                                                                                                      |

How serious a warning is; fixed per code.

```typescript fragment: generated from the declarations
type WorkspaceWarningSeverity = (typeof WORKSPACE_WARNING_CODES)[WorkspaceWarningCode];
```

| Member              | What it does                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toString`          | Returns a string representation of a string.                                                                                                                                                                                                                                                                                                                                                                  |
| `charAt`            | Returns the character at the specified index.                                                                                                                                                                                                                                                                                                                                                                 |
| `charCodeAt`        | Returns the Unicode value of the character at the specified location.                                                                                                                                                                                                                                                                                                                                         |
| `concat`            | Returns a string that contains the concatenation of two or more strings.                                                                                                                                                                                                                                                                                                                                      |
| `indexOf`           | Returns the position of the first occurrence of a substring.                                                                                                                                                                                                                                                                                                                                                  |
| `lastIndexOf`       | Returns the last occurrence of a substring in the string.                                                                                                                                                                                                                                                                                                                                                     |
| `localeCompare`     | Determines whether two strings are equivalent in the current locale. Determines whether two strings are equivalent in the current or specified locale.                                                                                                                                                                                                                                                        |
| `match`             | Matches a string with a regular expression, and returns an array containing the results of that search. Matches a string or an object that supports being matched against, and returns an array containing the results of that search, or null if no matches are found.                                                                                                                                       |
| `replace`           | Replaces text in a string, using a regular expression or search string. Passes a string and {@linkcode replaceValue} to the `[Symbol.replace]` method on {@linkcode searchValue}. This method is expected to implement its own replacement algorithm. Replaces text in a string, using an object that supports replacement within a string.                                                                   |
| `search`            | Finds the first substring match in a regular expression search.                                                                                                                                                                                                                                                                                                                                               |
| `slice`             | Returns a section of a string.                                                                                                                                                                                                                                                                                                                                                                                |
| `split`             | Split a string into substrings using the specified separator and return them as an array.                                                                                                                                                                                                                                                                                                                     |
| `substring`         | Returns the substring at the specified location within a String object.                                                                                                                                                                                                                                                                                                                                       |
| `toLowerCase`       | Converts all the alphabetic characters in a string to lowercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleLowerCase` | Converts all alphabetic characters to lowercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                                                   |
| `toUpperCase`       | Converts all the alphabetic characters in a string to uppercase.                                                                                                                                                                                                                                                                                                                                              |
| `toLocaleUpperCase` | Returns a string where all alphabetic characters have been converted to uppercase, taking into account the host environment's current locale.                                                                                                                                                                                                                                                                 |
| `trim`              | Removes the leading and trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                    |
| `length`            | Returns the length of a String object.                                                                                                                                                                                                                                                                                                                                                                        |
| `substr`            | Gets a substring beginning at the specified location and having the specified length.                                                                                                                                                                                                                                                                                                                         |
| `valueOf`           | Returns the primitive value of the specified object.                                                                                                                                                                                                                                                                                                                                                          |
| `codePointAt`       | Returns a nonnegative integer Number less than 1114112 (0x110000) that is the code point value of the UTF-16 encoded code point starting at the string element at position pos in the String resulting from converting this object to a String. If there is no element at that position, the result is undefined. If a valid UTF-16 surrogate pair does not begin at pos, the result is the code unit at pos. |
| `includes`          | Returns true if searchString appears as a substring of the result of converting this object to a String, at one or more positions that are greater than or equal to position; otherwise, returns false.                                                                                                                                                                                                       |
| `endsWith`          | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at endPosition – length(this). Otherwise returns false.                                                                                                                                                                              |
| `normalize`         | Returns the String value result of normalizing the string into the normalization form named by form as specified in Unicode Standard Annex #15, Unicode Normalization Forms.                                                                                                                                                                                                                                  |
| `repeat`            | Returns a String value that is made from count copies appended together. If count is 0, the empty string is returned.                                                                                                                                                                                                                                                                                         |
| `startsWith`        | Returns true if the sequence of elements of searchString converted to a String is the same as the corresponding elements of this object (converted to a String) starting at position. Otherwise returns false.                                                                                                                                                                                                |
| `anchor`            | Returns an `<a>` HTML anchor element and sets the name attribute to the text value                                                                                                                                                                                                                                                                                                                            |
| `big`               | Returns a `<big>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `blink`             | Returns a `<blink>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `bold`              | Returns a `<b>` HTML element                                                                                                                                                                                                                                                                                                                                                                                  |
| `fixed`             | Returns a `<tt>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `fontcolor`         | Returns a `<font>` HTML element and sets the color attribute value                                                                                                                                                                                                                                                                                                                                            |
| `fontsize`          | Returns a `<font>` HTML element and sets the size attribute value                                                                                                                                                                                                                                                                                                                                             |
| `italics`           | Returns an `<i>` HTML element                                                                                                                                                                                                                                                                                                                                                                                 |
| `link`              | Returns an `<a>` HTML element and sets the href attribute value                                                                                                                                                                                                                                                                                                                                               |
| `small`             | Returns a `<small>` HTML element                                                                                                                                                                                                                                                                                                                                                                              |
| `strike`            | Returns a `<strike>` HTML element                                                                                                                                                                                                                                                                                                                                                                             |
| `sub`               | Returns a `<sub>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `sup`               | Returns a `<sup>` HTML element                                                                                                                                                                                                                                                                                                                                                                                |
| `padStart`          | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the start (left) of the current string.                                                                                                                                                                                                                      |
| `padEnd`            | Pads the current string with a given string (possibly repeated) so that the resulting string reaches a given length. The padding is applied from the end (right) of the current string.                                                                                                                                                                                                                       |
| `trimEnd`           | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `trimStart`         | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimLeft`          | Removes the leading white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                 |
| `trimRight`         | Removes the trailing white space and line terminator characters from a string.                                                                                                                                                                                                                                                                                                                                |
| `matchAll`          | Matches a string with a regular expression, and returns an iterable of matches containing the results of that search.                                                                                                                                                                                                                                                                                         |
| `replaceAll`        | Replace all instances of a substring in a string, using a regular expression or search string.                                                                                                                                                                                                                                                                                                                |
| `at`                | Returns a new String consisting of the single UTF-16 code unit located at the specified index.                                                                                                                                                                                                                                                                                                                |
| `__@iterator@2873`  | Iterator                                                                                                                                                                                                                                                                                                                                                                                                      |

<!-- /api -->

## Mount playback controls

Pass `workspace.player` directly to `mountPlayer` for play, pause and seeking. Its seek bar follows the project duration in seconds, including clip and tempo edits. Programmatic seeks and stops update the view even while paused.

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

The same view works with `Workspace.create()` and `openWorkspace()`. Pass a `destination` in all three paths for audible output, or connect `workspace.output` to your own graph. The widget borrows the transport. Your app still decides when to stop playback at the end or loop a region.

## Runtime internals

`Workspace` is a facade over small internal modules that are not part of the `daw/runtime` surface. Project stays the only owner of persistent data, and observable state stays in `Workspace.cells`.
