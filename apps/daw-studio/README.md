# DAW Studio

Record audio and MIDI, arrange clips on a timeline, and mix a song in your browser. Open the demo song, press **Play**, then switch to **Session** to launch groups of clips on the beat.

[Open the demo song](https://audiorective.rytho.ai/showroom/apps/daw-studio/?project=demo) · [Choose a project](https://audiorective.rytho.ai/showroom/apps/daw-studio/) · [Browse all apps](https://audiorective.rytho.ai/apps/)

![DAW Studio showing a multitrack arrangement](../web/public/showroom/thumbs/app-daw-studio.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages                           | Role in DAW Studio                                            |
| ---------------------------------- | ------------------------------------------------------------- |
| `core`, `daw`                      | Keep the project, audio graph, and controls in sync.          |
| `clock`, `launcher`                | Schedule playback and clip launches through the DAW runtime.  |
| `midi`, `recorder`, `samples`      | Capture performances and browse samples.                      |
| `synth`, `rack`, `effects`, `host` | Patch instruments, process tracks, and load WebCLAP plug-ins. |
| `analysis`, `widgets`              | Show detected beats and chords on editable waveforms.         |
| `mcp`                              | Let an agent inspect, edit and play the open song.            |

## How it works

**Project edits → workspace playback → audible playhead**

[Startup](./src/main.ts) creates an Audiorective `Project` and opens it with `Workspace.create`. The project owns clips and edit history. The workspace runs playback. [renderPlayhead](./src/views/arrange/playhead.ts) uses [audiblePosition](./src/audible-position.ts) to compensate for latency only when drawing.

For remote recordings, follow [Play while recordings download](../../docs/daw.md#play-while-recordings-download). Pass a promised blob and known layout to `AudioMedia` once. Keep the clip in place as bytes arrive so undo tracks the user’s edits. Observe `project.cells.pendingClipIds` for the loading UI.

## Patterns to Explore

### Sync the playhead with what listeners hear

Read `workspace.cells.latency.value` for the entire mix. DAW Studio adds the device delay and wraps the visual position across loop boundaries. Seeking stays on transport time. For a single strip’s own delay, follow [the mixer](./src/views/mixer/mixer.ts) and `trackProcessingLatency`.

[Audio and page time](../../docs/core-time.md) · [`renderPlayhead()`](./src/views/arrange/playhead.ts) · [`audiblePosition()`](./src/audible-position.ts)

### Turn live loops into an editable arrangement

A two-bar drum loop needs four repeats to fill an eight-bar scene. DAW Studio lays out those repeats as editable clips and groups the whole capture into one undo step.

[Scene capture](../../docs/daw-session.md#capture-a-clip-grid-performance-into-the-arrangement) · [`captureScenes()`](./src/views/session/capture.ts)

### Turn an arrangement into scenes to play live

A scene plays the empty slots of its row from the arrangement, so copying clips one by one lets other sections through. DAW Studio gives every track a slot as long as the section, silent where the track rests.

[Session scenes](../../docs/daw-session.md) · [`timelineToScenes()`](./src/views/session/from-timeline.ts)

### Preview timing edits as you drag

In a sample editor, dragging a beat marker can generate hundreds of pointer events. DAW Studio redraws the waveform from temporary marker positions and commits one edit on release. Stretch mode keeps the pitch steady.

[Warped audio](../../docs/daw-arrange.md#warped-audio) · [`buildWarp()`](./src/views/wave/warp.ts)

### Keep the last good take recoverable

After each take, DAW Studio writes a project checkpoint to browser storage. It keeps the previous copy until the new one closes successfully, so an interrupted save leaves a recovery point.

[Project files](../../docs/daw-files.md#save-and-reopen-a-project) · [`checkpointTake()`](./src/views/record/recovery.ts)

### Make agent actions visible to the musician

DAW Studio combines built-in editing tools with app-specific tools for comments, beat analysis, skins and launching Session clips on the beat. One wrapper logs what each tool call did, so musicians can review it.

[MCP tools](../../docs/mcp-daw.md#tools) · [`externalAgentTools()`](./src/views/mcp/bridge.ts)

## Run locally

From the repository root after installing dependencies, run the following commands.

```sh
pnpm -r build
pnpm --filter @audiorective/daw-studio dev
```

[Open locally](http://127.0.0.1:5380/?project=demo) · [Development and testing](./DEVELOPMENT.md)
