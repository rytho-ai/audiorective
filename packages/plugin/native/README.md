# The C side of a plugin

`@audiorective/plugin/build` writes `synth.h` (the sound) and `ui.h` (the page) and compiles them with these files:

- `plugin.c`: the CLAP plugin. clap-wrapper makes the VST3 and the AU of it; compiled to WebAssembly it is a WebCLAP.
- `rt.h`, `keys.h`: JavaScript's arithmetic in C, and notes to voices: the rules of `keyRules.ts` of `@audiorective/midi`, generated, and the events and wheels that meet them.
- `view.h`, `view_linux.c`, `webview_linux.c`: the window, a web page in a process of its own.
- `LICENSES-webclap.txt`: the licenses of the C library that zig links into a WebCLAP, for its `LICENSES.txt`.

## What the page and the plugin say

The page sends one line per thing, `window.webkit.messageHandlers.plugin.postMessage(line)`:

| Line                          | Meaning                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `r`                           | the page is ready                                                                                                    |
| `b i v`, `p i v`, `e i v`     | knob `i` is taken, moved, let go; `v` is 0 to 1                                                                      |
| `q i v`                       | knob `i` is set without a drag, alone or with others                                                                 |
| `n note velocity`, `o note 0` | a note begins, ends                                                                                                  |
| `d i name samples base64`     | samples for data entry `i`: 16-bit when the entry has a length param, else 32-bit float; the name is percent-encoded |
| `m base64`                    | JSON the page wants kept with the project, at most 1 MiB                                                             |
| `R seconds`                   | record the output, at most that long; `R 0` stops                                                                    |

The plugin calls `window.fromPlugin(message)`, about 30 times a second, with only what changed: `p` all knobs, `n` notes sounding, `g` reports as `[module, key, value]`, `l` the level, `d` data as `[entry, name, base64, bits]`, `m` what the page kept as base64 of its JSON, empty when the project has none, `r` a recording as `[rate, base64]`.
