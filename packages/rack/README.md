# @audiorective/rack

A patch of modules and cables stored as plain JSON, plus a live graph that stays equal to it. Use it for modular-synth style patching. The patch is data, so you can save it, undo edits or let an agent edit it.

## Install

Not on npm yet (`npm view @audiorective/rack` is a 404; only `core`, `clock`, `effects`, `react`, `threejs`, `playcanvas` and `devtools` are published). Use it from a checkout of the repository, where `pnpm install && pnpm --filter @audiorective/rack... build` builds it with the packages it needs. Once published, install it with:

```sh
npm install @audiorective/rack @audiorective/core @audiorective/synth
```

## Example

```ts
import { AudioEngine, cell, createCatalog } from "@audiorective/core";
import { createRack, emptyPatch, type Patch } from "@audiorective/rack";
import { Env, Lfo, Vca, Vco } from "@audiorective/synth";

const catalog = createCatalog([Vco, Vca, Env, Lfo]);
await catalog.load(context); // every module is built synchronously after this
const engine = new AudioEngine(context);
const patch = cell<Patch>(emptyPatch());
const rack = createRack({ engine, catalog, patch, output: "vca" });

rack.add("vco", { id: "osc", params: { frequency: 110 } });
rack.add("vca", { id: "amp", params: { level: 0.8 } });
rack.connect({ from: "osc.saw", to: "amp.in" });
rack.setParam("amp.level", 0.5);
```

## What's inside

- `Patch`: modules, params and cables (with optional `depth`) as JSON; `emptyPatch` and `checkPatch` work without an engine.
- `createRack`: keeps live modules equal to the patch, on an engine or under a host that owns the patch (a DAW track, an offline render).
- `rackEdits` and `checkCable`: pure edits and dry runs over patch data.
- `AudioIn` and `AudioOut`: pass-through modules for racks used as inserts.
- `/mcp`: `rackTools`, agent tools generated from the catalog and the rack.

## Docs

- [Rack guide](https://audiorective-showroom.vercel.app/docs/rack/)
- [Modules](https://audiorective-showroom.vercel.app/docs/modules/)

Part of [audiorective](https://github.com/audiorective/audiorective).
