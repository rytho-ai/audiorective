# RACK for agents (MCP)

An agent drives the rack through `@audiorective/mcp`. It needs no access to the page: every tool goes through the same
`PatchStore.dispatch` commands as the mouse, and a refused command comes back as an error result with the store's reason.

## Start

1. Dev server (already running for the trial): `http://127.0.0.1:5394/`.
2. Register the relay with the agent (it speaks MCP over stdio and opens a WebSocket on `127.0.0.1:7792` for the page):

   ```sh
   claude mcp add rack -- node <worktree>/packages/mcp/dist/cli.js --port 7792
   ```

   Flags are `--port` and `--wait-ms` (double dash, `--name value` or `--name=value`); `--help` lists them all. The relay reads its command line strictly: an unknown flag such as `-port` prints the usage and exits with status 2.

3. Open the page with the port in the URL: **`http://127.0.0.1:5394/?mcp=7792`**. Without `?mcp=` the page opens no socket.
4. Audio starts only after a person clicks or presses a key on the page (browser rule). An agent cannot do that:
   `engine_state` says so and `listen` refuses until the context runs. Click the page once before the trial.

A newer page replaces an older one at the relay, so keep one tab on `?mcp=7792`.

## Tools (20)

Signal convention: audio is -5..+5 V, pitch is 1 V per octave with 0 V = C4, gates are 0 V / 10 V. Jacks are written `moduleId.jackId`
(`m3.saw`); knobs are `moduleId.knob` (`m4.cutoff`). Any output can go to any input; a feedback loop needs an ECHO in it.

| Tool                  | Made by                       | Does                                                                                                             |
| --------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `audiorective_status` | relay                         | which page is driven, audio state                                                                                |
| `describe_params`     | `paramTools`                  | every knob: label, value, min, max, step                                                                         |
| `set_params`          | `paramTools`                  | set knobs `{values:{"m3.cutoff":800}}`; range-checked, nothing clamped; each write is one undoable `setValue`    |
| `read_patch`          | hand                          | modules, knob values, cables, settings, file state, undo state, hints                                            |
| `list_module_types`   | hand (from `SPECS`)           | 13 types: jacks (direction, mono/poly, signal kind), knobs (range, unit, default)                                |
| `add_module`          | hand                          | `{type, row?, slot?, values?}`                                                                                   |
| `remove_module`       | hand                          | `{id}`                                                                                                           |
| `move_module`         | hand                          | `{id,row,slot}`                                                                                                  |
| `connect`             | hand                          | `{from:"m2.saw", to:"m3.in"}`                                                                                    |
| `disconnect`          | hand                          | `{id:"c7"}`                                                                                                      |
| `set_clock`           | hand                          | `{tempo?, run?}`                                                                                                 |
| `list_patches`        | hand                          | factory and saved patches                                                                                        |
| `load_factory_patch`  | hand                          | `{id}` bass, pad, drone, bleeps, keys                                                                            |
| `new_patch`           | hand                          | empty rack `{name?}`                                                                                             |
| `save_patch`          | hand                          | `{name}`; never overwrites                                                                                       |
| `load_patch`          | hand                          | `{id}`                                                                                                           |
| `undo`, `redo`        | hand                          | one step                                                                                                         |
| `engine_state`        | hand (+ `audioBlockedResult`) | audio state in words, rate, clock, peak, underruns, CPU                                                          |
| `listen`              | hand (package recorder)       | `{ms}`: peak and RMS dBFS, partials with note names, centroid, bands, and per cable the peak volts at its source |

Counts: 1 relay, 2 `paramTools`, 17 hand-written. Details and request/response transcripts: `measure/p7-mcp-client.mjs`
(`node measure/p7-mcp-client.mjs exercise|build 7792` starts a relay and runs the scenario through a real MCP client).
