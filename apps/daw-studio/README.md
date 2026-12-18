# DAW Studio

Record audio and MIDI, arrange clips on a timeline, and mix a song in your browser. Open the demo song, press **Play**, then switch to **Session** to launch groups of clips on the beat.

[Open the demo song](https://audiorective-showroom.vercel.app/showroom/apps/daw-studio/?project=demo) · [Choose a project](https://audiorective-showroom.vercel.app/showroom/apps/daw-studio/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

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
| `mcp`                              | Let an agent inspect and edit the open song.                  |

## Implementation guide

| Task                                                           | Start in the app                                     | Audiorective guide                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Keep the playhead aligned with what reaches the speakers       | [`audiblePosition()`](./src/audible-position.ts)     | [Audio and page time](../../docs/core-time.md)                                                  |
| Turn a sequence of scenes into timeline clips in one undo step | [`captureScenes()`](./src/views/session/capture.ts)  | [Scene capture](../../docs/daw-session.md#capture-a-clip-grid-performance-into-the-arrangement) |
| Move a warp marker in Stretch mode without changing pitch      | [`buildWarp()`](./src/views/wave/warp.ts)            | [Warped audio](../../docs/daw-arrange.md#warped-audio)                                          |
| Save a recoverable project after each recorded take            | [`checkpointTake()`](./src/views/record/recovery.ts) | [Project files](../../docs/daw-files.md#save-and-reopen-a-project)                              |
| Choose which editing tools to expose to an agent               | [`externalAgentTools()`](./src/views/mcp/bridge.ts)  | [MCP tools](../../docs/mcp-daw.md#tools)                                                        |

## Run locally

From the repository root after installing dependencies, run the following commands.

```sh
pnpm -r build
pnpm --filter @audiorective/daw-studio dev
```

[Open locally](http://127.0.0.1:5380/?project=demo) · [Development and testing](./DEVELOPMENT.md)
