# Earshot Gallery for agents (MCP)

An agent can walk the visitor, change the mix, carry the radio, mount and unmount the console and the scene, and **measure what the visitor hears** (a stereo capture of the master output, returned as numbers).

## Connect

1. Build the packages the app imports once in a fresh worktree: `pnpm --filter @audiorective/mcp --filter @audiorective/recorder build`.
2. Start the app: `pnpm --filter @audiorective/earshot-gallery dev` (http://127.0.0.1:5398/).
3. Add the server to the agent (it needs Node.js; the server listens on `ws://127.0.0.1:7777`):

   ```sh
   claude mcp add earshot-gallery -- npx -y @audiorective/mcp@next --port 7777 --wait-ms 30000
   codex mcp add earshot-gallery -- npx -y @audiorective/mcp@next --port 7777 --wait-ms 30000
   ```

   To run the server of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

4. Open **http://127.0.0.1:5398/?mcp** (the tools are off without `?mcp`; `?mcp=7790` picks another port). The page reconnects by itself, so the order of steps 2 to 4 does not matter. Only one page is served at a time (the newest wins).
5. A browser keeps audio suspended until someone clicks the page: click 「Start listening」 once, or call `start_listening` (it answers with an error asking for a click when the browser still blocks it). `audiorective_status` (added by the server) says which page you drive and whether audio runs.

**On the public site**, open `https://audiorective.rytho.ai/showroom/apps/earshot-gallery/?mcp` and add `--allow-origin https://audiorective.rytho.ai` to the command: the server accepts only pages from this machine by default. Chrome asks once whether the page may reach apps on this device; choose Allow.

## Coordinates

Metres, +Y up, **-Z is north**, +X east, room centre `(0, 0)`, walls at +-4. The visitor starts at `(0, 3)` facing north; the head (the listener) is 1.6 m up. Headings are compass degrees: 0 north, 90 east, 180 south, 270 west (clockwise from above). An exhibit's `angleFromFacing` is relative to where the visitor faces: 0 ahead, 90 right, -90 left, +-180 behind. Fixed places: fountain `(-2, -1)` (sound at y 0.9), turntable `(1.3, -1.2)`, table `(0, -3)`, bird on an ellipse of 3 x 2 m at 2.8 to 3.2 m up, one lap in 6 s.

Every result is JSON text in `content`. A refused call has `isError` and says what to fix; nothing is changed when a call is refused.

## Tools

| Tool                  | Input                                                                | Returns / does                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `audiorective_status` | none                                                                 | (added by the server) the page you drive and whether audio is `running` or `suspended`. Call it first.                                                                                                                                                                                                                                                                                                                         |
| `list_exhibits`       | none                                                                 | Each exhibit: `position` (world metres of its sound), `facing` (the exhibit's +Z, the radio's cone axis), `volume` 0..1, `muted`, `distance` and `angleFromFacing` from the head, `inScene`, the radio's `parent` (`turntable`/`table`). Also `visitor` (x, z, headY, headingDeg), `view`, `consoleMounted`, `sceneMounted`, `selected`, `audio`, `started`, `shellTime`. With the scene left only volume and mute are listed. |
| `move_visitor`        | `x?`, `z?` (within +-3.6), `heading_deg?` or `face?` (an exhibit id) | Puts the visitor there (instantly; the listener anchor is snapped, so the sound jumps too), turns it, waits until the browser's listener has caught up, returns the new `list_exhibits` plus `listenerErrorMetres`. Omit x/z to turn in place. `face` wins over `heading_deg`.                                                                                                                                                 |
| `set_volume`          | `id` (`radio`, `bird`, `fountain`), `volume` 0..1                    | What the console slider writes. Works with the console unmounted. Out of range is refused, not clamped.                                                                                                                                                                                                                                                                                                                        |
| `set_muted`           | `id`, `muted` boolean                                                | What the console mute button writes.                                                                                                                                                                                                                                                                                                                                                                                           |
| `move_radio`          | `to`: `table` or `turntable`                                         | Does what a drop does: the shell's snap onto the target, then the app's reparent (`attach`, world pose kept). Returns the radio's world position before and after the reparent and its new parent. The same call the real drag and key B end in.                                                                                                                                                                               |
| `set_console`         | `mounted` boolean                                                    | Mounts or unmounts the React console. Sound and values do not depend on it. Returns whether the DOM has it.                                                                                                                                                                                                                                                                                                                    |
| `set_scene`           | `entered` boolean                                                    | Leaves the gallery (plain page) or enters it again (a fresh scene on the same engine). Sound never stops. Tools that need the scene refuse while it is left.                                                                                                                                                                                                                                                                   |
| `set_bird_present`    | `present` boolean                                                    | Takes the bird out of the scene (it goes silent) or puts it back.                                                                                                                                                                                                                                                                                                                                                              |
| `set_view`            | `view`: `firstPerson` or `topDown`                                   | Switches the camera. What you hear does not change.                                                                                                                                                                                                                                                                                                                                                                            |
| `start_listening`     | none                                                                 | Resumes audio and starts the three exhibits (what 「Start listening」 does).                                                                                                                                                                                                                                                                                                                                                   |
| `measure_hearing`     | see below                                                            | Records the master output in stereo and returns numbers.                                                                                                                                                                                                                                                                                                                                                                       |

### measure_hearing

`{ seconds?: 0.25..60 (4), solo?: "all" | "each" | "radio" | "bird" | "fountain", window_ms?: 100, series?, fit_period?, fit_range?: [3, 20], hold_bird?: true | [x, y, z], during?: { at_sec, tool, args? } }`

- `levels`: `leftDb`, `rightDb` (RMS, dBFS), `diffDb` = left minus right (positive means louder in the left ear), `balance` -1 (right only) to +1 (left only). Centred means `diffDb` near 0.
- `jump`: largest sample-to-sample step on either channel (linear, full scale 1), where (`atSec`), the loudest sample (`peak`), `maxOverPeak`, and the 99.9th percentile step. `longestSilenceMs`: longest run where both channels stay under -80 dBFS (a music loop has zero crossings of well under 1 ms).
- `solo`: the other exhibits are silenced in the master for the capture only and restored after. `"each"` captures the three in turn (3 x `seconds`) and returns `totalDb`, `loudest` and the ranking. Unsoloed `"all"` is what the visitor hears.
- `series: true` adds per-window `leftDb`, `rightDb`, `diffDb`. `fit_period: true` fits the period of the left-minus-right curve (search `fit_range` seconds) and returns it in audio seconds and in the shell's own seconds with the share of variance explained; a curve with no repeat explains about 0.
- `hold_bird`: freezes the bird where it is (or at `[x,y,z]`) for the capture, to compare with it flying.
- `during`: calls another tool of the page `at_sec` seconds into the capture (for example `move_radio`). `events` then lists, for that moment and for any real drop (a drag or key B) during the capture, the largest jump and longest silence within 50 ms against before and after, and the levels either side.
- `shellSecondsPerAudioSecond`: below 1 when the page renders slowly (the shell clamps each frame to 0.1 s, so a 10 fps headless browser runs the turntable and bird at about 0.9 of real time).

## Example: walk to the fountain, face it, measure

```
move_visitor { "x": -2, "z": 0.2, "face": "fountain" }      -> fountain distance 1.39 m, angleFromFacing 0
measure_hearing { "solo": "each", "seconds": 4 }            -> totalDb per exhibit, loudest, and diffDb ~ 0 for the fountain
move_radio { "to": "table" }
move_visitor { "x": 2.3, "z": -1.2, "heading_deg": 270 }
measure_hearing { "solo": "radio", "seconds": 18, "series": true, "window_ms": 250, "fit_period": true, "fit_range": [4, 16] }
```

At the default volumes the radio is louder than the fountain even from 1.4 m away from the fountain (radio -26.4 dB, fountain -33.7 dB total): "the fountain is the loudest" needs `set_volume` or a closer stand.
