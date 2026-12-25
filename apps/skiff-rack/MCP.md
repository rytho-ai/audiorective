# RACK for agents (MCP)

An agent drives the rack through `@audiorective/mcp`. It needs no access to the page: every tool goes through the same
`PatchStore.dispatch` commands as the mouse, and a refused command comes back as an error result with the store's reason.

## Start

1. Dev server (already running for the trial): `http://127.0.0.1:5394/`.
2. Add the relay to the agent (it needs Node.js, speaks MCP over stdio and opens a WebSocket on `127.0.0.1:7792` for the page):

   ```sh
   claude mcp add rack -- npx -y @audiorective/mcp@next --port 7792
   codex mcp add rack -- npx -y @audiorective/mcp@next --port 7792
   ```

   To run the server of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

   Flags are `--port` and `--wait-ms` (double dash, `--name value` or `--name=value`); `--help` lists them all. The relay reads its command line strictly: an unknown flag such as `-port` prints the usage and exits with status 2.

3. Open the page with the port in the URL: **`http://127.0.0.1:5394/?mcp=7792`**. Without `?mcp=` the page opens no socket.
4. Audio starts only after a person clicks or presses a key on the page (browser rule). An agent cannot do that:
   `engine_state` says so and `listen` refuses until the context runs. Click the page once before the trial.

**On the public site**, open `https://audiorective.rytho.ai/showroom/apps/skiff-rack/?mcp=7792` and add `--allow-origin https://audiorective.rytho.ai` to the command: the server accepts only pages from this machine by default. Chrome asks once whether the page may reach apps on this device; choose Allow.

A newer page replaces an older one at the relay, so keep one tab on `?mcp=7792`.

## Tools (20)

Signal convention: audio is -5..+5 V, pitch is 1 V per octave with 0 V = C4, gates are 0 V / 10 V. Jacks are written `moduleId.jackId`
(`m3.saw`); params are `moduleId.param` (`m4.cutoff`). Any output can go to any input; a feedback loop needs an ECHO in it. MIDI·CV's jacks are named
as the library names them (`pitch`, `gate`, `velocity`, `trig`, `bend`, `mod`, `ccA`, `ccB`).

| Tool                  | Made by                      | Does                                                                                                                  |
| --------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `audiorective_status` | relay                        | which page is driven, audio state                                                                                     |
| `list_module_types`   | `rackTools` (`describe()`)   | 13 types: params (range, unit, scale, default), jacks (direction, signal, voices, depth), delaying paths              |
| `read_patch`          | `rackTools` + app `decorate` | modules and their params, cables (ids, voices), `problems`, `hints`; the app adds row, slot, settings, file, undo     |
| `add_module`          | `rackTools`                  | `{type, id?, params?}`; goes to the first free place, `move_module` places it                                         |
| `remove_module`       | `rackTools`                  | `{id}`                                                                                                                |
| `connect`             | `rackTools`                  | `{from:"m2.saw", to:"m3.in", depth?}`; `depth` is a gain on the cable (negative inverts)                              |
| `disconnect`          | `rackTools`                  | `{from, to}`                                                                                                          |
| `set_param`           | `rackTools`                  | `{param:"m3.cutoff", value}`; range-checked, nothing clamped; each write is one undoable `setValue`                   |
| `move_module`         | app                          | `{id,row,slot}`: where a module sits in the two-row case                                                              |
| `set_voices`          | app                          | `{module, voices}`: the Voices knob of a MIDI·CV module (the library's `voices` param, limited here to this rack's 8) |
| `set_clock`           | app                          | `{tempo?, run?}`: the global clock                                                                                    |
| `list_patches`        | app                          | factory and saved patches                                                                                             |
| `load_factory_patch`  | app                          | `{id}` bass, pad, drone, bleeps, keys                                                                                 |
| `new_patch`           | app                          | empty rack `{name?}`                                                                                                  |
| `save_patch`          | app                          | `{name}`; never overwrites                                                                                            |
| `load_patch`          | app                          | `{id}`                                                                                                                |
| `undo`, `redo`        | app                          | one step                                                                                                              |
| `engine_state`        | app (+ `audioBlockedResult`) | audio state in words, rate, clock, peak, underruns, CPU                                                               |
| `listen`              | app (package recorder)       | `{ms}`: peak and RMS dBFS, partials with note names, centroid, bands, and per cable the peak volts at its source      |

Counts: 1 relay, 7 `rackTools`, 12 app tools (`move_module` and `set_voices` because the case and the rack's voice range are the app's; the clock, patch files and undo
because the store owns them; `engine_state` and `listen` because they ask the sound itself). Every edit reaches `PatchStore.dispatch` as the same command the mouse sends
(`applyRackEdit` in `src/patch/rack-patch.ts`). Request/response transcripts: `measure/p7-mcp-client.mjs`
(`node measure/p7-mcp-client.mjs exercise|build 7792` starts a relay and runs the scenario through a real MCP client).
