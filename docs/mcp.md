---
title: MCP
---

`@audiorective/mcp` connects an AI agent (Claude Code, Codex) to an audiorective app running in a browser, and `@audiorective/daw/mcp` gives that agent the same project a person has open: it reads what the person selected, queries the song, applies one compound edit the person can undo in one step, listens to the result and saves. The agent never rewrites the `.dawproject` file; it reads a compact text summary and sends JSON operations.

```
 agent (Claude Code, Codex)
   │  MCP over stdio
   ▼
 server side   @audiorective/mcp          Node process the agent starts; relays tools/list and tools/call
   │  WebSocket (127.0.0.1:7777)
   ▼
 page side     @audiorective/mcp/page     connectMcpBridge(tools, url); runs in the browser, serves any list of tools
                @audiorective/daw/mcp      mcpTools(workspace): the DAW's tools, for an app that has a Workspace
```

`connectMcpBridge` serves any list of `{ name, description, inputSchema, call }`. A synth, a drum machine or a visualizer writes its own tools or serves its params with `paramTools` (see [MCP for an app without the DAW](#mcp-for-an-app-without-the-daw)); a user-patched graph gets its tools from `rackTools` in `@audiorective/rack/mcp` (see [Rack](./rack.md#agent-tools)); a DAW app gets a ready list from `mcpTools`. `@audiorective/mcp/page` is browser-safe.

## Wire it up

```ts
import { mcpTools } from "@audiorective/daw/mcp";
import { audioBlockedResult, connectMcpBridge, type McpTool } from "@audiorective/mcp/page";

declare const ctx: AudioContext; // the page's context
declare const transport: { play(): void };

const play: McpTool = {
  name: "play",
  description: "Start playback.",
  inputSchema: { type: "object", properties: {} },
  // a tool that makes sound: never hand-write a ctx.state check, audioBlockedResult(ctx) does it
  call: async () => (await audioBlockedResult(ctx)) ?? (transport.play(), { content: "playing" }),
};
const tools = [
  ...mcpTools(workspace, {
    save: (bytes, name) => download(new Blob([bytes]), name), // the page decides where a saved file goes
  }),
  play,
];
const bridge = connectMcpBridge(tools, "ws://127.0.0.1:7777", { audio: ctx }); // reconnects with backoff
// bridge.close() when the page unmounts
```

Pass `audio: ctx` so the agent can tell whether the page can sound, and return `audioBlockedResult(ctx)` from a tool that makes sound (see [Page status](#page-status)).

Run the server and register it with the agent (see `packages/mcp/README.md`). In a checkout of this repository there is no `dist` until you build it, so run `pnpm --filter @audiorective/mcp build` first (`node packages/mcp/dist/cli.js --port 7777` then starts it):

```sh
claude mcp add audiorective -- npx -y @audiorective/mcp --port 7777
# Codex, in ~/.codex/config.toml:
# [mcp_servers.audiorective]
# command = "npx"
# args = ["-y", "@audiorective/mcp", "--port", "7777"]
```

Run `audiorective-mcp --help` for the command line options. The server reads its command line strictly: an unknown flag or a stray argument prints the usage to stderr and exits with status 2.

`mcpTools(workspace, options?)` returns `readonly McpTool[]` that passes straight to `connectMcpBridge`. A `mcpTools` tool never rejects: bad input, a conflict or a failure comes back as `{ content, isError: true }`. **`McpToolResult.data` never reaches the agent**: put every number or fact the agent must see in `content`, as JSON text.

## MCP for an app without the DAW

`paramTools(params, options?)` turns a processor's params into tools, so an agent can turn any knob of a synth, an effect or a sampler built on `@audiorective/core`. It returns plain `McpTool`s; pass them to `connectMcpBridge`, next to your own tools if you have any.

```ts
import { audioBlockedResult, connectMcpBridge, paramTools, type McpTool, type ParamChange } from "@audiorective/mcp/page";

declare const ctx: AudioContext; // the page's context
declare const transport: { play(): void };

const log: { tool: string; changes: readonly ParamChange[] }[] = []; // your own history list

const play: McpTool = {
  name: "play",
  description: "Start playback.",
  inputSchema: { type: "object", properties: {} },
  // a sound-making tool: `audioBlockedResult(ctx)` is null when the context runs, else the "ask the person to click" error; never hand-write a ctx.state check
  call: async () => (await audioBlockedResult(ctx)) ?? (transport.play(), { content: "playing" }),
};

const tools = paramTools(synth.params, {
  exclude: ["volume"], // the agent can neither read nor write it, not even inside an action
  actions: {
    make_darker: {
      description: "Lower the cutoff by a third.",
      // `current` and the returned patch are typed from synth.params: here cutoff is a number (and `volume` is not there, it is excluded).
      update: (current) => ({ cutoff: Math.max(20, current.cutoff * 0.7) }),
    },
  },
  onChange: (tool, changes) => log.push({ tool, changes }), // [{ name, before, after }]: keep `before` for your own Undo
});
const bridge = connectMcpBridge([...tools, play], "ws://127.0.0.1:7777", { audio: ctx }); // `audio: ctx` is what lets `audiorective_status` report whether the page can sound
// bridge.close() when the page unmounts
```

The agent calls `audiorective_status` first (see [Page status](#page-status)). It gets:

| Tool                  | Input                              | What it does                                                                                                                                            |
| --------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `describe_params`     | none                               | Every readable param: `name`, `label`, current `value`, `min`, `max`, `step`, `unit`, `scale`, `kind` and, for a param with a fixed list, its `choices` |
| `set_params`          | `{ values: { name: value, ... } }` | Writes several params in one call, after checking the whole batch                                                                                       |
| one per `actions` key | none                               | Runs the action's `update` and writes its patch                                                                                                         |

**Validation.** `set_params` checks the whole batch before it writes any value and never clamps; the message names the allowed range or choices so the agent can retry. On a core `Param`, `min` and `max` are metadata that code can write past, so `paramTools` enforces them for the agent. An action's patch is validated the same way, so clamp inside `update`.

**Your own tools.** `paramTools` returns a plain array, so extend it with any `McpTool`:

```ts
const ping: McpTool = {
  name: "ping",
  description: "Check the page is alive.",
  inputSchema: { type: "object", properties: {} },
  call: async () => ({ content: "pong" }),
};
connectMcpBridge([...paramTools(synth.params), ping], "ws://127.0.0.1:7777");
```

Any `call` the page can answer is a tool. Start the server as in [Wire it up](#wire-it-up).

## Tools

| Tool                 | Input                                                                                                          | Returns                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `read_project`       | none                                                                                                           | TOON text of the song, the person's selection, the current `version`, playback state, undo labels and the app's operations (see [The TOON summary](#the-toon-summary))                                                                                                                                                                                                                                   |
| `find`               | `{ type: "clips", name?, trackId?, trackName?, range?, relation? }` or `{ type: "marker", name, occurrence? }` | TOON: `count` and matching clips, or one marker. Ranges are half-open beats; `occurrence` counts from 1                                                                                                                                                                                                                                                                                                  |
| `read_automation`    | `{ trackId }`, `{ clipId }` or `{ deviceId, parameterId }`, `range?`                                           | TOON: `total`, `count` and the points of one curve, in the rows the matching replace operation takes. A curve that does not exist yet comes back with `points: []` and a `note`. A `range` gives part of the curve: replace a curve only with its whole list                                                                                                                                             |
| `read_device_params` | `{ deviceId }`                                                                                                 | TOON: `deviceId`, `version`, `count` and one row per parameter of a WebCLAP device, a built-in effect (`trackId:slotId`) or a generator (`trackId::generator`). Send a row back as `{ type: "setDeviceParameter", deviceId, parameterId: row.id, value, expectedValue: row.value }`. A plug-in no Workspace has loaded yet has no rows                                                                   |
| `read_notes`         | `{ clipId, range? }`                                                                                           | TOON: the clip's `window`, `count`, `hiddenCount` and one row per note; `hidden` marks notes the window or loop does not play. `start` and `duration` are content beats, or seconds on a seconds clip. `detune` and `expression` columns appear when a listed note has them and go back to `addNotes` or `editNotes` unchanged                                                                           |
| `apply_edits`        | `{ expectedVersion, label, ops }`                                                                              | JSON receipt: `status` (`applied`, `noop`, `conflict` or `rejected`), versions, `undoLabel`, what was created, changed and removed, `deviceParameters` (the value each `setDeviceParameter` applied) and `playback` (see [Edits, conflicts and undo](#edits-conflicts-and-undo))                                                                                                                         |
| `run_operation`      | `{ name, args?, expectedVersion? }`                                                                            | JSON: `status` (`applied`, `noop`, or `read` for a read-only query), the operation's `result`, the `version`, `undoLabel`, `playback`                                                                                                                                                                                                                                                                    |
| `undo`               | none (needs `author`)                                                                                          | JSON: `status` `applied` (with `id`, the `undone` label, `changed`/`created`/`removed` and `playback`), `conflict` or `rejected` (`nothing-to-undo`). Undoes this tool set's author's newest edit and leaves other writers' edits                                                                                                                                                                        |
| `select`             | `{ trackId?, clipIds?, openClipId?, noteIds?, range?, pointer? }` (needs `author`)                             | JSON `{ status: "selected", selection }`: sets this author's own selection, validated against the project; an unknown ID is an error and nothing changes                                                                                                                                                                                                                                                 |
| `listen`             | `{ range, expectedVersion?, trackIds?, audio?, seamBeats?, prerollSeconds?, silenceDb?, minSilenceSeconds? }`  | JSON evidence (below), plus a short WAV when `audio: true` and the app allows it                                                                                                                                                                                                                                                                                                                         |
| `save_as`            | `{ name, expectedVersion? }`                                                                                   | JSON `{ status: "saved", name, bytes, version }`; an error when the app gave no `save` handler                                                                                                                                                                                                                                                                                                           |
| `export_midi`        | `{ name, expectedVersion?, ppq? }`                                                                             | JSON `{ status: "saved", name, bytes, version }`: the MIDI tracks as a Standard MIDI File (see [Exchange with other DAWs](./daw-files.md#exchange-with-other-daws)); an error when the app gave no `save` handler                                                                                                                                                                                        |
| `export_stems`       | `{ name, range?, tailSeconds?, includeMix?, expectedVersion? }`                                                | JSON `{ status: "saved", version, sampleRate, durationSeconds, files }`: each audio and MIDI track as a 24-bit WAV of equal start and length, plus the mix, each handed to `save` as `<name>-<track>.wav` and `<name>-mix.wav`; sends are in the mix only; `warnings` (when present) names each silent stem and why, and `warningEntries` repeats them as `{ code, severity, message }` rows (see below) |

`range` for `listen` is `{ startBeat, endBeat }` or `{ startSeconds, endSeconds }`.

## Clip windows

`read_project` (timeline `clips` and `slotClips`) and `find` give every clip the part of its content that plays, as the flat fields `sourceOffset`, `sourceLength`, `loopStart`, `loopEnd` and `stretchRatio` (see `mcpTools` in the Reference). A MIDI clip's values are content beats and an audio clip's are seconds of the recording. See [MIDI clip windows](./daw-arrange.md#midi-clip-windows).

## Notes beyond twelve tones, and clips in seconds

A note's `pitch` is a 12-TET integer 0-127. Give a note `detune` (cents) for anything between the semitones, and `expression` (`{ pitch?, gain? }` curves) for a glide or a swell. `addNotes` and `editNotes` take both (`editNotes`: `detune: 0` clears the detune and `expression: null` the curves), `read_notes` shows them, and an `expression` read from a row goes back unchanged. A rejected field names the rule. The ranges are in [Notes beyond twelve tones](./daw-arrange.md#notes-beyond-twelve-tones).

`addMidiClip` with `timeBase: "seconds"` makes a clip positioned (`atSeconds`) and measured in project seconds, so it does not move when `setTempoChanges` changes the tempo. `read_project`, `find` and `read_notes` show `timeBase`. Moving, resizing, splitting, duplicating and the range edits work on it as on any clip; looping, linking and Session slots are rejected with an error that says why (see [MIDI clips in seconds](./daw-arrange.md#midi-clips-in-seconds)).

## Edit operations

Every edit the core supports is an `apply_edits` operation; what lives outside the core stays an app-registered operation (`defineOperation`, run with `run_operation`). The operations run in order inside one atomic, versioned, single-Undo-step `project.applyEdits`, and `type` is the `Project` or `ProjectSession` method name. A field marked `?` is optional.

| `type`                       | Fields                                                                                                              |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `copyRange`                  | `range`, `atBeat`, `placement`, `as`                                                                                |
| `moveClip`                   | `clip`, `trackId?`, `position`                                                                                      |
| `resizeClip`                 | `clip`, `start?`, `end?`                                                                                            |
| `setClipSourceRange`         | `clip`, `start`, `end`                                                                                              |
| `setClipName`                | `clip`, `name`                                                                                                      |
| `splitClip`                  | `clip`, `atBeat?`, `atSeconds?`, `as?`                                                                              |
| `duplicateClip`              | `clip`, `atBeat?`, `atSeconds?`, `trackId?`, `linked?`, `as?`                                                       |
| `removeClip`                 | `clip`                                                                                                              |
| `setClipLoop`                | `clip`, `loop`                                                                                                      |
| `addMidiClip`                | `trackId`, `atBeat?`, `atSeconds?`, `timeBase?`, `duration`, `notes?`, `sourceOffset?`, `name?`, `linkedTo?`, `as?` |
| `setAudioClipEnvelope`       | `clip`, `gain?`, `fadeIn?`, `fadeOut?`                                                                              |
| `setAudioClipGainAutomation` | `clip`, `points`                                                                                                    |
| `setVolumeAutomation`        | `trackId`, `points`                                                                                                 |
| `setParameterAutomation`     | `deviceId`, `parameterId`, `points`                                                                                 |
| `setControllerLane`          | `trackId`, `expression`, `channel`, `controller?`, `points`                                                         |
| `addNotes`                   | `clip`, `notes`                                                                                                     |
| `removeNotes`                | `clip`, `noteIds`                                                                                                   |
| `editNotes`                  | `clip`, `notes`                                                                                                     |
| `rippleDelete`               | `range`, `crossfade?`                                                                                               |
| `makeClipUnique`             | `clip`                                                                                                              |
| `addTrack`                   | `name`, `kind`, `volume?`, `muted?`, `solo?`, `pan?`, `busRole?`, `color?`, `as?`                                   |
| `removeTrack`                | `trackId`                                                                                                           |
| `setTrackName`               | `trackId`, `name`                                                                                                   |
| `setTrackColor`              | `trackId`, `color`                                                                                                  |
| `moveTrack`                  | `trackId`, `index`                                                                                                  |
| `setTrackVolume`             | `trackId`, `volume`                                                                                                 |
| `setTrackMuted`              | `trackId`, `muted`                                                                                                  |
| `setTrackSolo`               | `trackId`, `solo`                                                                                                   |
| `setTrackPan`                | `trackId`, `pan`                                                                                                    |
| `setTrackRouting`            | `trackId`, `routing`                                                                                                |
| `setTrackEffects`            | `trackId`, `effects`                                                                                                |
| `setEffectSidechain`         | `trackId`, `slotId`, `jack`, `source`                                                                               |
| `setTrackGenerator`          | `trackId`, `generator`                                                                                              |
| `setTrackTuning`             | `trackId`, `tuning`                                                                                                 |
| `setTrackSampler`            | `trackId`, `sampler`                                                                                                |
| `setTrackEffectPreset`       | `trackId`, `preset`                                                                                                 |
| `setTrackMacroValue`         | `trackId`, `macroId`, `value`                                                                                       |
| `setMasterVolume`            | `volume`                                                                                                            |
| `setTuning`                  | `tuning`                                                                                                            |
| `setTitle`                   | `title`                                                                                                             |
| `setTempoChanges`            | `changes`                                                                                                           |
| `setTimeSignatureChanges`    | `changes`                                                                                                           |
| `setMarkers`                 | `markers`                                                                                                           |
| `removeDevice`               | `deviceId`                                                                                                          |
| `moveDevice`                 | `deviceId`, `index`                                                                                                 |
| `setDeviceParameter`         | `deviceId`, `parameterId`, `value`, `expectedValue?`                                                                |
| `addScene`                   | `name?`, `afterSceneId?`, `as?`                                                                                     |
| `renameScene`                | `sceneId`, `name`                                                                                                   |
| `moveScene`                  | `sceneId`, `index`                                                                                                  |
| `removeScene`                | `sceneId`                                                                                                           |
| `duplicateScene`             | `sceneId`, `afterSceneId?`, `as?`                                                                                   |
| `setMidiClip`                | `slot`, `duration`, `notes?`, `sourceOffset?`, `name?`, `as?`                                                       |
| `moveSlotClip`               | `from`, `to`                                                                                                        |
| `clearSlot`                  | `slot`                                                                                                              |
| `copyToSlot`                 | `clip`, `slot`, `linked?`, `as?`                                                                                    |
| `copyToArrangement`          | `slot`, `trackId?`, `atBeat?`, `atSeconds?`, `linked?`, `as?`                                                       |

**Clip selector.** The `clip` field of every operation above is an object, never a bare ID string. It takes exactly one of two forms: `{ clipId: "<id>" }` for an existing timeline or slot clip, or `{ fromCopy: "<as name>", trackId?, trackName?, name? }` for the clips an earlier step made with `as` (the optional fields narrow the match; they are not allowed with `clipId`). Example: `{ type: "moveClip", clip: { clipId: "c1" }, position: { atBeat: 8 } }`.

**Positions.** `atBeat` is project beats (quarter notes from the start), `atSeconds` is project seconds; an operation that takes a position takes `atBeat` or `atSeconds`, and a row giving both is accepted when they name the same moment at the tempo map as it is at that step of the request (within 1e-6 s) and rejected with a `disagree` reason otherwise. A position in beats is converted with that tempo map, so put tempo changes first in `ops`. Note `start`, `sourceOffset` and `setClipLoop` beats are content beats. Volumes, sends and gains are linear gain (0 or more, 1 is unity, no upper limit); `pan` is -1 (left) to 1 (right).

**Selecting clips, tracks and scenes.** `clip` is `{ clipId }` or `{ fromCopy: "<as name>", trackName? }`. A `trackId` or `sceneId` is an ID or `{ fromCopy: "<as name>" }`. An operation that makes something takes `as: "<name>"` (unique in the request); later steps refer to it with `fromCopy`. The receipt fields are in [Edit receipt](./daw-editing.md#edit-receipt).

**Tuning tables.** `setTuning` and `setTrackTuning` take the table `read_project` shows, for example `{ type: "setTuning", tuning: { reference: { key: 60, hz: 261.63 }, period: 1200, degrees: [0, 120, 270, 540, 670, 785, 950] } }`. A table that breaks the rules is refused as `edit-failed` with the rule in the `reason`. [Tuning tables](./daw-arrange.md#tuning-tables) has the mapping.

**Replacing operations.** `setTempoChanges`, `setTimeSignatureChanges`, `setMarkers`, `setVolumeAutomation`, `setParameterAutomation`, `setControllerLane`, `setAudioClipGainAutomation`, `setTrackEffects`, `setTrackEffectPreset` and `setTrackRouting` replace the whole list: read the current one from `read_project` first (a curve of more than 32 points shows only its count and ends there; `read_automation` returns its points). The rows `read_project` shows go back unchanged, and a list equal to the current one is a `noop`. A field an operation does not take is rejected with the allowed list.

**Device parameters.** Read a parameter with `read_device_params`, then send `{ type: "setDeviceParameter", deviceId, parameterId: id, value, expectedValue: <the value read> }`. A built-in effect's `deviceId` is `trackId:slotId` (`read_project` `effectDevices` lists them). A choice row (an effect's `enabled`, a filter's `mode`) takes its label or its index, and automation refuses it. A parameter that a macro drives is refused: set the macro. The rules are on `Project.setDeviceParameter` in the Reference.

**Playback.** Mixer, tempo, marker, clip, scene and device-order changes are light edits and reach playback (`playback.status` `applied`). Adding a track, or removing a track that has been playing, is structural: the receipt reports `playback.status: "needs-sync"` and `needsSync: true` until the page runs `workspace.sync()` (removing a track that was only just added restores the running topology and plays at once).

### Coverage: method to operation

Each public method of `Project` and `ProjectSession` either has an operation or is listed here with the reason it has none. A test enumerates the methods at run time and fails when one is missing from `EDIT_OPERATION_FOR_METHOD` or `EDIT_METHODS_NOT_OFFERED` (`packages/daw/src/project-edits.ts`), and checks that this table names every one.

| Method                               | `apply_edits` operation                                                                                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --- |
| `Project.rippleDelete`               | `rippleDelete`                                                                                                                                                                        |
| `Project.moveClip`                   | `moveClip`                                                                                                                                                                            |
| `Project.resizeClip`                 | `resizeClip`                                                                                                                                                                          |
| `Project.setClipSourceRange`         | `setClipSourceRange`                                                                                                                                                                  |
| `Project.setClipName`                | `setClipName`                                                                                                                                                                         |
| `Project.splitClip`                  | `splitClip`                                                                                                                                                                           |
| `Project.duplicateClip`              | `duplicateClip`                                                                                                                                                                       |
| `Project.removeClip`                 | `removeClip`                                                                                                                                                                          |
| `Project.setClipLoop`                | `setClipLoop`                                                                                                                                                                         |
| `Project.makeClipUnique`             | `makeClipUnique`                                                                                                                                                                      |
| `Project.addMidiClip`                | `addMidiClip`                                                                                                                                                                         |
| `Project.setAudioClipEnvelope`       | `setAudioClipEnvelope`                                                                                                                                                                |
| `Project.setAudioClipGainAutomation` | `setAudioClipGainAutomation`                                                                                                                                                          |
| `Project.setVolumeAutomation`        | `setVolumeAutomation`                                                                                                                                                                 |
| `Project.setParameterAutomation`     | `setParameterAutomation`                                                                                                                                                              |
| `Project.setControllerLane`          | `setControllerLane`                                                                                                                                                                   |
| `Project.addTrack`                   | `addTrack`                                                                                                                                                                            |
| `Project.removeTrack`                | `removeTrack`                                                                                                                                                                         |
| `Project.setTrackName`               | `setTrackName`                                                                                                                                                                        |
| `Project.setTrackColor`              | `setTrackColor`                                                                                                                                                                       |
| `Project.moveTrack`                  | `moveTrack`                                                                                                                                                                           |
| `Project.setTrackVolume`             | `setTrackVolume`                                                                                                                                                                      |
| `Project.setTrackMuted`              | `setTrackMuted`                                                                                                                                                                       |
| `Project.setTrackSolo`               | `setTrackSolo`                                                                                                                                                                        |
| `Project.setTrackPan`                | `setTrackPan`                                                                                                                                                                         |
| `Project.setTrackRouting`            | `setTrackRouting`                                                                                                                                                                     |
| `Project.setTrackEffects`            | `setTrackEffects`                                                                                                                                                                     |
| `Project.setEffectSidechain`         | `setEffectSidechain`                                                                                                                                                                  |
| `Project.setTrackGenerator`          | `setTrackGenerator`                                                                                                                                                                   |
| `Project.setTrackTuning`             | `setTrackTuning`                                                                                                                                                                      |     |
| `Project.setTrackSampler`            | `setTrackSampler`                                                                                                                                                                     |     |
| `Project.setTrackEffectPreset`       | `setTrackEffectPreset`                                                                                                                                                                |
| `Project.setTrackMacroValue`         | `setTrackMacroValue`                                                                                                                                                                  |
| `Project.setMasterVolume`            | `setMasterVolume`                                                                                                                                                                     |
| `Project.setTuning`                  | `setTuning`                                                                                                                                                                           |     |
| `Project.setTitle`                   | `setTitle`                                                                                                                                                                            |
| `Project.setTempoChanges`            | `setTempoChanges`                                                                                                                                                                     |
| `Project.setTimeSignatureChanges`    | `setTimeSignatureChanges`                                                                                                                                                             |
| `Project.setMarkers`                 | `setMarkers`                                                                                                                                                                          |
| `Project.removeDevice`               | `removeDevice`                                                                                                                                                                        |
| `Project.moveDevice`                 | `moveDevice`                                                                                                                                                                          |
| `Project.setDeviceParameter`         | `setDeviceParameter`                                                                                                                                                                  |
| `ProjectSession.addScene`            | `addScene`                                                                                                                                                                            |
| `ProjectSession.renameScene`         | `renameScene`                                                                                                                                                                         |
| `ProjectSession.moveScene`           | `moveScene`                                                                                                                                                                           |
| `ProjectSession.removeScene`         | `removeScene`                                                                                                                                                                         |
| `ProjectSession.duplicateScene`      | `duplicateScene`                                                                                                                                                                      |
| `ProjectSession.setMidiClip`         | `setMidiClip`                                                                                                                                                                         |
| `ProjectSession.moveClip`            | `moveSlotClip`                                                                                                                                                                        |
| `ProjectSession.clearSlot`           | `clearSlot`                                                                                                                                                                           |
| `ProjectSession.copyToSlot`          | `copyToSlot`                                                                                                                                                                          |
| `ProjectSession.copyToArrangement`   | `copyToArrangement`                                                                                                                                                                   |
| (no single method)                   | `copyRange`: composes `duplicateClip`, `resizeClip`, `splitClip`, `moveClip`, `setMarkers`, `setTempoChanges`, `setVolumeAutomation` and `setParameterAutomation` into one insert     |
| (no single method)                   | `addNotes`: edits the notes a clip holds (`clip.midi.edit`), not a `Project` method                                                                                                   |
| (no single method)                   | `removeNotes`: edits the notes a clip holds (`clip.midi.edit`), not a `Project` method                                                                                                |
| (no single method)                   | `editNotes`: edits the notes a clip holds (`clip.midi.edit`), not a `Project` method                                                                                                  |
| `Project.addAudioClip`               | not offered: needs PCM audio, which JSON cannot carry                                                                                                                                 |
| `Project.addAudioMediaClip`          | not offered: needs file-backed audio media, which JSON cannot carry                                                                                                                   |
| `Project.addMidiTake`                | not offered: takes a recorded `MidiTake` object from the recorder; `addMidiClip` covers JSON notes                                                                                    |
| `Project.applyAudioClipStretch`      | not offered: needs rendered PCM; the app's stretch pipeline calls it                                                                                                                  |
| `Project.addDevice`                  | not offered: needs a plug-in bundle and its state bytes                                                                                                                               |
| `Project.setTrackPatch`              | not offered: a patch is checked against the app's module catalog, which the Project does not hold; the rack's own verbs (`workspace.patchRack`) make and check each edit              |     |
| `Project.editPatch`                  | not offered: a patch edit is made and checked by the live rack (`workspace.patchRack`), which hands it here                                                                           |     |
| `Project.addTrackModulator`          | not offered: a modulator is a module of the app's catalog, which the Project does not hold; the modulators' rack (`workspace.modulationRack`) checks the type and params              |
| `Project.removeTrackModulator`       | not offered: modulators are made and checked by the live rack (`workspace.modulationRack`); the Project verb is the unchecked data path                                               |
| `Project.setTrackModulatorParam`     | not offered: a modulator's param is checked against its module type's range, which the Project does not hold; `workspace.modulationRack(trackId).setParam` checks it                  |
| `Project.editModulation`             | not offered: a modulator edit is made and checked by the live rack (`workspace.modulationRack`), which hands it here                                                                  |
| `Project.setTrackModulation`         | not offered: restores a saved song's modulation as one value; a route's modulator and jack are checked against the app's module catalog by the Workspace                              |
| `Project.addTrackModulationRoute`    | not offered: a route starts at a modulator's output jack, which only the app's module catalog can name; the Workspace reports a route it cannot wire (`workspace.modulationProblems`) |
| `Project.removeTrackModulationRoute` | not offered: routes are made against the app's module catalog; the Project verb is the unchecked data path                                                                            |
| `Project.setTrackModulationDepth`    | not offered: a live direct write of a route's depth (a knob dragged on the route); routes are made against the app's module catalog                                                   |
| `Project.setDeviceState`             | not offered: needs the plug-in's binary state                                                                                                                                         |
| `ProjectSession.setAudioClip`        | not offered: needs PCM audio, which JSON cannot carry                                                                                                                                 |
| `Project.applyEdits`                 | not offered: is the tool itself                                                                                                                                                       |
| `Project.setTrackSendGain`           | not offered: a live direct send-level write (a knob move written while `workspace.suspendAutomation` is held); `setTrackRouting` carries each send's gain                             |
| `Project.parameterAutomationTarget`  | not offered: read, the track and value range a lane would have; `read_automation` shows a lane                                                                                        |
| `Project.trackSidechains`            | not offered: read: `read_project` shows each insert's `sidechain` under `trackEffects`                                                                                                |
| `Project.sidechainSources`           | not offered: read: the tracks an input can take; `setEffectSidechain` refuses a loop with a sentence naming the tracks                                                                |
| `Project.edit`                       | not offered: groups code callbacks; `apply_edits` groups JSON operations                                                                                                              |
| `Project.undo`                       | `undo` tool, only with `author`; the person's Undo still undoes an agent's step                                                                                                       |
| `Project.redo`                       | not offered: history control, not an edit                                                                                                                                             |
| `Project.clearHistory`               | not offered: history control, not an edit                                                                                                                                             |
| `Project.extension`                  | not offered: app data owned by registered extensions; the app offers `defineOperation` operations for it                                                                              |
| `Project.snapshot`                   | not offered: makes a copy, not an edit                                                                                                                                                |
| `Project.dispose`                    | not offered: releases the Project, not an edit                                                                                                                                        |
| `Project.overview`                   | not offered: read: `read_project`                                                                                                                                                     |
| `Project.findClips`                  | not offered: read: `find`                                                                                                                                                             |
| `Project.findMarker`                 | not offered: read: `find`                                                                                                                                                             |
| `Project.extensionSummaries`         | not offered: read: `read_project`                                                                                                                                                     |
| `Project.linkedClips`                | not offered: read: `read_project` shows `linkedTo`                                                                                                                                    |
| `Project.clipRecording`              | not offered: read: audio data, not JSON                                                                                                                                               |
| `Project.clipName`                   | not offered: read: `read_project`                                                                                                                                                     |
| `Project.clipTimeSeconds`            | not offered: read: unit conversion                                                                                                                                                    |
| `ProjectSession.clipAt`              | not offered: read: `read_project` lists slot clips                                                                                                                                    |
| `ProjectSession.midiClipAt`          | not offered: read: `read_project` lists slot clips                                                                                                                                    |
| `ProjectSession.audioClipAt`         | not offered: read: `read_project` lists slot clips                                                                                                                                    |
| `ProjectSession.sceneBeats`          | not offered: read: derived from the slot clips `read_project` lists                                                                                                                   |

## The TOON summary

`read_project` returns a flat TOON view of the project, so a clip list costs one header and one row per clip. "This clip" or "the part I marked" means its `selection` block. Long curves show only their ends, and `read_automation` returns the points; the details are on `mcpTools` in the Reference.

## Edits, conflicts and undo

`apply_edits` takes the operations of `project.applyEdits` (see [Edit a project as one undoable step](./daw-editing.md#edit-a-project-as-one-undoable-step)) with the `version` the agent last read as `expectedVersion`. The undo label is `Agent: <label>`, so the person presses Undo once in the app and the whole agent edit goes.

- `applied`: the edit is in the project. The receipt waits for the running Workspace to apply it, then reports `playback: { status, inPlayback, needsSync, error }`. `inPlayback: true` means it is audible now. `needsSync: true` means a structural change (a track or device) waits for `workspace.sync()`, which the page runs when the person accepts a glitch; the agent should say so instead of claiming it plays.
- `noop`: the edit ran but left the project as it was (for example a volume already at that value); there is no undo step and the receipt says so.
- `conflict`: the person changed the project after the agent read it, or a `setDeviceParameter` carried an `expectedValue` the parameter no longer holds (the `reason` names the current value). Nothing changed and the person's edit is kept. The receipt carries `currentVersion`; the agent calls `read_project` (or `read_device_params`), re-plans and sends again.
- `rejected`: the request is invalid (`code`, `reason`, `opIndex`). Nothing changed.

**Tempo changes travel with a copy.** `copyRange` also copies the tempo changes inside the range, so the copy plays at its own tempo. Report it, for example "the copied chorus repeats its tempo change at beat 56", and do not call the copy tempo-neutral.

**`version` only counts up.** Every song edit, including the person's Undo, produces a new, higher `version`; undo never restores an older number. A mixer value the person moves directly in the app (outside an edit) is not a song edit and leaves `version` unchanged, so an agent edit that sets the same value overwrites the move without a conflict. After an undo, compare content (`read_project` again, or the receipt's `changed` ids), not version numbers, and use the new `version` as `expectedVersion`.

`run_operation` runs one of the app's named operations (the `operations` list in `read_project`, each with its `input` JSON Schema) as one Undo step labelled by the operation itself (the receipt's `undoLabel`). Fields outside the schema, a missing required field or a wrong type return an error that quotes the schema. `status: "noop"` means the project did not change (no undo step). Pass `expectedVersion` to refuse after a human edit. Without `author` an agent has no undo tool: only the person undoes. With `author` the tool set lists `undo` (see [Several writers](#several-writers)).

**App data and queries.** An app's extension data is not shown unless its `defineExtension` has a `summary`: `read_project` then lists `extensions: [{ id, summary }]`, the app's own picture of its data (for a pattern DAW, which pattern sits at which bars and which clip ids). Use it to find the app's concepts instead of guessing from clip names. An operation with `readOnly: true` in `operations` is a query: `run_operation` returns `status: "read"`, the `result` and the current `version`, makes no undo step and never needs `expectedVersion`. See [Extensions](./daw-editing.md#extensions).

## Several writers

`mcpTools(workspace, { author: "drums-agent" })` makes this tool set one named writer next to the person and other agents on the same Project. Every edit and operation it makes is recorded under that author (the `Agent: ` label prefix stays), and two tools join the `edit` category, listed only when `author` is set (an empty `author` throws):

- `undo` takes no arguments and undoes this author's newest edit even when others edited after it (`project.undo({ author })`). Their edits stay. If anything the edit touched was changed since, the result is `status: "conflict"` and nothing changes; with no edit of its own left it is `rejected` with `nothing-to-undo`. The limits of out-of-order undo are in [Several writers on one song](./daw-editing.md#several-writers-on-one-song).
- `select` sets this author's own selection (`selectionFor(project, author)`): `trackId`, `clipIds`, `openClipId`, `noteIds`, `range` and `pointer` (`{ beat, trackId? }`: where the agent is pointing on the timeline, a track lane or the ruler when `trackId` is `null` or left out; beat >= 0), each optional, with `null` or `[]` clearing a field. IDs are checked against the project before anything changes. It never changes the person's selection or the song.

`read_project` keeps the person's selection under `selection` and lists every other named writer's (with its `pointer`) under `selections`, keyed by name; the tool set's own author is left out. `historyEntries` lists the newest 20 steps with their `author`, `side` and `id`. Writers share one project in one page: nothing merges across machines or locks anything.

## Listening

`listen` renders a range of the mix offline (every track, device and effect; playback keeps going) with `renderMixRange` and returns numbers, plus a short WAV when the app allows it. `truePeakDbTP` is the BS.1770-4 true peak and can read above `peakDbFS` when the waveform peaks between samples.

```json
{
  "status": "rendered",
  "version": "…",
  "startSeconds": 4,
  "durationSeconds": 4,
  "peakDbFS": -9.1,
  "truePeakDbTP": -8.4,
  "loudnessLUFS": -22.4,
  "silentSpans": [{ "startSeconds": 6, "endSeconds": 6.5 }],
  "seams": [{ "beat": 16, "hasClick": false, "jump": 0.0021, "localJump": 0.0019 }],
  "historyTruncated": false
}
```

**One track, or a few.** `trackIds` (ids from `read_project`) makes only those tracks sound, so the agent can find which track clicks or is too loud. The numbers measure their sum, as a live solo would sound; the result echoes `trackIds`.

**Warnings with a code.** `listen` and `export_stems` return `warnings` (sentences) and `warningEntries` (`{ code, severity, message }`), from the same code table as [Warnings with a code](./daw-workspace.md#warnings-with-a-code). Read the sentence to tell the person; branch on `code`.

**Hearing it.** The default is numbers only. Pass `mcpTools(workspace, { listenAudio: { maxSeconds } })` and a call with `audio: true` also returns a short WAV of the start of the range as an MCP audio block. Audio needs the `export` permission too (see Security and permissions); otherwise the result carries numbers and an `audioNote` saying why. The limits are on `McpToolsOptions.listenAudio` in the Reference.

`peakDbFS` and `truePeakDbTP` are `null` for digital silence and `loudnessLUFS` is `null` under 400 ms. `silentSpans` are stretches at least `minSilenceSeconds` (default 0.1) below `silenceDb` (default -60), in project seconds. `seams` check the beats in `seamBeats` for clicks, such as the joins of an edit. A stale `expectedVersion` returns `status: "conflict"`.

## Bridge protocol

Frames are JSON text. The server sends, the page answers with the same `id`:

| Server to page                                  | Page to server                                                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `{ "id": 1, "method": "list" }`                 | `{ "id": 1, "result": [{ "name", "description", "inputSchema" }] }`                                             |
| `{ "id": 2, "method": "call", "name", "args" }` | `{ "id": 2, "result": { "content", "isError?", "data?" } }`                                                     |
| `{ "id": 3, "method": "status" }`               | `{ "id": 3, "result": { "v": 1, "page": { "id", "url", "title" }, "audio" } }`                                  |
| anything it cannot serve                        | `{ "id": 2, "error": "message" }`                                                                               |
|                                                 | unsolicited, no `id`: `{ "type": "status", "v": 1, "page", "audio" }` on connect and on each audio state change |

The status frame and the `status` request are additive to the `audiorective.v1` subprotocol: a page that does not send them is still served (the status tool says it is an older page that reports nothing), and a server that does not know them ignores the frame (it has no `id`). Their version is the `v` field.

`connectMcpBridge(tools, url, options?)` from `@audiorective/mcp/page` reconnects by itself. `@audiorective/mcp` accepts one page at a time.

## Page status

The agent has to know which page it drives and whether that page can make sound. The socket answers both, so no app writes it:

- **Identity.** The page sends its `url`, `title` and a random page `id` on connect. Pass `info: () => ({ url, title })` only outside a browser.
- **Audio.** Pass `audio: ctx` and the page reports the context state, and a new status on every `statechange`. A browser keeps a new context `suspended` until the person clicks the page; an agent cannot do that.
- **Status tool.** The server adds `audiorective_status` to the tool list. The agent calls it first, and again when a result looks wrong. URL and title are chosen by the page, so the agent treats them as data.
- **Tools that need sound.** Return `audioBlockedResult(ctx)` when it is not `null`: `const blocked = await audioBlockedResult(engine.ctx); if (blocked) return blocked;`.

```ts
import { audioBlockedResult, connectMcpBridge } from "@audiorective/mcp/page";

declare const ctx: AudioContext;
declare const transport: { play(): void };
const tools = [
  {
    name: "play",
    description: "Start playback.",
    inputSchema: { type: "object", properties: {} },
    call: async () => (await audioBlockedResult(ctx)) ?? (transport.play(), { content: "playing" }),
  },
];
connectMcpBridge(tools, "ws://127.0.0.1:7777", { audio: ctx });
```

**Two pages: the newest wins.** When a second page connects, the server closes the first and the bridge does not reconnect by itself. Show the person a "taken over by another page" state with a button for `bridge.connect()`, and handle it in `options.onReplaced()`.

**Listing before the page connects.** `tools/list` waits up to `--wait-ms` (default 10000) for a page, then answers with an empty list. An empty list means no page is connected yet.

## Security and permissions

The server refuses any page whose **origin** is not allowed, so another web page in the same browser cannot take the DAW page's place. A **pairing token** is optional extra protection, and the app limits what the agent may do with **permissions**.

**Origins.** The server accepts only loopback origins by default (`http://localhost:*`, `http://127.0.0.1:*`, `http://[::1]:*`). Name any other origin of your app with `--allow-origin` (repeatable) or `allowedOrigins` in `PageBridge.listen`. A rejected page sees only a failed connection, so check the server's stderr for the reason.

```sh
claude mcp add audiorective -- npx -y @audiorective/mcp --port 7777 --allow-origin https://app.example.com
```

**Pairing token (optional, off by default).** Add one when the page is served from a non-loopback origin (a LAN address or a tunnel) or the machine is shared: start the server with `--token <token>`, `AUDIORECTIVE_MCP_TOKEN=<token>` or `--token auto`, then pass the same token to the page:

```ts
declare const token: string; // for example from your bundler's environment variables
connectMcpBridge(tools, "ws://192.168.1.20:7777", { token });
```

**Permissions.** `mcpTools(workspace, { allow })` limits the tools by category. Disallowed tools are not in the tool list; a call for one anyway gets `No tool named "…". This page serves: …`.

| Category     | Tools                                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `read`       | `read_project`, `find`, `read_notes`, `read_automation`, `read_device_params`, `listen` (numbers), and an operation marked `readOnly` |
| `edit`       | `apply_edits`, and with `author` also `undo` and `select`                                                                             |
| `export`     | `save_as`, `export_midi`, `export_stems`, and the audio of `listen` (`audio: true`, when the app also passes `listenAudio`)           |
| `operations` | `run_operation` for the app's operations that change the project                                                                      |

`listen` with `audio: true` sends the song itself to the agent's model, so it returns sound only when `allow` has both `read` and `export` and the app passed `listenAudio`. The default is all four categories. `allow: ["read"]` lets the agent look and run `readOnly` operations, nothing else: `run_operation` stays listed and refuses an operation that changes the project with a plain sentence. An unknown category name throws.

| Message or result                                                                    | Cause                                                                    | Fix                                                                                |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `allowedOrigins entry "…" is not an origin. Use …`                                   | An `allowedOrigins` or `--allow-origin` value is a path, `*` or a host   | Use `scheme://host`, `scheme://host:port` or `scheme://host:*`                     |
| `The pairing token must be at least 22 characters…`                                  | `--token`, `token` or `AUDIORECTIVE_MCP_TOKEN` is too short or malformed | Use `--token auto`, or 22 or more of `A-Za-z0-9_-`                                 |
| `connectMcpBridge: token must be at least 22 characters…`                            | The page's `token` option is malformed                                   | Pass the token the server requires                                                 |
| `mcpTools: unknown permission "…" in allow. Use …`                                   | `allow` holds a name that is not a category                              | Use `read`, `edit`, `export` or `operations`                                       |
| `mcpTools: author must be a non-empty string.`                                       | `author` is empty, blank or not a string                                 | Pass a name such as `"drums-agent"`, or leave it out                               |
| `mcpTools: listenAudio.maxSeconds must be a finite number greater than 0.`           | `listenAudio.maxSeconds` is missing, zero, negative, NaN or infinite     | Pass the longest audio, in seconds, that `listen` may return                       |
| `This app does not let the agent run operation "…" because it changes the project …` | `run_operation` with `allow` lacking `operations`                        | Tell the person; the app owner adds `operations` to `allow` if the agent may do it |
| `This app does not let the agent read through operation "…" …`                       | A `readOnly` operation with `allow` lacking `read`                       | Tell the person; the app owner adds `read`                                         |
| `No tool named "…". This page serves: …`                                             | The tool is outside `allow`, or does not exist                           | Use a listed tool; ask the person if the action needs a wider `allow`              |

## Reference

### Server

<!-- api: mcp createMcpServer PageBridge AudiorectiveMcpOptions createToken STATUS_TOOL REPLACED_CODE BridgeStatus PageSnapshot PreviousPage BridgeToolInfo BridgeToolResult -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/mcp. Edit the JSDoc in packages/mcp/src, not this block. -->

An MCP server whose tools are whatever the connected page serves. It holds no DAW logic and only relays `tools/list` and `tools/call`. Connect it to a transport. `tools/list` waits up to `bridge.waitMs` for a page, then answers with an empty list; a page that is connected but fails to answer makes it fail with that message. The server declares `tools.listChanged` and sends `notifications/tools/list_changed` when a page connects or disconnects. It adds the `audiorective_status` tool (`STATUS_TOOL`) to the list, first, and hides a page tool of that name; it answers when no page is connected too. The status result is text plus `structuredContent`: `{ statusVersion, connected, current, connections, previous, changedSinceLastCheck }`, where `changedSinceLastCheck` is true when the page connection differs from the one the agent last read. `tools/call` without a page returns an error at once.

```typescript fragment: generated from the declarations
function createMcpServer(bridge: PageBridge): Server;
```

The WebSocket side: accepts one page at a time (the newest) and relays `list` and `call` frames to it. A second page closes the first with `REPLACED_CODE`. A request that is not a WebSocket upgrade (a browser tab, `curl`) gets `426 Upgrade Required` and the connection closes. The server listens on `127.0.0.1` only unless `host` says otherwise.

```typescript fragment: generated from the declarations
class PageBridge {
  readonly token: string | undefined;
  readonly waitMs: number;
  static listen(
    options?: Pick<AudiorectiveMcpOptions, "port" | "host" | "timeoutMs" | "waitMs" | "allowedOrigins" | "allowMissingOrigin" | "token" | "log">,
  ): Promise<PageBridge>;
  get port(): number;
  get connected(): boolean;
  onChange(listener: () => void): () => void;
  waitForPage(ms: number): Promise<boolean>;
  status(fresh?: boolean): Promise<BridgeStatus>;
  list(): Promise<BridgeToolInfo[]>;
  call(name: string, args: unknown): Promise<BridgeToolResult>;
  close(): Promise<void>;
}
```

| Member          | What it does                                                                                                                                                                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `token`         | The pairing token a page must offer to connect, or undefined when the server does not require one.                                                                                                                                                |
| `waitMs`        | How long `tools/list` waits for a page, in ms.                                                                                                                                                                                                    |
| `listen()`      | Starts the WebSocket server on `options.port` (default 7777) bound to `options.host` (default `127.0.0.1`); rejects when the port is taken or when `allowedOrigins` holds an entry that is not an origin or `token` is not a valid pairing token. |
| `port`          | The port the server listens on (useful when `port: 0` picked a free one).                                                                                                                                                                         |
| `connected`     | True while a page is connected.                                                                                                                                                                                                                   |
| `onChange()`    | Calls `listener` whenever a page connects or the current page disconnects. Returns an unsubscribe function.                                                                                                                                       |
| `waitForPage()` | Resolves true once a page is connected, or false after `ms`.                                                                                                                                                                                      |
| `status()`      | What is known of the current and the previous page. With `fresh`, first asks a page that speaks status for its live state (2 s at most).                                                                                                          |
| `list()`        | Asks the connected page for its tool list; rejects when no page is connected or it does not answer within `timeoutMs` ms.                                                                                                                         |
| `call()`        | Calls tool `name` on the connected page with `args`; rejects when no page is connected or it does not answer within `timeoutMs` ms.                                                                                                               |
| `close()`       | Terminates the page socket and closes the server; resolves once the server is closed.                                                                                                                                                             |

```typescript fragment: generated from the declarations
type AudiorectiveMcpOptions = {
  port?: number;
  host?: string;
  timeoutMs?: number;
  waitMs?: number;
  allowedOrigins?: readonly string[];
  allowMissingOrigin?: boolean;
  token?: string;
  log?: (line: string) => void;
};
```

| Member               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `port`               | WebSocket port the page connects to. Default 7777; 0 picks a free one (see `port`).                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `host`               | Interface to listen on. Default 127.0.0.1: only pages on this machine can connect.                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `timeoutMs`          | How long to wait for the page to answer one call, in ms. Default 120000 (renders are slow).                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `waitMs`             | How long `tools/list` waits for a page to connect before answering with an empty list, in ms. Default 10000.                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `allowedOrigins`     | Origins a page may connect from: exact origins (`https://app.example.com`) or `scheme://host:*` for any port. A handshake from any other origin gets HTTP 403 before a frame is exchanged, so a web page the person happens to have open cannot take the DAW page's place or read the agent's tool arguments. Default `DEFAULT_ALLOWED_ORIGINS`: `http`, on `localhost`, `127.0.0.1` and `[::1]`, any port. That is the safest default an app on a dev server can use without configuration; an app served from another origin names it here. |
| `allowMissingOrigin` | Accept a handshake that has no `Origin` header. Default false: browsers always send one, so a missing one means a script or tool, which the origin check cannot judge. Turn it on only for a non-browser client you started yourself.                                                                                                                                                                                                                                                                                                         |
| `token`              | An optional pairing token (defence in depth on top of the origin check). Default: none, and a page from an allowed origin connects without one. When set (22 or more characters of letters, digits, `_` and `-`; `createToken()` makes one), a page must offer it as `connectMcpBridge(tools, url, { token })`. Use it when the page is served from a non-loopback origin or the machine is shared.                                                                                                                                           |
| `log`                | Receives one line for each rejected handshake (it names the rejected origin, never the token). Default: `console.error`.                                                                                                                                                                                                                                                                                                                                                                                                                      |

A new random pairing token: 256 bits from the system's secure random source, as 43 URL-safe characters.

```typescript fragment: generated from the declarations
function createToken(): string;
```

The name of the status tool the server itself adds to the page's tool list. A page tool with the same name is hidden by it.

```typescript fragment: generated from the declarations
STATUS_TOOL = "audiorective_status";
```

The WebSocket close code the server sends to a page that a newer page replaced. `connectMcpBridge` does not reconnect on it.

```typescript fragment: generated from the declarations
REPLACED_CODE = 4000;
```

The status tool's data: the current page, how many pages have connected, and the page it replaced, if any.

```typescript fragment: generated from the declarations
type BridgeStatus = {
  connected: boolean;
  current: PageSnapshot | null;
  connections: number;
  previous: PreviousPage | null;
};
```

| Member        | What it does                                                                       |
| ------------- | ---------------------------------------------------------------------------------- |
| `connected`   | Whether a page is connected now.                                                   |
| `current`     | The current page, or null.                                                         |
| `connections` | How many page connections this server has seen (a reload or a second tab counts).  |
| `previous`    | The page that was current before this one (replaced, reloaded or closed), or null. |

What the server knows of one connected page: who it is (as the page said), when it connected and its audio state.

```typescript fragment: generated from the declarations
type PageSnapshot = {
  page: BridgePageInfo;
  reported: boolean;
  audio: BridgeAudioState;
  connectedAt: number;
};
```

| Member        | What it does                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `page`        | Page-reported identity; `reported` is false for a page that never sent a status (an older `connectMcpBridge`), and id/url/title are empty. |
| `reported`    | Whether the page has reported a status.                                                                                                    |
| `audio`       | The page's audio state; `unknown` until it reports one.                                                                                    |
| `connectedAt` | Epoch ms when this page's socket connected.                                                                                                |

A page that is no longer current, with when and why it ended.

```typescript fragment: generated from the declarations
type PreviousPage = PageSnapshot & {
  endedAt: number;
  endedBy: "replaced" | "disconnected";
};
```

| Member        | What it does                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `page`        | Page-reported identity; `reported` is false for a page that never sent a status (an older `connectMcpBridge`), and id/url/title are empty. |
| `reported`    | Whether the page has reported a status.                                                                                                    |
| `audio`       | The page's audio state; `unknown` until it reports one.                                                                                    |
| `connectedAt` | Epoch ms when this page's socket connected.                                                                                                |
| `endedAt`     | Epoch ms when it stopped being current.                                                                                                    |
| `endedBy`     | `replaced` when a newer page took over, `disconnected` when it closed.                                                                     |

One tool as the page reports it.

```typescript fragment: generated from the declarations
type BridgeToolInfo = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};
```

| Member        | What it does                                                             |
| ------------- | ------------------------------------------------------------------------ |
| `name`        | Unique tool identifier used in bridge calls; matched exactly.            |
| `description` | Human-readable usage guidance advertised to MCP clients.                 |
| `inputSchema` | JSON Schema describing accepted arguments; an object schema is expected. |

What the page returns for a call.

```typescript fragment: generated from the declarations
type BridgeToolResult = {
  content: string;
  isError?: boolean;
  audio?: {
    mimeType: string;
    base64: string;
  };
};
```

| Member    | What it does                                                     |
| --------- | ---------------------------------------------------------------- |
| `content` | Text returned to the MCP client; may encode structured data.     |
| `isError` | Whether the result represents a tool failure; defaults to false. |
| `audio`   | Optional inline audio payload; omitted for text-only results.    |

<!-- /api -->

### Page bridge

<!-- api: mcp/page connectMcpBridge McpBridgeOptions McpBridgeSocket McpAudioContext McpPageInfo McpTool McpToolResult audioBlockedResult BridgeAudioState BridgePageInfo BridgePageStatus -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/mcp. Edit the JSDoc in packages/mcp/src, not this block. -->

Serve `tools` to an agent server over a WebSocket, and keep the connection alive (it reconnects with backoff). Returns `{ close(), connect() }`: call `close()` when the page unmounts, and `connect()` to take the connection back after the server replaced this page (`onReplaced`). A `WebSocket` constructor that throws (a bad URL) is reported as `onStatus(false)` and retried like any failed connection. Frames are JSON. The page also sends `{ type: "status", v, page, audio }` on connect and when its audio state changes. The server sends `{ id, method: "list" }` and `{ id, method: "call", name, args }`; the page answers `{ id, result }` (`list`: `[{ name, description, inputSchema }]`; `call`: an `McpToolResult`) or `{ id, error: string }`.

```typescript fragment: generated from the declarations
function connectMcpBridge(
  tools: readonly McpTool[],
  url: string,
  options?: McpBridgeOptions,
): {
  close(): void;
  connect(): void;
};
```

```typescript fragment: generated from the declarations
type McpBridgeOptions = Readonly<{
  WebSocket?: new (url: string, protocols?: string[]) => McpBridgeSocket;
  reconnectMs?: number;
  maxReconnectMs?: number;
  onStatus?: (connected: boolean) => void;
  onReplaced?: () => void;
  token?: string;
  audio?: McpAudioContext | (() => McpAudioContext | undefined);
  info?: () => McpPageInfo;
}>;
```

| Member           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `WebSocket`      | Default: the global `WebSocket`.                                                                                                                                                                                                                                                                                                                                                                                                 |
| `reconnectMs`    | First reconnect delay in ms. Default 500; it doubles after each failure.                                                                                                                                                                                                                                                                                                                                                         |
| `maxReconnectMs` | Longest reconnect delay in ms. Default 10000.                                                                                                                                                                                                                                                                                                                                                                                    |
| `onStatus`       | Called with `true` when the server connects and `false` when it goes away.                                                                                                                                                                                                                                                                                                                                                       |
| `onReplaced`     | Called when the server closed this page because a newer page connected (close code 4000). The bridge then stays closed and does not reconnect, so two open pages do not take turns replacing each other; call `connect()` on the handle to take the connection back.                                                                                                                                                             |
| `token`          | The pairing token, only for a server that requires one (`--token`, `AUDIORECTIVE_MCP_TOKEN` or the `token` option; a default server needs none). It travels as a WebSocket subprotocol, not in the URL. Without the right token such a server refuses the page with HTTP 403 and the page only sees a failed connection (`onStatus(false)`, retried with backoff). Throws when it is not 22 or more letters, digits, `_` or `-`. |
| `audio`          | The page's `AudioContext`, or a function that returns it (when it is created later; return `undefined` until then). The bridge tells the server whether it is `running` or `suspended` and keeps that current, so the agent can see that the page cannot sound yet. Without it the audio state is `unknown`.                                                                                                                     |
| `info`           | Where the page's URL and title come from. Default: `location.href` and `document.title` when those globals exist. For tests and non-browser hosts.                                                                                                                                                                                                                                                                               |

What `connectMcpBridge` accepts of a WebSocket: the browser's `WebSocket` or a compatible class.

```typescript fragment: generated from the declarations
type McpBridgeSocket = {
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  send(data: string): void;
  close(): void;
};
```

| Member      | What it does                                                                      |
| ----------- | --------------------------------------------------------------------------------- |
| `onopen`    | Connection-open callback installed by the bridge; null when unset.                |
| `onmessage` | Incoming-frame callback installed by the bridge; null when unset.                 |
| `onclose`   | Connection-close callback installed by the bridge; null when unset.               |
| `onerror`   | Socket-error callback installed by the bridge; null when unset.                   |
| `send`      | Sends one JSON text frame to the agent server; may throw if the socket is closed. |
| `close`     | Closes this socket; the bridge decides whether to reconnect.                      |

What the bridge needs of an `AudioContext`: its `state`, and `statechange` events when it has them. A real `AudioContext` fits.

```typescript fragment: generated from the declarations
type McpAudioContext = {
  readonly state: string;
  addEventListener?(type: "statechange", listener: () => void): void;
  removeEventListener?(type: "statechange", listener: () => void): void;
  resume?(): Promise<void>;
};
```

| Member                | What it does                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------- |
| `state`               | `running`, `suspended`, `closed` or (Safari) `interrupted`.                                       |
| `addEventListener`    | Lets the bridge hear the state change; without it the state is read when the status is asked for. |
| `removeEventListener` | Stops listening when the bridge closes.                                                           |
| `resume`              | Used by `audioBlockedResult` to try once before it reports the audio as blocked.                  |

What `McpBridgeOptions.info` returns.

```typescript fragment: generated from the declarations
type McpPageInfo = {
  url?: string;
  title?: string;
};
```

| Member  | What it does      |
| ------- | ----------------- |
| `url`   | The page's URL.   |
| `title` | The page's title. |

One thing an agent can do in the app. Transport-neutral: the bridge, a test or plain code calls it the same way. `mcpTools` from `@audiorective/daw/mcp` returns a structurally identical type, so its tools pass straight to `connectMcpBridge`.

```typescript fragment: generated from the declarations
type McpTool = Readonly<{
  name: string;
  description: string;
  inputSchema: Readonly<Record<string, unknown>>;
  call(args: unknown): Promise<McpToolResult>;
}>;
```

| Member        | What it does                                                                                                                                   |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`        | Unique tool identifier the agent calls; matched exactly.                                                                                       |
| `description` | Plain-language purpose and argument guidance exposed to the agent.                                                                             |
| `inputSchema` | JSON Schema (type `"object"`) of the arguments.                                                                                                |
| `call`        | Should not reject: report bad arguments and failures as `{ isError: true }` results the agent can read. A rejection is sent as an error frame. |

What a tool hands back: text the agent reads, whether it failed, and optional sound.

```typescript fragment: generated from the declarations
type McpToolResult = Readonly<{
  content: string;
  isError?: boolean;
  data?: unknown;
  audio?: Readonly<{
    mimeType: string;
    base64: string;
  }>;
}>;
```

| Member    | What it does                                                                                                                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `content` | The only text the agent receives. Put every number or fact the agent must see here, as JSON text; `data` does not reach it.                                                                                 |
| `isError` | `true` when the call did nothing useful: bad input, a conflict, a rejection or a failure. `content` says why.                                                                                               |
| `data`    | The same facts as `content`, as a plain value, for in-page code that calls the tool directly (a test, a UI). Never sent to the agent: the server drops it, so a number only here is invisible to the agent. |
| `audio`   | Sound for the agent to hear, sent next to `content` as an MCP audio block.                                                                                                                                  |

The standard answer for a tool that needs sound: `null` when the context is running, otherwise an `isError` result that says the browser holds audio paused until the person clicks the page, and tells the agent to ask them. It tries `resume()` once and waits `waitMs` (default 250) first, because a page that already had a gesture resumes at once. An agent cannot make the click itself.

```typescript fragment: generated from the declarations
function audioBlockedResult(
  ctx: McpAudioContext | undefined,
  options?: {
    waitMs?: number;
  },
): Promise<{
  content: string;
  isError: true;
  data: {
    audio: BridgeAudioState;
  };
} | null>;
```

What the page's `AudioContext` is doing, as the page reports it. `unknown` means the app gave the bridge no context.

```typescript fragment: generated from the declarations
type BridgeAudioState = "running" | "suspended" | "interrupted" | "closed" | "unknown";
```

Who the page is, as the page reports it. A page chooses these strings, so the agent treats them as data.

```typescript fragment: generated from the declarations
type BridgePageInfo = {
  id: string;
  url: string;
  title: string;
};
```

| Member  | What it does                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------- |
| `id`    | Random identifier of this page's bridge, stable across its reconnects; a different id means a different page (or a reload). |
| `url`   | `location.href` of the page; empty when the page has no `location`.                                                         |
| `title` | `document.title` of the page; empty when the page has no `document`.                                                        |

The page's status: its identity and its audio state.

```typescript fragment: generated from the declarations
type BridgePageStatus = {
  v: number;
  page: BridgePageInfo;
  audio: BridgeAudioState;
};
```

| Member  | What it does                     |
| ------- | -------------------------------- |
| `v`     | Frame version, `STATUS_VERSION`. |
| `page`  | Who the page is.                 |
| `audio` | Whether the page can make sound. |

<!-- /api -->

### Param tools

<!-- api: mcp/page paramTools ParamToolsOptions ParamToolsError ParamAction ParamChange ParamLike ParamLikeCheck ParamLikeRegistry ParamValues -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/mcp. Edit the JSDoc in packages/mcp/src, not this block. -->

Tools over a processor's params, for an app that has no DAW: `describe_params` (names, labels, current values, `min`, `max`, `step`, `unit`, `scale`, `kind` and `choices`), `set_params` (`{ values: { name: value } }`) and one zero-argument tool per entry of `actions`. Pass the array to `connectMcpBridge`, next to your own `McpTool`s if you have any. `set_params` validates the whole patch before writing: an unknown or excluded name, a value of the wrong type, a number that is not finite or lies outside `min`..`max` (inclusive; an absent bound is unbounded) and a value outside `choices` are refused with an `isError` result that names the allowed range or choices. Nothing is written and nothing is clamped. Writes go through `param.value`, so `validate` and `bind` apply; if one throws mid-batch the earlier writes are restored and the failure is reported.

```typescript fragment: generated from the declarations
function paramTools<P extends ParamLikeRegistry, E extends keyof P & string = never>(params: P, options?: ParamToolsOptions<P, E>): McpTool[];
```

Options of `paramTools`. All optional.

```typescript fragment: generated from the declarations
type ParamToolsOptions<P, E extends keyof P & string = never> = Readonly<{
  exclude?: readonly E[];
  actions?: Readonly<Record<string, ParamAction<ParamValues<Omit<P, E>>>>>;
  onChange?: (tool: string, changes: readonly ParamChange[]) => void;
}>;
```

| Member     | What it does                                                                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exclude`  | Registry names the agent can neither read nor write; refused inside actions too. A name that is not in the registry throws `ParamToolsError`. Default none.                                                                                                      |
| `actions`  | Extra tools, keyed by tool name (not `describe_params` or `set_params`). `update` is typed from the registry's value types.                                                                                                                                      |
| `onChange` | Called once per successful `set_params` or action call that changed something, with the tool name and every param it changed (before and after, native units), so an app can keep a history to undo. Not called for refused calls. Exceptions in it are ignored. |

Thrown by `paramTools` when its options are wrong: an `exclude` or action name that clashes or names no param. Fix the call; nothing is served.

```typescript fragment: generated from the declarations
class ParamToolsError extends Error {
  constructor(message: string);
}
```

A named agent action that changes several params at once; becomes its own zero-argument tool.

```typescript fragment: generated from the declarations
type ParamAction<V> = Readonly<{
  description: string;
  update: (current: Readonly<V>) => Partial<V>;
}>;
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `description` | What the action does, shown to the agent.                                                                                                                                                                                                                                                                                                                                                               |
| `update`      | Returns the new values (native units) from the current ones. `current` has every readable param (not the excluded ones). The patch is validated exactly like `set_params`: a value outside `min`..`max` or `choices` is refused, never clamped, and the agent gets the allowed range in the error. Clamp inside `update` (for example `Math.max(20, current.cutoff * 0.7)`) so the action always lands. |

One agent write to one param: registry key and native-unit values before and after.

```typescript fragment: generated from the declarations
type ParamChange = Readonly<{
  name: string;
  before: unknown;
  after: unknown;
}>;
```

| Member   | What it does                                                             |
| -------- | ------------------------------------------------------------------------ |
| `name`   | The param's key in the registry.                                         |
| `before` | The value before the write, in the param's native unit; keep it to undo. |
| `after`  | The value after the write, as the param reports it.                      |

What `paramTools` needs of a param: a core `Param` (or `SchedulableParam`) fits as is, and so does any object with a `value`. Reading and writing go through `value`, so the param's own `validate` and `bind` apply.

```typescript fragment: generated from the declarations
type ParamLike<T> = {
  value: T;
  readonly label?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly choices?: readonly T[];
  readonly unit?: string;
  readonly scale?: string;
  readonly kind?: string;
  check?(value: unknown): ParamLikeCheck;
};
```

| Member    | What it does                                                                                                                                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `value`   | Current value in the param's native unit; assigning it must throw to refuse (as `Param.value` does when `validate` or `choices` refuses).                                                                                                              |
| `label`   | Display name shown to the agent; the registry key is shown when absent.                                                                                                                                                                                |
| `min`     | Inclusive lower bound of a numeric value, in the native unit. Enforced by `set_params`; absent means unbounded below.                                                                                                                                  |
| `max`     | Inclusive upper bound of a numeric value, in the native unit. Enforced by `set_params`; absent means unbounded above.                                                                                                                                  |
| `step`    | Increment hint shown to the agent; not enforced.                                                                                                                                                                                                       |
| `choices` | The only values a non-numeric param accepts; enforced by `set_params`. Absent means any value of the current type.                                                                                                                                     |
| `unit`    | Free-text unit of the value (`"Hz"`, `"s"`); shown to the agent by `describe_params`.                                                                                                                                                                  |
| `scale`   | How a control travels from `min` to `max` (`"linear"` or `"log"`); shown to the agent by `describe_params`.                                                                                                                                            |
| `kind`    | What kind of control it is (`"number"`, `"choice"`, `"toggle"`, `"other"`); shown to the agent by `describe_params`.                                                                                                                                   |
| `check`   | Asks whether a value would be accepted, without writing it. When present, `set_params` and actions validate through it and use its `message` as the refusal (core's `Param.check`); when absent they apply the `min`, `max` and `choices` rules above. |

The answer of `ParamLike.check`: accepted with the value to write, or refused with the reason shown to the agent.

```typescript fragment: generated from the declarations
type ParamLikeCheck =
  | {
      readonly ok: true;
      readonly value: unknown;
    }
  | {
      readonly ok: false;
      readonly message: string;
    };
```

A registry of params keyed by name: core's `AudioProcessor['params']`.

```typescript fragment: generated from the declarations
type ParamLikeRegistry = Readonly<Record<string, ParamLike<any>>>;
```

The value type of each param in a registry: `{ cutoff: number; waveform: "sine" | "saw" }` for `{ cutoff: Param<number>; waveform: Param<"sine" | "saw"> }`.

```typescript fragment: generated from the declarations
type ParamValues<P> = {
  readonly [K in keyof P & string]: P[K] extends ParamLike<infer T> ? T : never;
};
```

<!-- /api -->

### DAW tools (`daw/mcp`)

<!-- api: daw/mcp mcpTools McpToolsOptions McpToolCategory MCP_TOOL_CATEGORIES OpSpec EDIT_OP_SPECS opSchema -->
<!-- Generated by `node scripts/gen-api.mjs --write` from the declarations of @audiorective/daw. Edit the JSDoc in packages/daw/src, not this block. -->

The tools an agent uses to work on the project a person has open: read it and the person's selection, query it, edit it as one undoable step, run the app's named operations, listen to a range and save. All logic lives here, so any transport can serve them (see `connectMcpBridge` from `@audiorective/mcp/page`). Each tool's `description` is its full contract: the agent reads it in `tools/list`. `read_project` encodes a flat view of `project.overview()` with `@toon-format/toon`: uniform lists such as `clips` become one header and one row per clip. A curve of more than 32 points shows only its `count` and its `first` and `last` position; `read_automation` returns the points. Every position row shows `atBeat` and `atSeconds` at full precision, so a row can be sent back to the operation that replaces the list. The `selection` block is what the person has selected (`selectionFor(project)`); it is not saved, not undoable and does not change `version`. Every clip carries the window of its content that plays as flat fields: `sourceOffset`, `sourceLength` (audio only), `loopStart` and `loopEnd` (empty without a loop) and `stretchRatio` (audio only). A MIDI clip's values are content beats, an audio clip's values are seconds of the recording. `listen` with `trackIds` renders only those tracks as a live solo of them would sound (send returns included, a muted track stays silent, the project's own solo flags are ignored); an id that is not a track returns an error naming it. `listen` and `export_stems` return `warnings` (sentences) and `warningEntries` (`{ code, severity, message }`, same order and count, from the same code table as `workspace.cells.warningEntries`); both are absent when there is nothing to warn about. `data` of a `McpToolResult` never reaches the agent: put every fact the agent must see in `content`. A stale `expectedVersion` returns `status: "conflict"`.

```typescript fragment: generated from the declarations
function mcpTools(workspace: Workspace, options?: McpToolsOptions): readonly McpTool[];
```

```typescript fragment: generated from the declarations
type McpToolsOptions = Readonly<{
  save?: (bytes: Uint8Array<ArrayBuffer>, name: string) => void | Promise<void>;
  labelPrefix?: string;
  author?: string;
  allow?: readonly McpToolCategory[];
  listenAudio?: Readonly<{
    maxSeconds: number;
  }>;
}>;
```

| Member        | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `save`        | Where `save_as` puts the file; the page decides (a download, a file handle, a server). Without it `save_as` returns an error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `labelPrefix` | Text added to the `Agent: ` prefix of an undo label. Default none.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `author`      | Who this tool set works as (a non-empty name such as "drums-agent"). Every edit, operation and undo made through it is recorded under this author, `undo` takes back only this author's newest edit, and `select` moves this author's own selection. Without it neither `undo` nor `select` is listed. `mcpTools` throws on an empty or non-string author.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `allow`       | The kinds of tool the agent may use; the rest do not appear in the tool list and are refused if called. `read`: queries and `listen`; `edit`: `apply_edits`, and with `author` `undo` and `select`; `export`: `save_as`, `export_midi`, `export_stems`; `operations`: `run_operation` for the app's operations (a `readOnly` operation needs `read` instead). Default: all four, so an existing app keeps working; the origin check and pairing token of `@audiorective/mcp` are what keep other web pages out. Restrict it for an agent that should only look, such as `["read"]`.                                                                                                                                                                                                     |
| `listenAudio` | Let `listen` return sound as well as numbers when the agent asks with `audio: true`: a 16-bit stereo WAV of the start of the rendered range, at most `maxSeconds` long. Default off, because audio is the largest and most private thing a tool can send: it is base64 in a tool result that the agent's model provider receives, and about 192 KB per second at 48 kHz, so the app opts in and picks the length. Returning audio sends the song out of the page like an export does, so it also needs the `export` category in `allow` (the default allows it); an app with `allow: ["read"]` gets the numbers only. When off, `audio: true` returns the numbers and says why audio is not returned. `maxSeconds` must be a finite number greater than 0; `mcpTools` throws otherwise. |

What a tool does, for permission: - `read`: queries that change nothing (`read_project`, `find`, `read_notes`, `read_automation`, `listen`; `listen` returns audio only when `export` is allowed too); - `edit`: changes the open project (`apply_edits`), as one undoable step, and with an `author` also the `undo` of that author's edits and `select` of its own selection; - `export`: sends the song out of the page: files through the app's `save` handler (`save_as`, `export_midi`, `export_stems`) and the audio of `listen` (`audio: true`, with `listenAudio`); - `operations`: the app's own named operations (`run_operation`). An operation marked `readOnly` counts as `read` instead.

```typescript fragment: generated from the declarations
type McpToolCategory = "read" | "edit" | "export" | "operations";
```

Every category, in the order the docs list them.

```typescript fragment: generated from the declarations
MCP_TOOL_CATEGORIES: readonly McpToolCategory[]
```

```typescript fragment: generated from the declarations
type OpSpec = Readonly<{
  summary: string;
  properties: Readonly<Record<string, unknown>>;
  required?: readonly string[];
}>;
```

| Member       | What it does                                                                      |
| ------------ | --------------------------------------------------------------------------------- |
| `summary`    | Plain-language description of this edit operation for the generated tool schema.  |
| `properties` | JSON Schema entries for the operation arguments, excluding the type discriminant. |
| `required`   | Names of required arguments; omitted when every argument is optional.             |

Every apply_edits operation: what it does and its fields. The schema, the description and the field list the daw package enforces must agree (a test checks it).

```typescript fragment: generated from the declarations
EDIT_OP_SPECS: Readonly<Record<ProjectEditOperation["type"], OpSpec>>;
```

The full JSON Schema of one operation object. `apply_edits` does not send it (the tool list stays small; `runProjectEdits` validates every field and names the allowed ones), but tests and tools can use it.

```typescript fragment: generated from the declarations
function opSchema(
  type: string,
  spec: OpSpec,
): {
  type: string;
  description: string;
  properties: {
    type: {
      const: string;
    };
  };
  required: string[];
  additionalProperties: boolean;
};
```

<!-- /api -->

## Exports

Every name below is exported by the entry named in its heading, and nothing else is. `pnpm check:exports` fails when a list and the package's built declarations differ; `node scripts/check-exports.mjs --write` regenerates it.

### `@audiorective/mcp`

```text
values: PageBridge, REPLACED_CODE, STATUS_TOOL, createMcpServer, createToken
types: AudiorectiveMcpOptions, BridgeStatus, BridgeToolInfo, BridgeToolResult, PageSnapshot, PreviousPage
```

### `@audiorective/mcp/page`

```text
values: ParamToolsError, audioBlockedResult, connectMcpBridge, paramTools
types: BridgeAudioState, BridgePageInfo, BridgePageStatus, McpAudioContext, McpBridgeOptions, McpBridgeSocket,
  McpPageInfo, McpTool, McpToolResult, ParamAction, ParamChange, ParamLike, ParamLikeCheck, ParamLikeRegistry,
  ParamToolsOptions, ParamValues
```

## Common errors

| Message or result                                                                         | Cause                                                                                                                     | Fix                                                                       |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `paramTools: exclude names "…", which is not a param.`                                    | `exclude` has a name that is not a key of the params passed                                                               | Fix the spelling; read the keys of `processor.params`                     |
| `paramTools: an action cannot be named "…"`                                               | An `actions` key is `describe_params` or `set_params`                                                                     | Rename the action                                                         |
| `<name>: … is outside 20 to 20000 (inclusive); nothing is clamped.` (result to the agent) | `set_params` or an action wrote a number outside `min`..`max`, or a value outside `choices`                               | The agent retries inside the range; an action clamps in `update`          |
| `status: "conflict"` from `apply_edits` or `listen`                                       | The project changed after `expectedVersion` was read                                                                      | Call `read_project`, re-plan with the new `version`, send again           |
| `This app did not provide a save handler…`                                                | `mcpTools` was created without `options.save`                                                                             | Pass `save: (bytes, name) => …` to `mcpTools`                             |
| `No audiorective page is connected…`                                                      | The MCP server has no page                                                                                                | Open the app with `connectMcpBridge` pointing at the server's port        |
| `The page did not answer within … ms.`                                                    | The page is busy or hung, or a render is longer than the timeout                                                          | Retry with a shorter range                                                |
| `Operation "…" is read-only and cannot change the project.`                               | A read-only operation of the app tried to edit                                                                            | App bug: it must drop `readOnly` or stop writing; report it to the person |
| `No operation named "…". Available: …`                                                    | `run_operation` with a name `read_project` does not list                                                                  | Use a listed name                                                         |
| `Operation "…": args has unknown field "…"; allowed: …`                                   | `run_operation` args use a field the operation's `input` does not list                                                    | Send only the listed fields (the error includes the schema)               |
| `… gives atBeat … and atSeconds …, which disagree: …`                                     | An `apply_edits` position has both `atBeat` and `atSeconds` and they name different moments at the tempo map of that step | Give one of them, or make them agree                                      |
| `Edit needs a clip selector such as { clipId: "…" }.`                                     | An `apply_edits` operation gave `clip` as a bare ID string or left it out                                                 | Send `clip: { clipId: "<id>" }` (or `{ fromCopy: "<as name>" }`)          |
| `… has unknown field "…"; allowed: …`                                                     | An `apply_edits` operation, `clip`, `range` or note has a field its type does not take                                    | Use the listed fields                                                     |
