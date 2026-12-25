# Guitar Studio — Classic Rig: agent tools (MCP)

An agent can read and set the whole rig, manage presets and scenes, play the test input and check, with numbers, that the sound
is what it asked for. Built on `@audiorective/mcp` (see `docs/mcp.md`); the tools live in `src/mcp.ts`, the measurements in
`src/engine/measure-agent.ts` and `src/engine/analyse.ts`. Opt-in: nothing connects unless the URL has `?mcp`.

## Connect

1. Build the packages the app imports once in a fresh checkout: `pnpm install && pnpm --filter "@audiorective/guitar-studio^..." build`.
2. Start the dev server: `pnpm --filter @audiorective/guitar-studio dev` (port 5399), and open
   `http://127.0.0.1:5399/guitar-studio/?mcp` in a browser (`?mcp=<port>` if the MCP server uses another port than 7777). Click the page once
   (browsers keep audio paused until a click; `play_test` and `measure_live` tell the agent if that has not happened).
3. Add the MCP server to the agent (it needs Node.js):

   ```sh
   claude mcp add guitar-studio -- npx -y @audiorective/mcp@next --port 7777
   codex mcp add guitar-studio -- npx -y @audiorective/mcp@next --port 7777
   ```

   To run the server of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

   The server speaks MCP over stdio to the agent and a WebSocket on `127.0.0.1:<port>` to the page; it waits up to 10 s
   (`--wait-ms`) for the page, and `tools/list` is empty until the page is open. Only one page at a time (the newest wins).

4. The agent calls `audiorective_status` first (added by the server: which page, whether audio runs), then `describe_gear` and `read_rig`.

**On the public site**, open `https://audiorective.rytho.ai/showroom/apps/guitar-studio/?mcp` and add `--allow-origin https://audiorective.rytho.ai` to the command: the server accepts only pages from this machine by default. Chrome asks once whether the page may reach apps on this device; choose Allow.

Without an agent: `node apps/guitar-studio/scripts/mcp-steps.mjs --port 7777 steps.json` is a small MCP client (stdio, the same path an
agent takes) that lists the tools and runs `[{ "tool": "...", "args": {...} }, ...]`, printing each result.

## Results are JSON text

Every tool returns its result as JSON text in `content`. The bridge does not send `McpToolResult.data` to the agent (the type's own
comment says "Not sent to the agent"; `docs/mcp.md` lists `data?` in the wire table without saying so), so nothing is put there.
A failure has `isError: true` and `{"error": "..."}` naming the allowed range or the valid names. Nothing is clamped: an
out-of-range knob is refused and nothing changes.

## Tools

| Tool                                                               | Does                                                                                                                                                                                                                       |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `describe_gear`                                                    | Pedal types, every knob's min, max, unit, default; amp, input, cab mic; the test notes.                                                                                                                                    |
| `read_rig`                                                         | The rig now: input source, gain, gate; chain in order with on/off and every knob `{value, unit}`; amp; cab mic; current preset (and `modifiedSinceSave`) and scene; the four scene slots; peak meters; processing latency. |
| `set_chain` `{order}`                                              | Order of pedal types, first to last. Unlisted pedals are removed, new ones added (default knobs, on). No clicks.                                                                                                           |
| `set_pedals` `{pedals:{id:{on?,knobs?}}}`                          | Bypass and knobs, in the shown units. A pedal not on the chain is refused (add it with `set_chain`).                                                                                                                       |
| `set_amp` `{gain,bass,middle,treble,master}`                       | Any subset. Gain/master 0-10, bass -12..12 dB, middle and treble -10..10 dB.                                                                                                                                               |
| `set_cab` `{position}`                                             | Mic 0 (cone centre, bright) .. 1 (grille edge, dark).                                                                                                                                                                      |
| `set_input` `{gain,gate}`                                          | Input gain -12..24 dB, gate -90 (off)..-30 dBFS. The live input itself is not switchable from a tool (needs the person's permission).                                                                                      |
| `play_test` `{riff?,pluck?}`                                       | Switch to the test guitar; start/stop the looping riff; pluck a note (`true` = next in the cycle).                                                                                                                         |
| `list_presets`, `load_preset` `{preset}`, `save_preset` `{name}`   | Presets are saved in the browser. `save_preset` stores the rig and its four scene slots; an existing name is overwritten.                                                                                                  |
| `list_scenes`, `store_scene` `{slot,on?}`, `switch_scene` `{slot}` | A scene is which pedals are on (slots 1-4). `store_scene` without `on` stores the current switches. Scenes switch pedals only: amp, cab and knobs are shared by the preset. Save the preset afterwards.                    |
| `measure_rig` `{source?,tests?,seconds?}`                          | Offline render (no audio needed, about 2 s), see below. `source` = `{preset?, scene?}`; omitted = the rig now.                                                                                                             |
| `compare_rigs` `{a,b,tests?,seconds?}`                             | Renders both on the same signals; returns both measurements, b minus a, the sample-by-sample difference and a verdict.                                                                                                     |
| `measure_live` `{seconds?}`                                        | Records the real output while it plays (needs audio running, riff on) and returns levels and tone.                                                                                                                         |

### What the measurements say

- `riff`: 6 s of the test riff through the rig. `levels`: peak, rms, crest (dBFS, dB). `tone`: `centroidHz` (brightness, higher is
  brighter), `rolloff85Hz`, `bandsDb` (power per band relative to the total, so loudness does not hide the shape).
- `harmonics`: a 220 Hz sine at -12 dBFS; `harmonicsDb` h2..h6 re the fundamental, `thdPercent` (how much it distorts: a clean rig
  reads a few percent, an overdriven one tens of percent).
- `echo`: a short A2 stab; `repeats` (onset time since the stab's onset, level re the stab), `spacingMs` (matches the Echo time knob
  within a millisecond, shown as `expectedMs`), `decayPerRepeatDb`. Onsets, not peaks: what follows the echo reshapes a loud stab and a
  quiet repeat differently, so their peaks sit milliseconds apart while their onsets keep the delay. `spacingMs: null` means no echo is audible.
- `compare_rigs`: `delta` is b minus a. `waveformDiffDb` is the rms of (a - b) re a on the same riff (about -200 = identical,
  near 0 or above = unrelated waveforms). `verdict` is `DIFFERENT: <reasons>` when the waveforms differ by more than -20 dB, the
  centroid moves 100 Hz, rms moves 1.5 dB, THD moves 3 points or only one side has an echo; otherwise `SAME`.

The offline render uses the same classes as the live rig (`measure_live` on the same scene agrees: scene "lead" peak -8.9 / rms -17.8
dBFS live against -8.9 / -17.9 offline; scene "clean" -13.4 / -26.5 against -13.4 / -26.3).

## A flow for "warm blues lead with a touch of echo, saved with a clean scene and a lead scene"

1. `describe_gear`, `read_rig`.
2. `set_chain` `["compressor","overdrive","echo","reverb"]`; `set_pedals` overdrive drive about 4.5, tone 4, echo time 380 ms, repeats 25 %, mix 22 %;
   `set_amp` moderate gain (scenes do not change the amp), treble down for warmth; `set_cab` about 0.2.
3. `store_scene` slot 2 `on` all four (lead); `store_scene` slot 1 `on` `["compressor","reverb"]` (clean); `save_preset`.
4. `compare_rigs` `{a:{preset, scene:1}, b:{preset, scene:2}}`: verdict `DIFFERENT`, with level, THD and echo spacing numbers as the proof.
5. Optionally `play_test` `{riff:true}`, `switch_scene`, `measure_live`.
