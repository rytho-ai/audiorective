# Mochi as a WebCLAP (2026-12-25)

The plugin's C, compiled to WebAssembly without a change, is a WebCLAP: `build/mochi.wclap`, one 98 KB file. `@audiorective/host`, also without a change, loads it in Chromium.

- The 10 s test tune equals the native plugin's sample for sample; it renders in 0.17 s.
- All 12 parameters arrive with names and values. State saved in one instance opens in another, which then plays identically.

Not there: the window (`host` shows a WebCLAP's page through `clap.webview/3`; the plugin does not offer that yet), your own sound (it comes in through the window), and a try in DAW Studio or in another WebCLAP host.

`webclap/build.sh "python -m ziglang" <clap SDK>`, then `node webclap/test.mjs` (it compares with `build/linux-mochi.f32`, written by `build/render-mochi`).
