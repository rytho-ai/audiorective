# Skiff Rack

<!-- Generated from apps/skiff-rack/README.md by pnpm gen:app-index. -->

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages           | Role in Skiff Rack                                             |
| ------------------ | -------------------------------------------------------------- |
| `core`, `rack`     | Represent the patch and connect live modules.                  |
| `synth`, `effects` | Generate oscillators and envelopes and limit the output.       |
| `clock`, `midi`    | Run sequences and translate played notes into control signals. |
| `recorder`, `mcp`  | Record the output and expose patch controls to an agent.       |

## How it works

**Patch data → voice counts → live rack**

[checkPatch](./src/patch/validate.ts) checks saved data. The [rack engine](./src/engine/rack-engine.ts) reads [computeVoices](./src/engine/voices.ts) to determine how many voices each module needs. Audiorective’s `createRack` provides the live rack. The app keeps undoable edits in [PatchHistory](./src/patch/history.ts).

## Patterns to Explore

### Let a cable carry a chord

A keyboard can feed several voices into a chain of modules. The rack follows voice-carrying connections until the counts settle, leaving independent mono paths at one voice.

[Patch structure](../../rack.md#a-patch) · [`computeVoices()`](./src/engine/voices.ts)

### Undo a knob turn in one step

A single drag can produce many parameter changes. The history groups them into one gesture and restores the previous patch while keeping unchanged parts of the engine running.

[Patch data](../../rack.md#app-data) · [`PatchHistory`](./src/patch/history.ts)

### Validate a patch before connecting it

Use `createRack` to build a live rack. Before connecting anything, Skiff checks the saved module and jack IDs against its own module catalog. This catches dangling cables while the previous patch can still play.

[Patch structure](../../rack.md#a-patch) · [`checkPatch()`](./src/patch/validate.ts)
