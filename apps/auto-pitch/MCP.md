# Auto-pitch agent tools (MCP)

An AI agent can drive auto-pitch the way a person does: pick the input, turn key, scale, speed, dry/wet and bypass, run the test voice or `vox.mp3` and get **before/after cents statistics measured from recorded audio**, and read the latency readout with every part labelled `measured` or `reported`. The tools are served by `@audiorective/mcp` (`src/engine/mcp.ts`); they are off unless the page is opened with `?mcp`.

## Connect

1. Start the app: `pnpm --filter @audiorective/auto-pitch dev` (http://127.0.0.1:5404/).
2. Add the server to the agent host (it needs Node.js; the server listens on `127.0.0.1:7777`, `--port` changes it):

   ```sh
   claude mcp add audiorective -- npx -y @audiorective/mcp@next --port 7777
   codex mcp add audiorective -- npx -y @audiorective/mcp@next --port 7777
   ```

   To run the server of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

3. Open the page with the tools on: `http://127.0.0.1:5404/?mcp` (`?mcp=7790` for another port, `?mcp=ws://host:port` for another host, `&mcptoken=<token>` when the server runs with `--token`). The page reconnects on its own until the server is up. One page at a time: a newer page replaces the older.
4. The agent calls `audiorective_status` first (added by the server): it shows which page it drives and whether audio runs.

**On the public site**, open `https://audiorective.rytho.ai/showroom/apps/auto-pitch/?mcp` and add `--allow-origin https://audiorective.rytho.ai` to the command: the server accepts only pages from this machine by default. Chrome asks once whether the page may reach apps on this device; choose Allow.

**Locked audio.** A browser keeps a new `AudioContext` suspended until the person clicks or presses a key on the page. The app creates its context lazily; a tool that makes sound (`set_input`, `measure`) first tries `ctx.resume()` once (`audioBlockedResult`) and, if the browser still refuses, returns the standard error: "the browser holds audio paused until the person clicks the page; ask them to click". The page also resumes the context on the **first click, key or touch anywhere on the page** (a window listener), so after one click anywhere the agent just retries. An agent cannot give that gesture itself. In headless automation use a real click (`agent-browser mouse down/up`).

## Tools

All results are JSON text in `content` (the only part a host forwards); `data` carries the same object for in-page callers. A refused argument returns `isError` with the allowed range and **changes nothing**; nothing is clamped.

| tool             | input                                                                                                                                                                                                                                     | returns                                                                                                                                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_state`      | none                                                                                                                                                                                                                                      | `audio` (context state or `not-created`), `source`, `running`, `controls` {key, key_name, scale, speed_ms, mix, bypass}, `shifter` {engine, block_ms, latency_samples}, `run` (a run in progress) |
| `set_input`      | `source`: `test` \| `vox` \| `mic` \| `off`                                                                                                                                                                                               | the state, after the switch finished. `mic` returns `{ok:false, failure:{kind, message}}` with the app's plain message (denied, no-device, unplugged...) and the previous input keeps running     |
| `set_controls`   | any of `key` (0..11 or `"C"`, `"F#"`, `"Bb"`), `scale` (`chromatic`/`major`/`minor`), `speed_ms` (0 = instant, or 13..480), `mix` (0..1), `bypass`, `block_ms` (20..160, the stretch shifter's block = its latency; rebuilds the shifter) | the state. The shell shows the values as if the person set them                                                                                                                                   |
| `measure`        | `source`: `test` \| `vox`; `seconds` (3..120; default test 9, vox 20); `wait`; optional controls as above                                                                                                                                 | see below                                                                                                                                                                                         |
| `measure_result` | `run_id` (default: latest)                                                                                                                                                                                                                | `{status:"running", elapsed_s}` or the same result as `measure`                                                                                                                                   |
| `read_latency`   | none                                                                                                                                                                                                                                      | parts `input`, `shifter`, `detection`, `output`, each `{ms, label, basis}`, plus `audio_path_ms` and `shell_total_ms`                                                                             |

### `measure`

Restarts the chosen source, records the dry input and the corrected output sample-exactly, finds the pitch of each recording offline (`dspPitchAnalyzer`, 70..1000 Hz) and compares every voiced frame (after the first 0.3 s) with the nearest note of the key and scale. Result fields:

- `before` and `after`: `voiced_frames`, `median_cents`, `p90_cents`, `histogram_of_distance_to_nearest_scale_note` (`bins_cents` 0-5, 5-10, 10-20, 20-30, 30-40, 40-50, 50-75, 75-100; `percent`; `frames`). Distance is at most 50 cents in `chromatic` and up to 100 across a whole-tone gap in major or minor.
- `improvement_ratio` (before median / after median) and `improvement_ratio_p90`.
- `clicks`: `verdict` (`none` / `suspect` / `click`), `excess` (largest orphan edge of the corrected output beyond what the dry input has around the same moment, 1.0 = full scale), `at_s`, `frames_over_threshold`, `threshold` (0.2), `suspect_from` (0.05), `blind_share`. It replaces the old `click_ratio` (largest sample jump of the output over that of the dry input), which cannot see a click on a steep voice: see "Click metric" below.
- `settings` it ran with, `latency_ms` {audio_path, shifter, detection}, `how_measured`, `caveats`.

**Long runs.** A host's request timeout is shorter than a long capture (the bridge itself gives a call 120 s; hosts often give 60 s or less). `wait=true` (the default up to 25 s) returns the result in the call; a blocking call over 25 s is refused. With `wait=false` the call returns `run_id` at once (about 0.2 s) and the agent polls `measure_result` (each poll answers immediately). While a run is capturing, `set_input`, `set_controls` and a second `measure` are refused with a message naming the run, because changing the setup would corrupt it. A run takes about `seconds + 1` to `+ 3` s.

### Example (test voice, key C major, instant speed, shifter block 40 ms; real output)

```
measure {"source":"test","seconds":9}
 before: median 22.02, p90 30.05   histogram percent [0, 7.8, 39.1, 26.5, 26.5, 0, 0, 0]
 after:  median 2.35,  p90 3.00    histogram percent [99.6, 0.4, 0, 0, 0, 0, 0, 0]
 improvement_ratio 9.37, clicks.verdict none (excess 0.006), latency audio_path 90.7 (shifter 40, detection 16.3)
```

## Click metric

`click_ratio` (the largest sample-to-sample jump of the output over that of the dry input) is gone: a sung vowel already jumps 0.3 to 0.55 between samples at every glottal edge, so a live run with eight injected steps of 0.05 to 0.4 read 1.10 on the test voice (1.13 at block 80) and (0 of 60 injected steps of 0.05 to 0.4 read above 1.5 on `vox.mp3`).
`clicks` (`src/engine/click-meter.ts`) looks for **orphan edges**: a voice repeats its steep edges once per pitch period, so a second difference with no twin one period earlier or later is not the voice. Each 128-sample frame of the corrected output is compared with the dry input around the moment the frame was made (the shifter's delay plus or minus one block), and `excess` is the largest orphan beyond the dry input's own.

Validated with controls (offline renders of the real `PitchShift` on both sources at block 40 and 80, and live captures through the running app):

- Negative: untouched clean runs read at most 0.013 on the synthetic test voice (0.047 against a steady +1.5 semitone render); on `vox.mp3` 0.08 to 0.16 (breath, s and f noise and note onsets leave orphans of their own). `threshold` 0.2 sits above every clean run; between 0.05 and 0.2 the verdict is `suspect` (not distinguishable from a real recording's own variation).
- Positive: a DC step or a one-sample spike added to the output at 60 random voiced positions, counted above 0.2. Test voice (block 40 / 80): step 0.3 58 / 57, step 0.4 60 / 60, spike 0.2 59 / 60, spike 0.1 and step 0.2 or less none to one. `vox.mp3` (block 40): step 0.3 19 to 24, step 0.4 34 to 45, step 0.6 58, spike 0.2 30 to 38, spike 0.3 57. A small click on a noisy consonant frame cannot be told from the consonant, so on a real recording only a click of about 0.3 of full scale or more is caught reliably. The old ratio flagged none of the 60 steps up to 0.4 on `vox.mp3` (and none at 0.6), on the test voice 1 to 2 at 0.4 and 34 to 36 at 0.6.
- `blind_share` is the share of frames where the dry input is so edgy that a click under the threshold would not show.

The page no longer shows a live click readout in its footer: the check needs a second or more of audio compared with the dry input, which is too heavy for the page's thread. Use `measure`.

## What an agent should know (from the independent P3 verification and the runs above)

- **Block size is a latency/accuracy trade.** The stretch shifter's block (`block_ms`) is its delay. On `vox.mp3` at instant speed 40 ms improves the median about 7x (27.5 to 3.7 to 4.1 cents) and 80 ms about 10 to 12x (to 2.3 to 2.7); the test voice about 8.5x at 40 ms. 80 ms adds 40 ms to what the singer hears. Try both with `measure`.
- **Speed.** 0 is instant (lands the notes, robotic); larger values glide: on the test voice 25 ms is still about 9x, 73 ms about 7x, 480 ms about 2.6x. `clicks.excess` stays under 0.02 on the test voice at every speed; the statistics do not judge how natural it sounds, they show how well the notes land.
- **Held pure tones** are the shifter's weak case: a steady near-sinusoid can stay 15 cents off the note at block 40.
- **`bypass` is not `mix 0`.** Bypass takes the shifter out of the path (output equals input, 0 ms); mix 0 is the dry signal through the shifter's 40 ms delay.
- **Stereo.** The recorders are mono and record channel 0: `vox.mp3` (stereo) is measured on its left channel. Its right channel and the mix of both land slightly differently (median 3.1 / 3.0 against 3.3 cents on the left at block 80).
- **Medians on the test voice move by a couple of cents with the capture window** (the phrase loop is 8.16 s and the 20 to 25 cent notes sit at the median); compare `after` and the ratio, or use equal windows.
- **Latency.** `input` is `not-applicable` for the test voice and `vox.mp3` (generated in the page), `reported` for a microphone (the track's `latency` setting, often absent). `shifter` is measured with an offline impulse through the same path. `detection` is `reported`: the detector's own `detectionLatency` (analysis window plus hop, 32 + 5 ms: the worst case from a new sound to its reading); it delays when correction starts, not the sound, and the loop partly makes up for it by predicting the pitch forward. `output` is the browser's own `baseLatency + outputLatency`, which can change between reads by a few ms.

## Checks that were run (real MCP path)

Server `packages/mcp/dist/cli.js` over stdio, called by an MCP SDK client script and by `claude -p` as the host; page in headless Chrome with real clicks. Every tool called with good and bad arguments; locked audio gave the "ask the person to click" error and, after one click, worked; `measure` on the test voice matched an independent measurement (my own page taps and my own YIN or the same analyzer in node): before 22.02 / 30.05 cents, after 2.35 / 3.00 (tool) against 2.38 / 2.99 (manual, same analyzer) and 2.44 / 3.04 (manual, own YIN tracker), histogram percent identical to the first decimal for `before`; `vox.mp3` statistics equal the left-channel recording exactly (3.34 / 22.03 both ways).
