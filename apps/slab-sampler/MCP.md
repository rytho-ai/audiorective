# SLAB for agents (MCP)

An agent drives the device through `@audiorective/mcp`: the tools make the same edits as the keys and knobs, and a refused edit comes back as an error result
with the reason.

## Start

1. Dev server: `pnpm --filter @audiorective/slab-sampler dev`, then `http://127.0.0.1:5397/`.
2. Add the relay to the agent (it needs Node.js; MCP over stdio; it opens a WebSocket on `127.0.0.1:<port>` for the page):

   ```sh
   claude mcp add slab -- npx -y @audiorective/mcp@next --port 7777
   codex mcp add slab -- npx -y @audiorective/mcp@next --port 7777
   ```

   To run the server of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

3. Open the page with the bridge on: **`http://127.0.0.1:5397/?mcp`** (port 7777) or `?mcp=<port>` for another port. Without `?mcp` the page opens no socket.
4. Audio starts only after a person clicks or presses a key on the page (browser rule). Until then `gb_status` says the audio is not running and tools that need
   sound (`transport`, `play_pad`, `listen`, `resample`) refuse. Click the page once.

**On the public site**, open `https://audiorective.rytho.ai/showroom/apps/slab-sampler/?mcp` and add `--allow-origin https://audiorective.rytho.ai` to the command: the server accepts only pages from this machine by default. Chrome asks once whether the page may reach apps on this device; choose Allow.

A newer page replaces an older one at the relay, so keep one tab on `?mcp`. Add `&fresh` to start from the factory sounds instead of the last saved project.

## Tools

The relay adds `audiorective_status` (which page is driven, audio state). The page adds:

| Tool                                                                           | Does                                                                                                                           |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| `gb_status`                                                                    | the whole device: audio, tempo, transport, chain, buses and effects, routing, sidechain, skip-back, saved project (call first) |
| `list_banks`, `list_pads`                                                      | the ten banks A-J and the 16 pads of one bank with mode, bus, gain, pitch, mute group, region                                  |
| `set_pad`                                                                      | one pad: mode, latch, reverse, bus, gain, pitch, mute group, region                                                            |
| `set_bus`, `set_routing`, `set_sidechain`                                      | the effects and their knobs, serial or parallel and the DRY join, the key pad that ducks BUS 2                                 |
| `write_pattern`, `read_pattern`, `copy_pattern`, `set_chain`, `switch_pattern` | the 16 patterns as step strings (`x` hit, `X` accent, `1`-`9` velocity), the chain, which one plays                            |
| `transport`, `set_tempo`                                                       | play, play the chain, stop; tempo and swing                                                                                    |
| `skipback_info`, `skipback_save`                                               | what the always-on capture holds per bar, and keeping whole bars on a pad (a silent take is refused)                           |
| `chop`, `resample`                                                             | slice a pad onto the next pads (equal or transients), record 1, 2 or 4 bars of the master onto a pad                           |
| `save_project`, `load_project`                                                 | the browser's saved project                                                                                                    |
| `play_pad`, `listen`, `render`                                                 | measure that it sounds: one pad through its bus, the live master, or an offline render of the project                          |

Each tool's schema and description come with the relay's tool list.
