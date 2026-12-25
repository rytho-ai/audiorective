# Rhythm game: agent tools (MCP)

Opt-in with `?mcp` (or `?mcp=<port>`). The page connects out to an `@audiorective/mcp` server over a WebSocket and serves ten tools. Without `?mcp` nothing is loaded and no socket is opened.

## How an agent connects

```
agent (Claude Code, Codex)  --MCP over stdio-->  audiorective-mcp (Node, started by the agent's host)
                                                    |  WebSocket 127.0.0.1:<port>
                                                    v
                          the game page, http://127.0.0.1:5400/?mcp=<port>  (src/agent/)
```

1. Add the server to the agent (it needs Node.js):

   ```sh
   claude mcp add rhythm-game -- npx -y @audiorective/mcp@next --port 7777
   codex mcp add rhythm-game -- npx -y @audiorective/mcp@next --port 7777
   ```

   To run the server of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

2. Start the game (`pnpm --filter @audiorective/rhythm-game dev`) and open `http://127.0.0.1:5400/?mcp` (port 7777) or `?mcp=7788` for another port.
3. **Click the page once, anywhere.** A browser keeps a new AudioContext suspended until a click or key press on the page; any click or key press anywhere on it is enough (not only Start), including one made through a browser tool, but an MCP tool call cannot make one. Tools that make sound answer with the standard "ask the person to click the page" error until then. `audiorective_status` (added by the server, call it first) shows the page URL and whether audio runs.
4. Only one page is served at a time (the newest wins); a reload reconnects by itself (backoff up to 10 s) and the server's `tools/list` waits for it.

**On the public site**, open `https://audiorective.rytho.ai/showroom/apps/rhythm-game/?mcp` and add `--allow-origin https://audiorective.rytho.ai` to the command: the server accepts only pages from this machine by default. Chrome asks once whether the page may reach apps on this device; choose Allow.

No MCP-capable host? `node scripts/mcp-client.mjs --port 7788 list | call <tool> '<json>' | batch '[{"tool":..,"args":..},{"sleep":ms}]'` is a standalone client: it starts the server, waits for the page, then calls tools (default per-call timeout 180 s, a full autoplayer run is about a minute). Use `--wait-ms` for how long the server waits for the page.

Every tool returns its facts as JSON text. A refusal or failure is `isError` with `{ "error": ... }`.

## Tools

| tool              | input                                                    | returns                                                                                                                                                                        |
| ----------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `describe_game`   | `list?: "drum" \| "highway"`                             | song (BPM 120, 50 s, 2 s lead-in), drum chart (centre/rim/big counts, keys), highway chart (notes per lane, holds, hold lengths); with `list` also every note as a compact row |
| `get_state`       | none                                                     | engine phase, screen phase, layout, theme, song position, audio context state, calibration, whether the autoplayer runs                                                        |
| `get_calibration` | none                                                     | `{ audioMs, visualMs }`                                                                                                                                                        |
| `set_calibration` | `audioMs?, visualMs?` (-500..500)                        | the offsets now in force (remembered in the browser like an applied calibration)                                                                                               |
| `set_view`        | `layout?: drum \| highway`, `theme?: night \| paper`     | state. Works any time, also mid-song (notes in flight at a layout switch are dropped, see README)                                                                              |
| `game_control`    | `action: start \| pause \| resume \| restart \| menu`    | state. Presses the shell's own buttons, so the shell and the engine stay in step                                                                                               |
| `run_autoplayer`  | `offsetMs?` (-150..150), `layout?`, `theme?`, `wait?`    | a fresh run of the automated player on the active layout; at the end the judging stats (below). `wait: false` returns at once, poll `get_stats`                                |
| `get_stats`       | none                                                     | the same stats for the current or last run, with `finished`                                                                                                                    |
| `read_timing`     | `stabilityMs?` (200..5000, default 600)                  | platform latencies, timestamp lead, scheduler margin and misses, input-to-sound delay, timestamp stability                                                                     |
| `run_calibration` | `tapOffsetMs?` (-150..150), `attempts?` (1..4), `apply?` | synthetic-tap calibration: median, spread, error, stability, `trust`                                                                                                           |

### Judging stats (`run_autoplayer`, `get_stats`)

`counts` (perfect, good, miss, wrong, stray, skipped = notes that were not judged: the other layout's, and the ones in flight when the layout was switched mid-song), `score`, `maxCombo`, `offsetsMs` (n, mean, spread = population sigma, meanAbs, median, p25, p75, min, max; negative = early, the audio calibration already subtracted), `histogram` (20 bins of 10 ms from -100 to +100, outside values clamped into the end bins, as on the results card), `holds` (in chart, completed, dropped), `bigNotes` (in chart, paired, lone) and `run`.

`run.expectedMeanOffsetMs` is `offsetMs - audioMs`: a player shifted by +30 ms with calibration 0 should read +30; with calibration 30 it should read 0. Fairness test: shifted players must read shift minus calibration, and the spread should stay far below the 40 ms Perfect window.

**Player jitter.** The automated player is a main-thread timer; when a frame runs long (the paper highway does at times) a press goes out late and is judged late, correctly. `run.playerLateOver2ms` and `run.playerMaxLateMs` say how many presses the player itself sent late. When that is above 0 read the **median** and quartiles, not the mean or sigma.

### Timing readout (`read_timing`)

`audio` (state, sample rate, base and output latency, graph latency; output latency reads 0 before the stream runs), `outputTimestamp.currentTimeLeadMs` (how far `currentTime` runs ahead of the platform's output timestamp), `scheduler` (queue margin min/mean, notes, misses), `heardMinusOutputLatencyMs` (the library's heard time minus `currentTime - outputLatency`: how far the two latency sources disagree), `inputToSound` (only after key presses this page: mean, handler and graph-ahead parts; an estimate, nothing is measured at a speaker), `timestampStable`, `timestampReason` and `timestampStats` (an `engine.time.watch({ since })` over the last `stabilityMs`, read from the map's own record).

### Calibration with synthetic taps (`run_calibration`)

Plays the calibration click track on the engine's own calibration path and sends Space taps `tapOffsetMs` after each click (8 counted taps after 4 count-in clicks, about 7 s). Returns the engine's median and spread, `errorMs` (median minus the requested offset) and `stable`, `reason` and `stats` (the library's `engine.time.watch({ since })` from the first counted tap to the last). `trust` is true only when an attempt was stable. An unstable attempt is repeated (default up to 3, 1.5 s apart); `earlierAttempts` lists the discarded ones. `apply: true` applies the median only when the run was stable. Not while a game runs. Visual calibration is not offered: it needs the on-screen flash and a person's eyes.

A caveat that belongs to the method: the taps are timed with `engine.time.performanceAt`, the same map the game judges with, so the run checks the game's own arithmetic and a steady mapping, and cannot tell if the platform's report is wrong about a real speaker.

**Stability** (`stable`, `reason`, `stats`, `timestampStable`): `engine.time.watch({ since })` of `@audiorective/core`. It is false when the platform's output timestamp stepped (a persistent jump of 6 ms or more) or slewed faster than 1.5 ms/s inside the window, or the context was not running. A calibration's window starts at its first counted tap, so the step right after a stream restart (before the taps) does not count; a step during the taps does. `reason` is the library's sentence (`stepped 170.2 ms, 0.4 s ago`, `slewing 3.9 ms per second`, `steady: spread 0.3 ms ...`) and `stats` its numbers in seconds (`pairs`, `duration`, `spread`, `step`, `slew`, `sinceStep`). A steady stream wobbles by a few ms; after the audio stream restarts it can step 100 to 200 ms and slew for seconds. The app has no thresholds of its own.

## Checked

Every tool was called through the real path (`scripts/mcp-client.mjs` to the stdio server to the page): on the drum layout the automated player scores 120/120 Perfect (mean offset 0.05 ms, sigma 0.04 ms, score 37200), the same as the player started by hand. The judging, calibration and layout-switch rules the tools report are covered by `tests/` (see the README).
