# The C side of a plugin

`@audiorective/plugin/build` writes `synth.h` (the sound) and `ui.h` (the page) and compiles them with these files:

- `plugin.c`: the CLAP plugin. clap-wrapper makes the VST3 and the AU of it; compiled to WebAssembly it is a WebCLAP.
- `rt.h`, `keys.h`: JavaScript's arithmetic in C, and notes to voices: the rules of `keyRules.ts` of `@audiorective/midi`, generated, and the events and wheels that meet them.
- `view.h` and `view_messages.h`: the queues and messages shared by all window implementations. Linux runs `webview_linux.c` as a child of `view_linux.c`. On macOS, `view_mac.m` embeds a WKWebView in the host’s NSView and sends changes on the main thread. On Windows, `view_windows.c` owns the queues and `webview_windows.cpp` embeds WebView2 in a child HWND. Its callbacks hold weak references. The module stays loaded until host exit because pending callbacks can outlive the editor.
- `LICENSES-webclap.txt`: the licenses of the C library that zig links into a WebCLAP, for its `LICENSES.txt`.

On macOS and Windows, `host-edits.patch` applies to a private build copy of the pinned clap-wrapper. AU and VST3 hosts can ask for state between a controller edit and its audio event. The plugin saves that pending value without moving the sound ahead of the event. When updating clap-wrapper, check the patch and run both tests below.

- From the repository root, `TEST_NATIVE_AU=1 pnpm --filter @audiorective/plugin test` builds a real AU twice and checks registration on both builds.
- In a running REAPER instance, run `tests/native/save-reopen.lua` with Mochi and Draw Synth installed as CLAP and VST3, plus AU on macOS. It opens a new tab and checks three edits per instrument and format. AU and VST3 save immediately. REAPER can deliver a scripted CLAP parameter change after it requests state in the same script turn, so the test waits for parameter readback before saving CLAP.

## What the page and the plugin say

The page sends one line per thing via `window.chrome.webview.postMessage(line)` on Windows or `window.webkit.messageHandlers.plugin.postMessage(line)`:

| Line                          | Meaning                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `r`                           | the page is ready                                                                                                    |
| `b i v`, `p i v`, `e i v`     | knob `i` is taken, moved, let go; `v` is 0 to 1                                                                      |
| `q i v`                       | knob `i` is set without a drag, alone or with others                                                                 |
| `n note velocity`, `o note 0` | a note begins, ends                                                                                                  |
| `d i name samples base64`     | samples for data entry `i`: 16-bit when the entry has a length param, else 32-bit float; the name is percent-encoded |
| `m base64`                    | JSON the page wants kept with the project, at most 1 MiB                                                             |
| `R seconds`                   | record the output, at most that long; `R 0` stops                                                                    |

On Windows the page acknowledges its first update with `initialized`. The Win32 test host waits for this round trip before closing and reopening the editor.

The plugin sends a WebView2 message on Windows or calls `window.fromPlugin(message)` elsewhere, about 30 times a second, with only what changed: `p` all knobs, `n` notes sounding, `g` reports as `[module, key, value]`, `l` the level, `d` data as `[entry, name, base64, bits]`, `m` what the page kept as base64 of its JSON, empty when the project has none, `r` a recording as `[rate, base64]`.
