# Gallery shell

The 3D UI and scene of Earshot Gallery: a night gallery with a radio on a turntable, a bird flying a loop, a fountain, an empty wooden table and a visitor with headphones. It draws the room, moves the visitor, reports input and shows what it is told to show. It makes no sound, imports no audiorective package and has no opinion about what a control does. The sound lives wherever you put it (the app, not `src/shell/`).

```tsx
import { GalleryView, ConsolePanel, ConsoleUnmounted, LeavePage, formatPose } from "./shell";

<GalleryView onReady={(g) => { const off = g.on("pick", ...); return () => off(); }} onLeave={() => ...}>
  <ConsolePanel ... />   {/* children land in the bottom-right console slot */}
</GalleryView>
```

## What it does and does not do

Does: build the scene, run the render loop, animate the turntable and the bird, walk and turn the visitor, switch views, raycast clicks, drag the radio, draw the HUD (the entry screen, wordmark, compass, view / bird / leave text buttons, hint line) and the in-scene museum labels.

Does not: play or analyse audio, decide volume or mute (it only dims what you tell it to), **change any object's parent** (see Drag and drop), change `radio.rotation` or `radio.scale`, or unmount itself (the leave button calls your `onLeave`).

## Coordinates and units

Metres. Origin = room centre on the floor, +Y up, **-Z is north** (the visitor starts facing it), +X is east. The room is 8 m x 8 m (walls at +-4), ceiling 3.5 m. `LAYOUT` in `shell/types.ts` holds every number below.

| thing       | where (world, at start)                                                                                                                                                                     |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| visitor     | (0, 0, 3.0), `rotation.y = 0` (facing north)                                                                                                                                                |
| `head`      | child of `visitor`, local (0, 1.6, 0): the ears, 1.6 m up                                                                                                                                   |
| turntable   | object origin (1.3, 0, -1.2), platter radius 0.9, platter top at y 0.24, one lap every 8 s, counter-clockwise seen from above (`rotation.y` grows)                                          |
| radio       | child of `turntable`, local (0.42, 0.24, 0) = world radius 0.42 from the turntable centre, so it orbits and spins with it                                                                   |
| bird        | object origin on an ellipse centred (0, 0), semi-axes 3 m (x) and 2 m (z), y = 3 + 0.2 sin(theta), so 2.8..3.2 m. One lap every 6 s; theta starts at -90 deg, i.e. (0, 3, -2), ahead of you |
| fountain    | (-2.0, 0, -1.0), basin radius 1.0, jets up to about 1.9 m. Fixed                                                                                                                            |
| table       | origin (0, 0, -3.0) on the floor, top at y 0.76, 1.3 x 0.8 m                                                                                                                                |
| `tableSpot` | child of `table`, local (0, 0.76, 0): the dashed amber outline, world (0, 0.76, -3.0)                                                                                                       |

Time zero: turntable angle 0, bird at theta -90 deg. `g.time()` is the shell clock in seconds (it advances by the frame `dt`, capped at 0.1 s, so it does not jump after a hidden tab).

The shell writes, every frame: `turntable.rotation.y`; `bird.position` and `bird.rotation.y` (the bird faces its flight direction; the wing flap and bank are in a child); `visitor.position`, `visitor.rotation.y`, `head.rotation.x`. It writes `radio.position` only while you drag it, while it snaps or returns (below), and on key B. The bird writes local values, so keep its parent at the scene (or any un-moved object) unless you want the loop to move with the parent.

## The head (listener) convention

`objects.head` is the ears. Its **world transform** is the listener: position = the point between the ears, **forward = -Z** (the three.js camera convention), up = +Y, right = +X. The first-person camera is placed at the same point and looks the same way, so what you see is what the listener faces. Pitch is `head.rotation.x` (positive looks up, limited to +-30 deg), yaw is `visitor.rotation.y` (positive turns left, 0 faces -Z). Read `head.matrixWorld` after the matrices are fresh (see Frame hooks).

`g.pose()` returns `{ x, z, yaw, pitch, heading }`; `heading` is the compass heading in degrees (0 = N = -Z, 90 = E = +X, clockwise from above).

## Views and keys

Two cameras, both updated every frame and exposed as `g.cameras.firstPerson` (fov 62, at the head) and `g.cameras.topDown` (fov 36, high at the south-east corner, looking at the room; the two walls between it and the room are hidden while it is active). The view text buttons and `V` switch with a 0.75 s blend. During a blend `g.activeCamera()` is an internal blend camera; otherwise it is one of the two. The visitor figure (body, head, headphones, view fan, the "You" label) is drawn only in the top-down view.

| input                | does                                                                                                |
| -------------------- | --------------------------------------------------------------------------------------------------- |
| W / S                | walk forward / back along the facing direction, 1.4 m/s                                             |
| A / D                | strafe left / right                                                                                 |
| Arrow Left / Right   | turn the head (yaw)                                                                                 |
| Arrow Up / Down      | look up / down (pitch, +-30 deg)                                                                    |
| drag on empty canvas | turn the head (drag right turns the view left, like Street View); a drag of under 5 px does nothing |
| click an exhibit     | `pick(id)`                                                                                          |
| drag the radio       | see below                                                                                           |
| V                    | toggle first-person / top-down (`view`)                                                             |
| B                    | move the radio back to its turntable spot and emit `drop("turntable")`                              |

Keys are read from `KeyboardEvent.code` (letters from `key` when a synthetic event has no `code`), on `window`. They are ignored while a form control has focus (a text input, a select, a range slider: the slider takes the arrows) or with Ctrl, Cmd or Alt held; buttons and checkboxes do not count, so walking keeps working after a click on one. All keys release on window blur. Walking collides with the four walls only (0.4 m margin): not with the table, turntable or fountain.

## Events

`const off = g.on(event, cb)` returns the unsubscribe. A callback may unsubscribe itself; listeners are cleared on dispose.

| event           | when                                                                                                            |
| --------------- | --------------------------------------------------------------------------------------------------------------- |
| `pick(id)`      | pointer click on an exhibit (`"radio" \| "bird" \| "fountain"`). A radio press that moves is a drag, not a pick |
| `drop(target)`  | the radio was dropped on `"table"` or `"turntable"` (or key B). See below                                       |
| `toggle(id)`    | the bird text button (only `"bird"`). The shell does not change anything itself: call `setPresent`              |
| `view(mode)`    | the view changed: `"firstPerson" \| "topDown"`. Also fires for `setView`                                        |
| `start()`       | the 「Start listening」 button on the entry screen was clicked (the screen is only there while not playing)     |
| `frame(dt)`     | every frame, after the shell moved things and before it renders. `dt` in seconds                                |
| `afterRender()` | every frame, right after `renderer.render` and the label render                                                 |

## Setters

| call                                                  | effect                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setSounding(id, level)`                              | level 0..1. Above 0.01: three pulsing rings in the exhibit colour spread from it, a soft glow and a point light follow the level (eased, about 120 ms). Rings follow the object wherever it is. 0 stops them. Muting does not clear them: the app sets 0                                                                                                                                      |
| `setMuted(id, bool)`                                  | dims the exhibit (colour and glow to about a third) and its label                                                                                                                                                                                                                                                                                                                             |
| `setSelected(id \| null)`                             | the selected exhibit's label grows (distance and direction, description, action link); others stay small                                                                                                                                                                                                                                                                                      |
| `setPresent(id, bool)`                                | `false` removes `objects[id]` from its parent (remembering it); `true` adds it back to that parent. For the bird its loop guide hides too. The HUD bird button reads Recall/Release from this. `isPresent(id)` reads it back. No event is emitted                                                                                                                                             |
| `setLabel(id, {kind, where, detail?, action?, alt?})` | the words on an exhibit's cream paper label. Unpicked it reads `kind · where` ("Standing still · 2.0 m · Front left 40°"); picked it grows to name, `where`, `detail`, and the `action` link (`{text, onClick}`) with `alt` after it. The app calls it about 10 times a second with the live distance; the shell only rewrites text that changed. The picked exhibit's details live only here |
| `setCompass([{id, angleDeg, distance, on}])`          | dots on the small round compass. `angleDeg` is relative to the facing direction, clockwise from above (0 ahead, 90 right, -90 left, 180 behind); `distance` in metres (radius saturates at 6 m); `on:false` dims the dot. Ids not in the list are not drawn                                                                                                                                   |
| `setPlaying(bool)`                                    | false (the default) shows the entry screen: the scene blurred and darkened, the title, Start listening. true removes it (only the wordmark stays) and there are no more `start` events. The app and the MCP `start_listening` tool call it                                                                                                                                                    |
| `setView(mode)` / `getView()`                         | switch / read the view (emits `view`)                                                                                                                                                                                                                                                                                                                                                         |

Everything above is state of one `Gallery`: it starts at the defaults (nothing muted or selected, not playing, all three present, empty compass, radio on the turntable, first-person). Put it back yourself in `onReady` if your app remembers any of it.

## Drag and drop: the shell never reparents

Pointer down on the radio starts a press; moving more than 5 px makes it a drag. While dragging, the shell moves the radio over the floor plane **at the height it had when the drag started** (grab offset kept) by setting `radio.position` **relative to its current parent**, recomputed every frame (a turntable parent keeps rotating under it). The dashed table-spot outline pulses brighter when the radio is close to a target. On release, using the radio's world position:

- within 0.9 m (horizontal) of the table spot: the shell sets `radio.position` so the radio sits exactly at the spot's world position, then emits `drop("table")`;
- within 1.15 m of the turntable centre: it snaps to the radio's home place on the turntable (world position of local (0.42, 0.24, 0) of the turntable), then emits `drop("turntable")`;
- anywhere else: it eases `radio.position` back to where it was at drag start (as long as the parent did not change) and emits **nothing**.

The snap is instant and happens before the event, so inside your handler `radio.getWorldPosition()` already equals the target. **Reparenting is yours.** The shell sets only `radio.position`: never `parent`, `rotation` or `scale`. If you do not reparent on `drop("table")`, the radio keeps turning with the turntable (it orbits the turntable axis at the snapped offset). If you do (`tableSpot.add(radio)`), remember `Object3D.add` keeps the _local_ values, so zero `radio.position` (or use `attach`, which keeps the world pose) and decide about its rotation. `B` does the same snap to the turntable home and emits `drop("turntable")` without any pointer.

## Frame hooks

Each frame: advance the clock, move the turntable, bird, visitor and radio (drag/return), update effects and the camera, emit `frame(dt)`, `renderer.render(scene, activeCamera())`, render the labels, emit `afterRender()`.

- `frame(dt)`: do your per-frame app work here (meters to `setSounding`, labels, compass). **World matrices are not guaranteed fresh here**: the shell does not call `scene.updateMatrixWorld()` before it. `matrixWorld` holds what the last render computed, so a reparent or a move you just made is not in it yet. Call `obj.updateWorldMatrix(true, false)` (or `scene.updateMatrixWorld()`) if you need a current value inside `frame`.
- `afterRender()`: `renderer.render` has run `updateMatrixWorld`, so every `matrixWorld` is current for this frame's pose. This is the place to read the listener and the emitters.

## StrictMode and lifecycle

`GalleryView` creates the gallery in an effect and disposes it in the cleanup: it cancels the animation loop, removes the window and canvas listeners, disconnects the resize observer, disposes geometries, materials, textures and the renderer, forces the WebGL context loss and removes the canvas and the label layer. `onReady` is read from a ref, so a changing callback identity does not remount anything.

Under `<StrictMode>` in development React mounts, unmounts and mounts again, so:

1. effect: a gallery `G1` is created and `onReady(G1)` runs;
2. cleanup: the cleanup you returned from `onReady(G1)` runs first, then `G1` is disposed (loop stopped, canvas gone);
3. effect again: a **new** gallery `G2` (new scene, new objects, new renderer, clock back to 0) is created and `onReady(G2)` runs.

Only the second gallery stays on screen. Anything you attached to `G1`'s objects is gone with it; anything you keep outside the gallery (an audio engine, a ref to the "current" gallery) must survive and re-bind in `onReady`. Return a cleanup that unsubscribes your `on(...)` handlers and clears your "current gallery" ref only if it still points at that gallery. The same happens on leave/enter: unmounting `GalleryView` (your `onLeave` handler) disposes the gallery, and mounting it again builds a fresh one in the default state, with the radio back on the turntable. State that must outlive the view (which parent the radio has, what is muted) belongs to the app, which re-applies it in `onReady`.

## Console components

Both are presentational: no state, no engine. One quiet column top right (translucent dark, blur): header Console and a text Unmount button; per exhibit a colour dot, the name, a thin slider (cream thumb) and a text Mute / Muted button (amber while muted); the picked row has a faint fill.

```ts
<ConsolePanel
  items={[{ id, name, color, volume /* 0..100 */, muted, selected }]}
  onVolume={(id, v) => ...}  onMute={(id) => ...}  onPick={(id) => ...}  onUnmount={() => ...}
/>
<ConsoleUnmounted onMount={() => ...} />   // dashed "The console is gone, but the sound stays. / Mount again"
<LeavePage onEnter={() => ...} />          // plain page for when the gallery is left
```

Pass the first two as `GalleryView` children: they sit in the top-right slot. `<GalleryView onLeave>` shows the Leave gallery text button only when `onLeave` is given. Type: Noto Sans TC / Inter for UI, Noto Serif TC for names, tabular figures; amber only for actions and the muted state.

## Files

- `shell/gallery.ts` the scene loop, input, drag, API; `shell/room.ts` floor, walls, frames, spotlights, beams, dust; `shell/models.ts` radio, bird, fountain, turntable, table, visitor, rings, labels; `shell/textures.ts`; `shell/types.ts` the API types and `LAYOUT`; `shell/store.ts` the HUD state
- `shell/GalleryView.tsx`, `Hud.tsx`, `ConsolePanel.tsx`, `LeavePage.tsx`, `shell.css`, `format.ts`, `index.ts`
- `main.tsx` StrictMode root; `App.tsx` mounts the engine context, the gallery view and the console.
