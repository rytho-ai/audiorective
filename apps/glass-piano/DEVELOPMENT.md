# Glass Piano development

[Back to Glass Piano](./README.md)

## Playing and setup

On your first visit, start playing from the guide or choose Explore first to enter silently. Press `?` to reopen it and `Esc` to close it.

Play the score or switch to free play. Use A W S E D for consecutive notes and hold Space for sustain. Buffer voices use live expression for release control. Open View to show the mechanism, change the camera or hide the pianist.

## Where things are

| File               | Holds                                                                                          |
| ------------------ | ---------------------------------------------------------------------------------------------- |
| `src/player.js`    | One moment of the playing, without a browser: hands, keys, body. The page and the tests use it |
| `src/motion.js`    | Where the hands and fingers are to be                                                          |
| `src/fingering.js` | Which finger takes which note                                                                  |
| `src/pianist.js`   | The glass man, posed to reach those points                                                     |
| `src/glass.js`     | What the app changes in the kit's glass, and the backdrop                                      |
| `src/drape.js`     | Lays his shirt over his lap, once, when he sits down                                           |
| `src/shoes.js`     | His shoes, made around the kit's bare feet                                                     |
| `src/room.js`      | The grand around the keyboard, the bench and the floor                                         |
| `src/shape.js`     | The outlines the grand is cut from, made thick with rounded edges                              |
| `src/sheet.js`     | The page on the music desk, engraved from the score of the piece                               |
| `src/main.js`      | Page, keyboard, sound, cameras                                                                 |

The resolution follows the glass kit's `Quality`.

Where a hand has to go for a key its fingers cannot reach is worked out on a fixed grid of the score and evened out over time (`createReach` in `src/player.js`), so any instant can be drawn in any order and the wrist never twitches.

## Film hook

`window.people` draws any instant of a piece and holds it at full resolution. `at(seconds, camera?, piece?)` takes `camera` as `{ from, to, fov }` in metres of the room and returns the contacts, the metres each sounding finger is off its key. `show(view)`, `release()`, `pieces` and `song()` complete it: `song()` gives the second of the piece that belongs to an audio-context time while it plays.

## Run locally

Run `pnpm --filter @audiorective/glass-piano dev` and open http://127.0.0.1:5419/ after building dependencies with `pnpm --filter "@audiorective/glass-piano^..." run build`.

## Build and test

`pnpm --filter @audiorective/glass-piano test -- --run` runs the player's tests in Node: contacts over both pieces at three tempos, no jumps between pictures, the fingering, the shirt over the lap, the shoe on the pedal, and the lid on its stick.

Build with `pnpm --filter @audiorective/glass-piano build`. Serve `dist/` directly or run `pnpm --filter @audiorective/glass-piano smoke` to exercise it in Chromium. Install the browser once with `pnpm exec playwright install chromium` from the repository root.

The piano runs in an AudioWorklet on HTTPS or localhost. Test all three actions in free play, then switch actions during a piece and release sustain while holding a key.
