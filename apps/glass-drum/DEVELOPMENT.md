# Glass Drum development

[Back to Glass Drum](./README.md)

## Playing and setup

Click or tap a drum in the scene; the place you hit changes the sound, and a fast pointer is a louder stroke. The pads under the stage show the keys. Hold V (or the foot button) to lift the hi-hat foot. P plays or pauses the piece, H opens the guide. MIDI pad listens to every input with General MIDI percussion numbers; controller 4 moves the hi-hat pedal.

## Where things are

| File               | What it holds                                                              |
| ------------------ | -------------------------------------------------------------------------- |
| `src/kit-model.js` | The sound. Plain JavaScript with no imports; it also runs in Node.         |
| `src/kit.ts`       | The kit in three dimensions, its contact points and its movement.          |
| `src/sticking.ts`  | Which limb plays which hit.                                                |
| `src/motion.ts`    | Stick, beater and pedal positions at any time.                             |
| `src/player.ts`    | Draws the sticks. A player's hands attach to `sticks`, the feet to `feet`. |
| `src/drummer.ts`   | The glass drummer: seat, grip, back, head, eyes and feet.                  |
| `src/stage.ts`     | Backdrop, lights, the glass pass and the four views.                       |
| `src/songs.ts`     | The two pieces.                                                            |

`window.glass.at(seconds)` draws that instant of the chosen piece and returns the four contacts; `window.glass.status()` reports the transport and the output level.

## Run locally

Run `pnpm --filter @audiorective/glass-drum dev` and open http://127.0.0.1:5425/ after building dependencies with `pnpm --filter "@audiorective/glass-drum^..." run build`.

## An agent as the drummer

Open the page with `?mcp` and start the relay as [docs/mcp.md](../../docs/mcp.md) describes. `drum_kit` names the pieces, `play_drums` takes a part and checks all of it before a note sounds, `stop` ends it.

## Build and test

`pnpm --filter @audiorective/glass-drum test --run` checks the sticking, that every stroke lands on its note, the hi-hat and the cost of the model. `tests/drummer.test.ts` checks that the drummer's hands and feet reach (120 Hz), that arms, hands and legs stay out of the kit and the body, that nothing jumps (240 Hz), that the sticks stay in the fingers with an unbroken wrist, and that hands played live never leave a stick behind. Then `typecheck` and `build`.

## The drummer's arms

The stick decides the hand: `FULCRUM` and `ACROSS` in `src/drummer.ts` fix where the stick lies in the palm, and the fingers are curled around it once at load. The elbow is chosen per frame by scoring the circle it can swivel on (straight wrist, hanging by the side, clear of the chest) and averaging the good places. A change to the stick paths in `src/motion.ts` changes how the wrists look: run the tests and read the wrist-bend line they print.
