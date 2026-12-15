# @audiorective/host

Runs a WebCLAP plug-in (a synth or effect compiled to WebAssembly) inside an `AudioWorklet`. Reach for it when you want third-party plug-ins in a browser app and to play them like any other audiorective instrument.

## Install

```sh
npm install @audiorective/host @audiorective/core
```

## Example

```ts
import { WebClapHost } from "@audiorective/host/webclap";

const host = await WebClapHost.load(context, {
  url: "/plugin/oxo-synth2.wclap",
  pluginId: "com.oxo.music.oxosynth2",
  workletUrl: "/assets/webclap-worklet.js", // serve the worklet copied from @audiorective/host/dist
});
host.output.connect(context.destination);
host.noteOn(60, { velocity: 0.8, when: context.currentTime + 0.1 });
host.noteOff(60, context.currentTime + 0.5);

const state = await host.saveState();
await host.loadState(state);
// On teardown: host.dispose();
```

## What's inside

- `/webclap` is the only entry; it exports `WebClapHost`.
- `WebClapHost.load`: loads one `.wclap` bundle; you own the `AudioContext`, the output route and the bundle URL.
- `noteOn`, `noteOff`, `allNotesOff` and `scheduleMidi`: MIDI at absolute `AudioContext` times.
- `params`: the plug-in's parameters as reactive values; `saveState` and `loadState` for presets.
- `mountEditor`: the plug-in's webview editor in an iframe you supply.

## Docs

- [WebCLAP host guide](https://audiorective-showroom.vercel.app/docs/host/)

Part of [audiorective](https://github.com/audiorective/audiorective).
