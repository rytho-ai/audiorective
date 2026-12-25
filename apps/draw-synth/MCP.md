# Draw synth agent tools (MCP)

An agent can drive the synth the way a person does (set the wave, the controls, the pattern, play and stop) and **measure the sound with numbers computed from rendered audio**. The tools are served by `@audiorective/mcp` (`src/mcp.ts`); they are off unless the page is opened with `?mcp`.

## Connect

1. Start the app: `pnpm -C apps/draw-synth dev` (http://127.0.0.1:5406/).
2. Add the server to the agent host (it needs Node.js; the server listens on `127.0.0.1:7777`, `--port` changes it):

   ```sh
   claude mcp add audiorective -- npx -y @audiorective/mcp@next --port 7777
   codex mcp add audiorective -- npx -y @audiorective/mcp@next --port 7777
   ```

   To run the server of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

3. Open the page with the tools on: `http://127.0.0.1:5406/?mcp` (`?mcp=7790` for another port, `?mcp=ws://host:port` for another host, `&mcptoken=<token>` when the server runs with `--token`). The page reconnects on its own until the server is up. One page at a time: a newer page replaces the older.
4. The agent calls `audiorective_status` first (added by the server): which page it drives and whether audio runs. Then `tools/list`.

**On the public site**, open `https://audiorective.rytho.ai/showroom/apps/draw-synth/?mcp` and add `--allow-origin https://audiorective.rytho.ai` to the command: the server accepts only pages from this machine by default. Chrome asks once whether the page may reach apps on this device; choose Allow.

A scripted client for checks (what a host does): `node apps/draw-synth/scripts/mcp-client.mjs --port 7791 list | call <tool> [json] | batch '[{"tool":"set_wave","args":{"preset":"square"}},{"tool":"read_wave"}]'` (options `--wait-ms`, `--timeout-ms`).

**Locked audio.** A browser keeps a new `AudioContext` suspended until the person clicks or presses a key on the page. Only `transport play` needs sound: it first tries `resume()` once and, if the browser still refuses, returns the standard error ("ask them to click"). The page resumes the context on the first click, key or touch anywhere, so after one click the agent just retries. Every other tool works on a suspended page: the measuring tools render offline.

## Tools

Results are JSON text in `content` (the only part a host forwards); `data` carries the same object for in-page callers. A refused argument returns `isError` with the allowed range and **changes nothing**; nothing is clamped.

| tool           | does                                                                                                                                                                                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get_state`    | transport, audio state, preset, knobs, faders (tempo as BPM), FM (ratio, depth, index), the 16 steps (edited and heard), live voice counts, the click readout of the last 20 replacements and its rule; Web Audio node counts when the page has `?count`                                                                 |
| `set_wave`     | exactly one of `points` (256 values -1..1), `preset` (0..5 or Sine Square Saw Triangle Pulse Bell, case-insensitive), `harmonics` (1..32 amplitudes 0..1, sine phase; a set that peaks above 1 is scaled as a whole, `scaledBy` says by how much). One undo step; notes already sounding follow it with a 5 ms crossfade |
| `read_wave`    | harmonics 1..32 (drawn, and heard = after Smooth), peak, rms, preset; `points: true` adds the 256 points                                                                                                                                                                                                                 |
| `set_controls` | `knobs` {fuzz, smooth, morph, release} 0..1, `faders` {drive, volume, tempo} 0..1 (tempo 70..160 BPM), `fm_ratio` (0.5 1 1.5 2 3 3.5 4 7), `fm_depth` 0..1 (index = 8 x depth radians). Checked as a batch, refused (not clamped) with the allowed range. The shell shows the values as if a person set them             |
| `set_steps`    | `steps` (16 entries: 0..6, off, C D E G A Ċ) or `set` [{step, note}]. While playing, an edit is heard from the next bar line, and on it even when that bar line is already given to the audio thread                                                                                                                     |
| `transport`    | `play` / `stop`                                                                                                                                                                                                                                                                                                          |
| `analyze_note` | renders a sustained note of the current sound offline and returns harmonics 1..N measured from the samples, next to what the app's own view predicts (the drawn spokes, or the FM sideband view when FM is on); `diffDb` = measured - expected                                                                           |
| `fm_sidebands` | renders FM on a sine offline and compares every component with an independent Bessel prediction (expected, measured, difference in dB)                                                                                                                                                                                   |
| `click_stats`  | does a change click? `to` = a new wave, or `change` = {control: smooth \| morph \| fm_depth \| fm_ratio, value}; many moments of sustained notes, with a hard-switch control (must be flagged) and a no-change control (must not). Flag rules below                                                                      |
| `voice_counts` | live counters, and an offline render of the current pattern with drums: notes and drums scheduled, most voices sounding, voices sounding at the end, late events                                                                                                                                                         |
| `bar_line`     | does an edit land on the bar line? Offline: step 0 is switched on a given time before a bar line and the rendered onset is compared with the unedited bar line (offset in samples)                                                                                                                                       |

## Click flag rules (`click_stats`)

A trial renders the same notes three ways: **O** untouched, **N** with the new sound from the start, **A** with the change made at one moment (the moments differ per trial, so the change meets different phases of the note). The clean chain (drive 0, no delay) is used, so the output is linear in the wave table and an exact expectation exists.

- **Wave replacement or Smooth** (the table is swapped): a trial is a click when **either** the output departs from the ideal crossfade of old and new by more than 5% of the size of the change (`dRel > 0.05`), **or** the crossfade fraction `m = (A - O) / (N - O)` jumps by more than 0.2 between neighbouring samples (`mStep > 0.2`). Both fields are in the result.
- **Morph** (rides the loop's per-step ramps, measured with a fixed test pattern): a click when the blend fraction `m = (A - O) / (N - O)` moves by more than 0.5 between two samples at most 2 ms apart (`blendJump > 0.5`, reported as `mStep`), read wherever the two sounds differ by at least 10% of their largest difference. The app's 5 ms glide moves it by at most 0.32 in 2 ms; a switch moves it by 1. (Neighbouring samples alone cannot see a switch that falls where the two sounds cross, which is how this check once failed its own control.)
- **FM depth and ratio** (measured on a pure sine carrier: the metric needs a smooth wave): a click when the largest jump around the change is more than 1.5 times the largest jump in the untouched 40 ms before and after it (`briefRatio > 1.5`).
- **Controls, in the same call.** Positive: the same trials with the new table switched in on one frame, no crossfade (the sound must be flagged in at least a quarter of the trials, since a switch only shows where the two sounds differ at that moment; for FM it is a sine plus a second harmonic). For Morph the positive control is the splice of the two renders (O up to a frame where the sounds differ, N after it, no render of its own) and it must be flagged in at least three quarters of the trials. Negative: nothing changed (must not be flagged). `controlsValid: false` means a control failed and the change result must not be trusted. A change that is almost no change in the sound also fails the positive control: look at `worstChange`.
- The live readout on the page ("clicks k/n") is a different, cruder test on the live output: a replacement is flagged when the output meter sees a jump larger than 0.12 **and** larger than 2.2 times the largest jump of the last second, within 150 ms after it started. It is blind on steep edges; `click_stats` is the exact test.

## What the numbers mean

- **Heard, not drawn.** The spokes (and `harmonicsHeard`) are the drawn harmonics after Smooth, a low-pass (0.25 is about -0.2 dB at H16). `analyze_note` divides the measured amplitude by the chain gain (the output of a unit sine through the same note), so 1.0 is the full scale of the dish.
- **Offline, not live.** The measuring tools build a fresh engine in an `OfflineAudioContext` with the live sound (wave, knobs, FM, pattern) and measure its samples; they never touch the live sound. The chain is clean (no drive, no delay) except `voice_counts`.
- **dB.** Hann-windowed projection at exactly k x f0 of the rendered samples. `diffDb` of a harmonic under 0.003 of the fundamental is not reported.
- **FM** uses the current FM unless `with_fm`, `ratio` or `depth` say otherwise. At fractional ratios (0.5, 1.5, 3.5) the sound repeats every two carrier cycles.
- **`bar_line`** edits are applied on a render quantum (128 frames, 2.7 ms), so the closest edit it can make is one quantum before the bar line; `editedBeforeMs` says what was done. A negative `before_ms` edits after the bar line and must not land on it (the negative control, in the default list).

## Gotchas

- `fm_sidebands` refuses a wave that is not a sine (`sine: true` renders a pure sine instead). `set_controls` and `set_wave` refuse out-of-range values and name the range.
- `set_wave` with `harmonics` marks the preset as edited; a wave that peaks above 1 (harmonic edits in the shell can do that) is played as it is, the dish shows it clamped.
- A page reload resets everything (no saving); a second page replaces the first.
- `click_stats` on many notes and phases takes tens of seconds (it renders 3 x phases x notes offline); the defaults take 5 to 20 s.
