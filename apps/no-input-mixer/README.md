# No-Input Mixer

Make a mixer play its own feedback. Start with your volume low and choose **Play low note**. Tap **1–3** to excite a return, hold **Space** to boost it, and press **Esc** to cut the loop.

[Open No-Input Mixer](https://audiorective-showroom.vercel.app/showroom/apps/no-input-mixer/) · [Browse all apps](https://audiorective-showroom.vercel.app/apps/)

![A three-channel feedback mixer with knobs and faders](../web/public/showroom/thumbs/app-no-input-mixer.jpg)

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages | Role in No-Input Mixer                                                        |
| -------- | ----------------------------------------------------------------------------- |
| `core`   | Start the audio engine and load the feedback processor into an audio worklet. |

## How it works

**Channel sends → feedback processor → channel returns**

[connect](./src/main.js) uses core’s `registerWorklet` with the [engine context](./src/audio.js). Open [Returns](./src/feedback.js) to follow the samples around the feedback path. The app controls when the loop receives a pulse and when the gate closes.

## Patterns to Explore

### Start a note without a recording

Use core’s `registerWorklet` to load the feedback processor once per context. A key sends the app’s own `tap` message to a return channel. A brief noise burst starts the feedback even with no external input.

[`tap()`](./src/main.js) · [Audio worklets](../../docs/core-processors.md#worklet-backed-processors)

### Shape a self-sustaining tone

A short delay determines the pitch of each return. Damping softens the high frequencies, a filter removes DC offset, and a saturation curve limits the growing signal.

[`Returns`](./src/feedback.js) · [Worklet-backed processors](../../docs/core-processors.md#worklet-backed-processors)

### Put a cut switch inside the loop

Cut changes the state sent to the processor. The processor fades down the return gains and the output and stops injecting noise, so feedback can die away while the mixer stays open.

[`gate()`](./src/main.js) · [Parameter control](../../docs/core-params.md)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/no-input-mixer dev
```

[Open locally](http://127.0.0.1:5417/) · [Development and testing](./DEVELOPMENT.md)
