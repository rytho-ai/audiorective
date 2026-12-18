---
title: PixiJS
---

There is no `@audiorective/pixijs` package, and you do not need one. Core (`@audiorective/core`) plus `alien-signals` is enough for a PixiJS app. This page shows how to wire the two together.

## Why no binding package

PixiJS is an imperative, retained-mode renderer. You mutate `sprite.x` inside an `alien-signals` `effect()` and read values inside `app.ticker`, which is the imperative-view pattern in [architecture.md](./architecture.md). Core PixiJS has no audio subsystem, so there is no context to reconcile, and core already boots audio. The integration is conventions, not code.

## The one rule still applies

Audio logic lives on `AudioProcessor` subclasses. The Pixi layer only reads params and analyser data and writes `param.value`. It never schedules audio or builds the node graph. See [architecture.md](./architecture.md).

## Boot: the only lifecycle glue

Arm core's `autoStart` on the Pixi canvas, and the first gesture on it resumes the `AudioContext`.

```ts fragment: requires application-local modules
import { Application } from "pixi.js";
import { engine } from "./audio/engine"; // createEngine(...) — pure audio

const app = new Application();
await app.init({ background: "#0a0a12", resizeTo: window });
document.body.appendChild(app.canvas);

const detachAutoStart = engine.core.autoStart(app.canvas); // ← that's it
```

(PixiJS v8 exposes the element as `app.canvas`; on v7 it's `app.view`.)

## The decision that matters: `effect` vs `ticker`

Audio to visual has two channels, and picking the wrong one is the common mistake:

| Source of the visual data                                                                      | Where to read it           |
| ---------------------------------------------------------------------------------------------- | -------------------------- |
| Reactive state — `Param`, `SchedulableParam`, `Cell`, `computed`                               | `alien-signals` `effect()` |
| Per-frame data with no signal — analyser spectrum/waveform, `SchedulableParam.read()` mid-ramp | `app.ticker.add(...)`      |

Analyzer bytes have no signal to subscribe to, so an `effect()` would never re-run for them. A `Param` read in the ticker works but wastes frames, because an `effect` runs only on a change.

### Audio → visual, reactive (use `effect`)

```ts fragment: application sketch; app-specific classes or callbacks omitted
import { effect } from "alien-signals";

// glow scales with level — level is a Param, so this is signal-driven
const stop = effect(() => {
  const v = engine.synth.params.level.$(); // raw signal read = tracked
  glow.scale.set(0.6 + v * 0.9);
});
// keep `stop` and call it on teardown
```

### Audio → visual, per-frame (use `ticker` + `LiveAnalyzer`)

`LiveAnalyzer` (from `@audiorective/analysis/live`) is a pass-through tap with the live spectrum and waveform. Wire it into the engine graph, then poll it from the ticker.

```ts fragment: application sketch; app-specific classes or callbacks omitted
// audio/engine.ts
import { createEngine } from "@audiorective/core";
import { LiveAnalyzer } from "@audiorective/analysis/live";
export const engine = createEngine((ctx) => {
  const synth = new DroneSynth(ctx);
  const analyser = new LiveAnalyzer(ctx, { fftSize: 256 });
  synth.output.connect(analyser.input);
  analyser.output.connect(ctx.destination);
  return { synth, analyser };
});
```

```ts fragment: application sketch; app-specific classes or callbacks omitted
// main.ts — poll each frame
const spectrum = engine.analyser.createFrequencyBuffer(); // Uint8Array, reused
app.ticker.add(() => {
  engine.analyser.readFrequencies(spectrum); // 0–255 per bin
  bars.clear();
  for (let i = 0; i < engine.analyser.binCount; i++) {
    const mag = spectrum[i] / 255;
    bars.rect(i * barW, h - mag * h, barW - 2, mag * h).fill({ h: 200 + mag * 120, s: 80, l: 50 });
  }
});
```

## Visual → audio: plain pointer handlers

A Pixi interaction handler writes `param.value` directly, with no adapter.

```ts fragment: application sketch; app-specific classes or callbacks omitted
puck.eventMode = "static";
app.stage.on("pointermove", (e) => {
  if (!dragging) return;
  const nx = Math.min(1, Math.max(0, e.global.x / app.screen.width));
  engine.synth.params.cutoff.value = 80 + nx * 7920; // screen x → cutoff
});
```

## Gotcha: don't drive one param from both a ramp and the UI

A `SchedulableParam` reads its `AudioParam` back into the signal on a timer, so the UI follows automation. If you schedule a ramp and also write the same param from a Pixi drag, the read-back overwrites your write mid-ramp. Give each param one owner. The worked example ramps a `gate` param and lets the puck drag write a separate `level` param, so audible gain is `level * gate`.

## Lifecycle

Pixi owns nothing audio-related, so teardown is symmetric:

```ts fragment: application sketch; app-specific classes or callbacks omitted
stopGlowEffect(); // stop any alien-signals effects you created
detachAutoStart(); // disarm the gesture listener
app.destroy(true); // tears down the ticker + stage (removes your ticker callbacks)
engine.core.dispose(); // closes the AudioContext, disposes processors (incl. LiveAnalyzer)
```

`app.destroy()` removes your ticker callbacks. You only need to stop the `effect()`s you opened and the `autoStart` listener.

## Worked example

[`apps/web/src/demos/pixi`](https://github.com/rytho-ai/audiorective/tree/main/apps/web/src/demos/pixi) is a complete, runnable app: an XY synth where each pointer plays its own voice (x to a note of a pentatonic scale, y to brightness), drawn over a live `LiveAnalyzer` spectrum. It uses only `@audiorective/core`, `@audiorective/analysis`, `alien-signals` and `pixi.js`.
