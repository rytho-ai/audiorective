# Auto Pitch (Live Pitch Correction)

[Open Auto Pitch](https://audiorective-showroom.vercel.app/showroom/apps/auto-pitch/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

Sing, play the built-in test voice or the `vox.mp3` recording, and hear it pulled to the nearest note of a key and scale in real time. `LivePitch` (`@audiorective/analysis/live`)
detects the pitch, a correction loop turns it into a semitone shift, and `PitchShift` (`@audiorective/effects`) applies it. The page shows the raw and the corrected pitch, the error
before and after in cents, and the latency (input, shifter, output) with where each number comes from. The UI is in English; the shell is plain DOM and canvas.

```
pnpm --filter @audiorective/auto-pitch dev     # http://127.0.0.1:5404
```

Build the packages the app imports once first: `pnpm --filter @audiorective/core --filter @audiorective/analysis --filter @audiorective/effects --filter @audiorective/recorder --filter @audiorective/mcp build`.
Audio starts on the first click or key press anywhere on the page (a browser rule). `?mcp` (or `?mcp=<port>`) opens the agent bridge, see [MCP.md](MCP.md). `?shelldemo` shows the screens on fake data
with no audio ([SHELL.md](SHELL.md)). `?shifter=stretch&block=40` picks the stretch shifter's block in ms (its latency; the default is in `src/engine/audio.ts`).

## Using it

- **Input**: Microphone (use headphones), Test voice (a synthetic, slightly out-of-tune phrase) or Vocal clip (`vox.mp3` from `apps/web`).
- **Controls**: Root and Chromatic / Major / Minor pick the notes; Retune speed is how fast the pitch moves to the note (left = instant and robotic, right = slow and natural); Mix blends the
  corrected voice with the dry one; Bypass correction takes the shifter out of the path.

## How the correction works

- **Detection** runs on the dry input with a 5 ms hop. A reading arrives 25 to 35 ms after the sound it describes.
- **Prediction** (`src/engine/corrector.ts`): the loop keeps a time-stamped history of readings (`reading.time`) and reads the pitch at `now - loopLagMs(shifter latency)`, extending the newest
  reading along the least-squares slope of the last six (capped at half a semitone). This makes up for the detector delay and for the shifter applying a new shift around the middle of its block.
- **Glide**: `ShiftGlide` moves the shift toward the scale note with the chosen speed; unvoiced input relaxes it back to 0.

Measured with the app's own `measure` tool on `vox.mp3` (instant speed, C chromatic, stretch shifter, 20 s, median error before 27.5 cents, p90 45): block 40 ms median 3.7 to 4.1 cents (7x better, p90 16 to 17),
block 80 ms median 2.3 to 2.7 cents (10 to 12x, p90 15). On the test voice at 40 ms: 22.0 to 2.6 cents (8.5x). Block size is the latency / accuracy trade; 80 ms adds 40 ms to what the singer hears.

## Layout

```
src/shell/     the UI: draws and emits, no audio (SHELL.md)
src/engine/    app.ts (shell events <-> audio, control loop), audio.ts (graph), corrector.ts (correction law), latency.ts (impulse measurement),
               exam.ts + mcp.ts (recording and the agent tools), test-voice.ts, pitch-math.ts
tests/         the correction law and pitch maths (node, vitest)
scripts/       mcp-client.mjs: a standalone MCP client for the tools
```

`pnpm --filter @audiorective/auto-pitch test` runs the unit tests. The audio path is checked end to end through the MCP tools ([MCP.md](MCP.md)); that needs a real browser with audio.
Not covered by tests: a person singing into a real microphone on headphones.
