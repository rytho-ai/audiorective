# Glass kit

The glass people of [Glass Singer](../glass-singer/README.md), [Glass Drum](../glass-drum/README.md) and [Glass Bass](../glass-bass/README.md). Private to these apps, not published, and not an app itself.

| File             | Holds                                                                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/human.ts`   | `Human`: a person with skeleton, face and cloth, posed from code. Arms and legs reach for points, finger pads touch them.                  |
| `src/glass.ts`   | The glass: it bends the picture behind it, mirrors the studio lights, frosts for cloth. `LOOKS` are the colours.                           |
| `src/pass.ts`    | `GlassPass`: draws a scene in two steps, solid things first, glass over them. Use it with your own camera and lights.                      |
| `src/stage.ts`   | `Stage`: a ready room with lights, floor and gliding camera views, on top of `GlassPass`.                                                  |
| `src/picture.ts` | `pictureButton`: high or low picture quality by a button, remembered for all glass apps. Nothing changes the quality by itself.            |
| `src/agent.ts`   | Helpers for tools an agent can play with, served when the address has `?mcp`.                                                              |
| `assets/*.bin`   | Two bodies in two outfits each.                                                                                                            |
| `tools/`         | `build_human.py` builds the bodies; `viewer.ts` with `index.html` is a bench to look at them: `pnpm --filter @audiorective/glass-kit dev`. |

A pose goes from the hips outwards and is written as directions in the room, in metres:

```ts
const him = await Human.load({ url: man, look: LOOKS.ice });
him
  .reset()
  .hips(new Vector3(0, -0.02, 0))
  .spine(0.05)
  .head(-0.02, 0.3);
him.arm("R", wrist, elbowPole, him.handFrame("R", fingers, palm)); // returns how many metres it falls short
him.bendTo("R", "index", point, { skin: true }); // bends a finger until the skin of its tip is there
him.face({ smile: 0.3 }, jaw, gaze).breath(0.7);
him.finish();
```

| To                          | Use                                                                                                                                                                                                                              |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| put a finger on a point     | `bendTo(side, finger, point, { skin, curl, side })`: all five, the thumb also turning at its root; a small move of the point is a small move of the finger. `touch()` searches from a start you give, `finger()` sets the bends. |
| know where a finger touches | `skinPad(side, finger)` on the skin, `pad(side, finger)` near the bone                                                                                                                                                           |
| say how far the elbow hangs | `arm(side, wrist, him.elbow(side, wrist, lift), hand)`: `lift` 0 hangs, 1 is raised level                                                                                                                                        |
| find the mouth              | `mouth.center`, `mouth.L`, `mouth.R` in the resting body; `carry("head", mouth.center)` is where it is now                                                                                                                       |
| shape a wind player's mouth | `face({ closed, puff, corners, buzz })`: lips shut from corner to corner, both cheeks full, corners firm, lips forward (swing `buzz` from -1 to 1)                                                                               |
| keep a slow machine in time | `Quality`: `if (quality.step(dt)) resize()`, with `quality.scale` in the pixel ratio. `Stage` has its own.                                                                                                                       |

The normals turn with the face shapes, or glass would not show them. Skin and shirt move with up to eight bones a point, so that cloth does not tear at a raised arm; `skinIndex` and `skinWeight` hold the four strongest, for shadows and for code that reads them.

## Sources

The base mesh, targets, rig and weights are MakeHuman's, from [mpfb2](https://github.com/makehumancommunity/mpfb2) (`src/mpfb/data`), released under CC0 1.0. `build_human.py` reads that data only; hair, clothes, hems and the breathing shape are made there. No GPL code is used.
