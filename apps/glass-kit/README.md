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
him.touch("R", "index", point); // bends one finger until its pad is there
him.face({ smile: 0.3 }, jaw, gaze).breath(0.7);
him.finish();
```

## Sources

The base mesh, targets, rig and weights are MakeHuman's, from [mpfb2](https://github.com/makehumancommunity/mpfb2) (`src/mpfb/data`), released under CC0 1.0. `build_human.py` reads that data only; hair, clothes, hems and the breathing shape are made there. No GPL code is used.
