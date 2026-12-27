# Glass Bass development

[Back to Glass Bass](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `H` to reopen it and `Esc` to close it.

- Pointer: click a string near the pickups for an open note; press on the neck to fret, and drag along it to slide.
- Keys: `A` `S` `D` `F` pluck E A D G, `Z` `X` `C` `V` play muted notes, `1` to `0` held sets the fret (Shift adds 10). Changing the number while a string key is down hammers on or pulls off.
- MIDI: **Connect MIDI** listens to every input. Each note goes to the string and fret nearest the hand.

## Layout

| File                | Holds                                                           |
| ------------------- | --------------------------------------------------------------- |
| `src/bass-model.js` | The four strings and two pickups. No imports: worklet and Node. |
| `src/audio.ts`      | Clips, `MidiToCv` per string, the module and the effect chain.  |
| `src/score.ts`      | The two pieces and their plan in seconds.                       |
| `src/fingering.ts`  | String, fret and fingers for a line. Pure.                      |
| `src/bass.ts`       | The instrument and the amplifier in 3D.                         |
| `src/player.ts`     | Where the two fingers are at song time `t`.                     |
| `src/bassist.ts`    | The glass player: stance, both hands, head and face, strap.     |
| `src/stage.ts`      | Backdrop, lights, floor, amplifier glow and camera views.       |

The body, the glass and the skeleton come from `apps/glass-kit`, imported by relative path. `tune` in `src/bassist.ts` holds the shape of the two hands on this bass; the bassist tests are what it has to satisfy.

A bass-local point is in metres: the bridge saddles at x = 0, the nut at x = 0.864, +y toward the thick E string, z out of the front.

`window.glass` has `duration`, `at(songSeconds)` (draws that instant; returns where the fingers are meant to be and, in `short`, the metres left), `screenOf(string, fret)` and `status()`.

## Run locally

Run `pnpm --filter @audiorective/glass-bass dev` and open http://127.0.0.1:5426/ after building dependencies with `pnpm --filter "@audiorective/glass-bass^..." run build`.

## An agent as the bassist

Open the page with `?mcp` and start the relay as [docs/mcp.md](../../docs/mcp.md) describes. `bass` tells the range, `play_bass` takes a line and checks all of it before a note sounds, `stop` ends it. The bassist chooses strings, frets and fingers.

## Build and test

```sh
pnpm --filter @audiorective/glass-bass typecheck
pnpm --filter @audiorective/glass-bass test --run
pnpm --filter @audiorective/glass-bass build
```

`tests/body.ts` runs the real body file through both pieces in Node: pads on their points, reach, no jumps at 240 frames a second, nothing into the bass, the thumb behind the neck.

With the dev server running, two checks use real Chrome: `node tests/e2e.mjs` drives the page, and `node tests/render.mjs [folder]` renders both pieces through the audio graph offline, checks the pitch of every note and writes WAV files into the folder.
