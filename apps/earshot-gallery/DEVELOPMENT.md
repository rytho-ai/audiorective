# Earshot Gallery development

[Back to Earshot Gallery](./README.md)

## Playing and setup

Walk a small night gallery with headphones on. Three exhibits make sound (a radio on a turntable, a bird circling overhead, a fountain) and each sound comes from
where the exhibit is, relative to where you are and which way you face. Pick the radio up and carry it to the table, and its sound moves with it. A React console
(volume, mute, pick) can be unmounted and remounted without the sound noticing, and an agent can drive and measure the whole thing over MCP.

```
pnpm --filter @audiorective/earshot-gallery dev     # http://127.0.0.1:5398
```

Build the packages the app imports once first: `pnpm --filter @audiorective/core --filter @audiorective/react --filter @audiorective/threejs --filter @audiorective/mcp --filter @audiorective/recorder build`.
Wear headphones: the left/right and front/back cues are binaural. Either entry button starts audio. `?mcp` (or `?mcp=<port>`) opens the agent bridge, see below.

## Jump Remix

The first visit opens How to play. Press H or select How to play to reopen it. Escape dismisses the guide without changing the mix.

Click a record or its matching button, or press 1–4 to jump directly to drums, bass, keys or vocals. For free movement use WASD and Space.
Only landing a jump on a record toggles it. Its rim lights up while it plays. R resets the character and restores drums, bass and keys.
Gallery returns to the previous listening position. Enter again from the gallery toolbar for a fresh mix.

The records play eight bars from bar 25 at 82 BPM. An electric piano answers the original synth on the keys record.

Click the five ivory bars or press 5–9 to jump to a C minor pentatonic note. Jump onto the tape recorder (click it or press T) to start or stop recording on landing. L and Record keys switch recording immediately. The recorder shows each note by pitch and timing. The playhead and key lights follow the audio. Only ivory key landings repeat every four bars with their original timing. Stop recording to play over the loop. Clear removes the recorded notes without changing the records. Recording stops at twelve notes. Reset and leaving remix mode discard the loop.

All four records loop on one audio clock. Each landing fades a gain without moving playback. The spatial bird and fountain stay audible.
In the top bar, switch between chirps and owl calls or between fountain and surf. Music only fades both out.
Click the pool or press P to dive in. The records and keys sound muffled with a short echo underwater. Swim with WASD or tap a point on the water. Space or P jumps back to shore. You can also jump from the water straight to a record or the recorder.
Click the bird or press B to call it over. It follows you with its spatial sound until you release it. Music-only stays active until toggled off. Each record’s inner ring follows its own signal level. These changes preserve gallery volume and mute settings.
Gallery mode restores the original directional radio (24–32 seconds).

## Explore Gallery

| Input                                       | Does                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------------- |
| `W A S D`                                   | walk                                                                       |
| `← → ↑ ↓`, or drag the background           | turn and look                                                              |
| `V`, or the First person / Overhead buttons | switch between first person and the top-down view                          |
| click an exhibit                            | pick it (its label grows, the console row follows)                         |
| drag the radio onto the table               | carry it there; `B` carries it back to the turntable                       |
| Hide bird / Show bird                       | take the bird out of the scene (it goes silent) or back                    |
| Leave                                       | leave; coming back puts you at the door, the radio stays where you left it |
| console sliders                             | volume; with a slider focused the arrows change it and walking keys pause  |

## How it uses the library

- `bindScene(gallery)` in `src/engine/scene.ts` is the whole binding between the shell and the engine. It calls `attach(engine, renderer)` once per scene, puts a
  `ListenerAnchor` on the visitor's head (not on the camera, so the top-down view does not move your ears), and a `PannerAnchor` as a child of each exhibit: the
  sound follows the object.
- `PannerAnchor` writes its panner only when the world pose changes and glides over a few milliseconds, so a moving bird and a spinning turntable are smooth with no
  app code. `snap()` is for jumps: the app snaps the radio's anchor when the radio is dropped (a jump of up to about a metre) and the listener's anchor when the
  visitor is teleported (the MCP `move_visitor` tool), so the sound arrives with the picture instead of gliding there.
- Carrying the radio is `Object3D.attach`: the shell snaps the radio's position onto the target, then the app calls `to.attach(radio)` (the world pose is kept)
  and the same anchor keeps working under its new parent. On the turntable the radio orbits and spins with it; on the table it is still.
- The radio has a sound cone (90 / 240 degrees, outer gain 0.2): walk round the back and it dulls. The panning model is HRTF, which is what gives the front/back
  cue on headphones; the price is that a moving source or a turning head stays slightly grainy and the browser takes about 23 ms to follow a head turn (the bird and
  fast turns are where you may hear it). Measurements and the `"equalpower"` trade-off: [what the panning model adds](../../docs/threejs.md#what-the-panning-model-adds).
- The engine (`src/engine/engine.ts`) is one `createEngine` for the page's life: it survives the console unmounting, the scene view being left and React
  StrictMode. App state that outlives a view (picked exhibit, console on, in the gallery) is `Cell`s in `engine.ui`; the React console reads them with `useValue`, and
  a non-React caller writes the same cells. `session` keeps what a fresh scene must restore: where the radio is, whether the bird is out.

## Mix

Each exhibit is loudest when you stand about a metre from it: from a metre away, in front of the radio, the radio leads the fountain by about 6 dB; at the fountain the
fountain leads the radio by about 7 dB; with the bird a metre away it leads by about 8 dB (measured with the `measure_hearing` tool, eight seconds per exhibit).
Distance falls off with the `inverse` model, reference distance 1 m.

## Agents

With `?mcp` the page offers tools to walk the visitor, set volume and mute, carry the radio, mount and unmount the console and the scene, and measure what the
visitor hears (a stereo capture of the master output, returned as numbers). How to connect and every tool: [MCP.md](MCP.md).

## Layout

- `src/shell/`: the three.js room, models, labels, HUD and input. It draws and reports input and makes no sound; [SHELL.md](SHELL.md) is its contract (coordinates, events, keys).
- `src/engine/`: the sound. `engine.ts` (graph, `ui` cells, start), `processors.ts` (exhibit strip, bird, fountain, master bus), `stems.ts` (radio and remix loops), `scene.ts` (the binding).
- `src/console/`: the React console. `src/mcp/`: the agent tools and the numbers behind `measure_hearing`.

## Verify playback

Run `pnpm --filter @audiorective/earshot-gallery typecheck`. Open the gallery and choose **Explore Gallery**. Walk toward the radio and turn around. Check that its apparent direction changes, then carry it to the table and listen from the original spot.
