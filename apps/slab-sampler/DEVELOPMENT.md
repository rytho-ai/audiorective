# Slab Sampler development

[Back to Slab Sampler](./README.md)

## Playing and setup

From the repository root, run `pnpm --filter "@audiorective/slab-sampler^..." run build` before starting the dev server.

A browser sampler in the shape of a hand-held box (the device prints its name as SLAB): sixteen pads in ten banks, two effect buses, a step
sequencer with sixteen patterns, always-on skip-back capture, resample, chop and project files. The box is a three.js scene; the sound is the
`@audiorective/*` packages.

```
pnpm --filter @audiorective/slab-sampler dev     # http://127.0.0.1:5397
```

The page opens on the last saved project; `?fresh` starts from the factory sounds. Audio starts on the first click or key press (a browser rule).
`?mcp` (or `?mcp=<port>`) opens the agent bridge, see [MCP.md](MCP.md).

## Playing

Pads are the keys `1 2 3 4 / Q W E R / A S D F / Z X C V`; the other keys, the mouse gestures and what each control does are in
[SHELL.md](SHELL.md) (the key map is the table there; hover and the screen labels name the rest). A short tour:

- Pads play one-shot, gate or loop (a latched loop keeps playing until pressed again); a tapped, not held, LOOP pad shows a hint once.
- START / END (the wave screen): knob C1 sets the start, C3 the end of the selected pad's region, the encoder fine-moves the point last touched.
- FX BUS / FX 1-6: two effect buses, BUS 3 glue compressor, BUS 4 lo-fi; a pad can be the sidechain key that ducks BUS 2.
- Patterns: record or step-edit one of 16 patterns, chain them; swing and tempo.
- ROLL (skip-back) keeps whole bars of what was just played onto a pad; RESAMPLE records 1, 2 or 4 bars of the master onto a pad. A silent take is refused
  ("SILENT - NOT SAVED") and never replaces a pad. MARK on the wave screen opens the chop editor; KEEP puts the slices on the next pads, SHIFT + KEEP from the
  current bank's first pad.
- The master volume knob has unity at centre and reaches +6 dB fully clockwise.

## Project files

PITCH/SPEED opens the PROJECT menu: SAVE, LOAD, EXPORT file, IMPORT file (SHIFT + PITCH/SPEED saves at once). A save is one binary file: a small header, a JSON
document (pads and their region, modes, buses and effect settings, routing, sidechain, patterns, chain, tempo, swing, volume) and the audio of every pad
that holds a take or a slice as 32-bit float WAV. The browser keeps the last save in IndexedDB (database `slab-sampler`); EXPORT writes the same bytes to a
`.slab` file. Files made by the earlier `.gbx` build still import.

## Layout

- `src/shell/`: the three.js device (model, skins, the round display, keyboard), draws what it is told and reports input; it makes no sound.
- `src/engine/`: the sound. `engine.ts` builds the graph (a `PadBank`, the buses, a master and a limiter) on any context, live or offline; `performer.ts` plays pads;
  `buses.ts`, `effects.ts` the two effect buses, glue and lo-fi; `patterns.ts` the sequencer on a transport clock; `capture.ts` skip-back and resample;
  `chop.ts` slicing; `project.ts` the file and the offline render.
- `src/app.ts`, `capture-ui.ts`, `project-ui.ts`: glue from the shell's events to the engine, and the engine's state back to the screens and lights.
- `src/agent.ts`: the MCP tools.
- `tests/`: browser tests (vitest) that render the buses offline and check that switching routing while a tone plays does not click. `pnpm test` needs
  Playwright's Chromium (set `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` to use a specific build).
