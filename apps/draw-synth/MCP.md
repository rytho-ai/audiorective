# Draw synth over MCP

An agent can drive the synth (set the wave, the controls, the pattern) and measure the sound with numbers. The page serves the tools; `@audiorective/mcp` relays them to the agent.

## Connect

1. Once per checkout: `pnpm --filter @audiorective/mcp build` (a fresh worktree has no `dist`).
2. Register the server with the agent, from the repo root (use the absolute path of this checkout):
   `claude mcp add draw-synth -- node <repo>/packages/mcp/dist/cli.js --port 7777`
   (Codex: `[mcp_servers.draw-synth] command = "node"`, `args = ["<repo>/packages/mcp/dist/cli.js", "--port", "7777"]`).
3. Run the app (`pnpm -C apps/draw-synth dev`, http://127.0.0.1:5406) and open **http://127.0.0.1:5406/?mcp** (another port: `?mcp=7790` and `--port 7790`). The page connects to `ws://127.0.0.1:7777` and reconnects by itself; one page at a time, the newest wins.
4. Call `audiorective_status` first (it says which page, and whether audio runs). Then `tools/list`.

No sound is needed for the measuring tools. Only `transport play` needs a running AudioContext: the browser keeps it paused until a person clicks the page once; the tool then answers with that request.

A scripted client for checks: `node apps/draw-synth/verify/p4/mcp-client.mjs call get_state '{}' call set_wave '{"preset":"square"}'` (starts the server itself).

## Tools (every number is in the result text)

| tool           | does                                                                                                                                                                                                                                                                         |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_state`    | transport, preset, knobs, faders (tempo as BPM), FM (ratio, depth, index), the 16 pending steps, level guard, live voice counts, clicks in the last 20 replacements                                                                                                          |
| `set_wave`     | exactly one of `points` (256 values -1..1), `preset` (0..5 or 正弦 鋸齒 方波 三角 窄脈衝 風琴, or sine saw square triangle pulse organ), `harmonics` (1..32 amplitudes 0..1, sine phase). One undo step; sounding notes crossfade (2 ms). Returns harmonics drawn and played |
| `read_wave`    | harmonics 1..32 (drawn, and played = after 抹平 and the level guard), peak, rms, preset; `points: true` adds the 256 points                                                                                                                                                  |
| `set_controls` | `knobs` {fuzz, smooth, morph, release} 0..1, `faders` {drive, volume, tempo} 0..1, `fm_ratio` (0.5 1 1.5 2 3 3.5 4 7), `fm_depth` 0..1 (index = 8 x depth radians). Checked as a batch, refused (not clamped) with the allowed range                                         |
| `set_steps`    | `steps` (16 entries: 0..6, off, C D E G A Ċ) or `set` [{step, note}]. While playing, an edit is first heard on the next bar line                                                                                                                                             |
| `transport`    | `play` / `stop`                                                                                                                                                                                                                                                              |
| `analyze_note` | renders a sustained note of the current sound offline and returns harmonics 1..N in dBFS and re the fundamental, next to what the drawn spectrum predicts (diffDb)                                                                                                           |
| `fm_sidebands` | renders FM on a sine offline and compares every sideband with Bessel (expected, measured, difference in dB)                                                                                                                                                                  |
| `click_stats`  | replaces the current sound by `to` ({points\|preset\|harmonics}) at many phases of sustained notes, offline, with the click metric below, plus a hard-switch control (must be flagged) and a no-change control (must not)                                                    |
| `voice_counts` | live counters, and an offline render of the pending pattern: notes scheduled, max sounding, created, freed, sounding at the end, stolen, late events                                                                                                                         |

## What the numbers mean

- **Played, not drawn.** The spokes (and `harmonicsPlayed`) are the drawn harmonics x 抹平 (a Gaussian low-pass: at the default 0.25 about -0.7 dB at H16 and -2.8 dB at H32) x the level guard. A spoke you draw to 0.7 reads lower when 抹平 > 0.
- **Level guard.** If the tables peak above 3 (a very loud harmonic set) one smoothed output gain, `3 / peak`, is applied to the whole sound. It is a gain: the shape and the ratios between harmonics are kept, but every harmonic moves by the same dB when the guard engages or changes. Below the limit an edit of one spoke moves nothing else (0.000 dB measured).
- **dB.** dBFS of the voice bus (before drive, delay and volume), a Hann-windowed DFT at exactly k x f0 of the rendered samples. `expected` = 0.45 x |drawn coefficient| x 抹平 x guard (0.45 = the bus gain).
- **Click metric.** While a replacement crossfades, the bank also renders the same voices as if the old wave stayed (O) and as if the new one had always been there (N). The real output is exactly (1-x)O + xN, so any jump beyond max(|dO|, |dN|) at the same sample comes from the switch. `excess` is the largest such surplus (dBFS in the results); `ratio` = excess / (1.5/96 x max|N-O|): at most 1 for the 96-frame crossfade, 64 for a hard switch. A click: excess above -60 dBFS and ratio above 2. The size of the change does not matter for the ratio, so a steep target (square) cannot hide a step. The same numbers drive the status line "爆音 k/20" (the last 20 replacements, every one counted; one into silence cannot click).
- **FM** uses the current FM unless `with_fm`/`ratio`/`depth` say otherwise. At fractional ratios (0.5, 1.5, 3.5) the sound repeats every two carrier cycles, and the strip's white line shows both.

## Gotchas

- Offline tools render the bank worklet in an `OfflineAudioContext` and never touch the live sound; 變形, drive and delay are not in the offline voice bus (the note is the wave at the bar line).
- `fm_sidebands` refuses a wave that is not a sine (`sine: true` renders a pure sine instead); `set_controls` refuses out-of-range values and names the range.
- `set_wave` with `harmonics` keeps the wave unclipped (the shell shows it clamped to +-1) and marks the preset as edited.
- A page reload resets everything (no saving); a second page replaces the first.
- Results are JSON text in `content`; `data` never reaches the agent.
