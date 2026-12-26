# dj-booth source map

One engine, many faces. One `AudioContext` and one `App` state (decks, mixer, FX, library, settings, commands). A **layout** is a
view that builds its own DOM from that state. Switching layout, skin, language or route mounts a different view and **never touches the
engine**, so the music keeps playing. Layout and skin are independent: a skin is custom properties only (`skins/skins.css`), a layout
never writes a colour.

```
main.ts                  builds App, merges what src/features/*/index.ts export (import.meta.glob), mounts the shell
core/                    state and plumbing, no layout DOM
  app.ts                 App: engine, decks A/B (DeckCtl), master/SYNC, library cell, route, notice, frame loop, loadInto/addFiles
  commands.ts            Commands registry + describe()/validate() (see "Commands" below)
  features.ts            the Feature / LayoutDef / RouteDef / SettingsSection types, SETTINGS_TABS
  settings.ts            defineSetting() + the core settings (persisted in localStorage "dj-booth:settings")
  skin.ts                applySkin(), token("--name") for canvas drawing
  motion.ts              swap(kind, fn) (View Transitions + CSS fallback), dismiss(), enter(), the Reduce motion setting; durations live in ui/motion.css
  scope.ts               Scope: collects listeners / subscriptions / frame callbacks; dispose() undoes them all
  dnd.ts                 trackDraggable(), deckDropZone(): drag a row or a file onto a deck, the on-air refusal
engine/                  sound, no DOM
  grid.ts                time <-> beat arithmetic, x2/÷2 and the confidence reading over `fitBeatGrid` (@audiorective/analysis/beats)
  isolator.ts            the docs/effects.md three-band isolator (Filter crossovers, kill = gain 0)
  strip.ts               channel: TRIM, isolator, colour filter, pre-fader cue tap, Channel (fader + level)
  crossfader.ts          crossfade curves   fx.ts  beat FX send/return   phones.ts  headphone split / second device
  scratch.ts             a hand on the record as a curve (the scratch figures, backspin, brake), rendered to sound; findSounds() (pure)
  hand.ts                plays such a gesture on a deck while the deck runs on unheard behind its gate
  engine.ts              createDjEngine(): the whole graph in one createEngine call
  analysis.ts            BeatService: Worker, serial queue, per-call progress cell, cache   beat.worker.ts  Beat This!, S-KEY, EfficientAT tags and LV-Chordia chords in the worker
  tags.ts                what the library keeps of a track's sound tags, the short names (Vocals, Drums, Synth ...), the labels never shown
  chords.ts              what the library keeps of a track's chords (stretches), the chord under the playhead and the next one, moved by the key shift
  key.ts                 Camelot table, key names, sort order and the harmonic-mixing rule
  models.ts              the committed model copies (catalog id -> url and sha256); the catalog itself comes from @audiorective/analysis
state/
  deckctl.ts             DeckCtl: deck + track + analysis + grid fixes + cues + loop + tempo fader + sync flag (cells)
  tracks.ts              TrackEntry, decodeTrack(), the demo seed   album.ts  the album excerpts, their analysis and the opening pair
  mix-plan.ts            a mix written down in advance: the move type and checkPlan(), which plays it on paper (pure)
  mix.ts                 MixPlayer (`app.mix`): performs a plan on time, yields to the person's hands, puts EQ and FX back
ui/                      shared widgets: dom.ts (h, svg, setText, fmtTime), widgets.ts (cmdBtn, svgKnob, levelBar, segmented),
                         wave.ts (WaveView zoom, OverviewView), channel.ts (the five channel knobs), rows.ts (Settings rows), base.css
i18n/                    feature and shell strings, t(key, params), registerStrings(), tEn()
shell/                   top bar, route tabs, view switching, Settings route (eight tabs), the `?` overlay
skins/                   skins.css (Dark, Paper tokens), fonts.css
features/<name>/         one folder per feature; index.ts exports `feature` (see below)
```

## Features: how to add a layout, route, Settings section, command or i18n key without editing a shared file

`main.ts` globs `src/features/*/index.ts` and merges every exported `feature: Feature` (core/features.ts):

```ts
import { strings } from "../../i18n/mything";

export const feature: Feature = {
  strings, // i18n keys, both languages
  layouts: [{ id: "x", label: "layout.x", blurb: "layout.x.blurb", order: 40, mount: (root, app) => dispose }],
  routes: [{ id: "library", label: "route.library", order: 10, mount: (root, app) => dispose }], // adds a tab
  settings: [{ id: "decks.quantize", tab: "decks", order: 10, mount: (el, app) => dispose }], // a card on a Settings page
  commands: (app) => [{ id: "my.cmd", group: "ui", label: "cmd.my", run: () => {} }], // registered once at start
  install(app) {
    /* once: key listeners, MIDI, importer; return an undo */
  },
};
```

- **A layout**: a new folder `features/<id>/` with `layouts: [...]`. The Settings picker lists registered layouts by `order`.
  `mount` builds into `root` with a `Scope` and returns `() => scope.dispose()`. Use `app.headerSlot` for chips in the top bar (the shell
  clears it on every switch). Read state from `app` and the decks (cells, `app.onFrame`), change it only through `app.commands.run`.
- **A route**: `routes: [...]`; the shell adds a tab after Perform, sorted by `order`.
- **A Settings section**: `settings: [...]` with `tab` one of `SETTINGS_TABS` (appearance, decks, sync, mixer, audio, library, keyboard,
  midi, agent). The shell renders the tab list, page header and empty state; the section fills `el` using `ui/rows.ts` (`group`, `segRow`,
  `toggleRow`, `infoRow`, `buttonRow`). Text is translated with `t()` when the section mounts (the whole shell remounts on a language switch).
- **A command**: `commands: (app) => CommandDef[]`.
- **An i18n key**: `strings` in `src/i18n/<feature>.ts`, namespaced by the feature ("simple._", "settings.decks._"). Missing keys fall back to
  English and warn once in the console. DJ terms (CUE, SYNC, MASTER, FX, PITCH, TRIM, HI/MID/LOW, FILTER, BPM, Q, MT) are the same in both tables.
- **A persisted setting**: `defineSetting(key, default, valid?)` from `core/settings.ts` in your own file; use a key prefix ("midi.map").
- Pointers for owners of stubs: `features/simple`, `features/platter`, `features/library` are stubs; keep `id` and `order`, replace `mount`.

## Commands (also the planned MCP surface)

Every action is a named command; buttons (`cmdBtn` carries `data-cmd="<id>"` for key hints), keys, MIDI and the planned MCP bridge call
`app.commands.run(id, "down" | "up", args?)`. A `CommandDef` is `{ id, group, label (i18n key), params?, run(args?), release?, repeat?, args?, state? }`:

- `args`: a flat spec per argument (`type` number / integer / string / boolean, `min`, `max`, `enum`, `description`); `commands.validate(id, args)`
  checks a call, so a tool generator needs no knowledge of the command.
- `state()`: reads the state the command acts on (JSON), so a read-state tool can report it.
- `commands.describe()` returns `{ id, group, label, labelEn, args, hold, state }` for every command, no functions: that is the tool list.
- Ids are stable (saved key maps and MIDI maps point at them). Built-in set: see `features/core-commands/index.ts` header. Absolute controls with
  arguments: `deck.<X>.tempo.set`, `.keyshift` (semitones), `.hotcue`, `.loop.beats`, `.eq`, `.seek`, `xfader.set`, `fx.set`, `library.load`.

## State rules

- Cells (`@audiorective/core`) are reactive; plain engine state (`engine.xf`, `engine.fx.state`, `engine.phones`) is read by polling in `app.onFrame`.
- A deck's playhead for display is `app.position(ctl)` (heard time); for audio maths and sync it is `ctl.deck.positionAt()` (context time). Do not mix them.
- Loading refuses while the target deck is playing (`app.loadRefusal`), with the reason in the notice. Drops and Load buttons share `app.loadInto`.
- `app.importer` turns files into library rows; the default keeps them for the session. The library feature replaces it (storage, queue).
- The library's IndexedDB (`features/library/db.ts`, database version 2) keeps **every analysis variant of a track** (a variant is the beat model, clean-up, key model, tags and chords that made it) in the `variants` store, one record per track and variant (`vid` = track id + variant), so a reload serves a model you switched away from without analysing again. At most `MAX_VARIANTS_PER_TRACK` (6, `variants.ts`) are kept per track; a new result beyond that drops the one written longest ago. Grid fixes, hot cues and edits live on the track record, not on a variant. Deleting a track or clearing the library removes all its variants; the storage figure sums every variant. Version 1 databases (one `analyses` record per track) upgrade on open: each record becomes a variant and the old store is dropped. `pnpm --filter @audiorective/dj-booth smoke:variants` checks the upgrade, the bound and the delete in Chromium.
- `ctl.loading` (stage import / decode / prepare, title, optional fraction) is set by `addFiles` / `loadInto` / `load` from the drop until the waveform is ready; `analysisProgress(ctl)` (ui/wave.ts) joins it with the beat-analysis state and `progressRow()` draws it, so every layout shows one bar from drop to beats.
- `app.mix` performs a planned mix. `app.mix.thought` is the reason behind the move that comes up, for any view that shows it.
  `ctl.recordAt()` is the place under the needle, a scratching hand included; `ctl.hand.openAt()` says whether that hand has the fader open.
  `node smoke/mix.mjs` (`smoke:mix`) checks it on the built app through the agent's own tools.
- `ctl.revision` bumps when a deck's audio or grid changed in a way a canvas must redraw for; bump it after any grid fix (nudge, bar 1).

## Settings and who owns what in P1

Core settings live in `core/settings.ts`; the engine already honours: language, layout, skin, waveform orientation, tempo range, quantize
size, keylock on load, sync mode, snap to grid, keep sync on load, crossfader curve, beat model, key model, sound tags (`tagAnalysis`), chords (`chordAnalysis`), phones mode, end warning, on-load position.
Not yet honoured (cells exist, the owner wires them): `autoGain` (P1e, `measureLoudness`), `analyzeOnImport` (P1c), `outputDeviceId` for the main
output (P1e), `shortcutHints` (P1d).

| Phase        | Owns                   | Notes                                                                                                              |
| ------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| P1a Simple   | `features/simple/*`    | read `app.engine.xf`, strips; `crossfadeGains` in engine/crossfader.ts for "who you hear"                          |
| P1b Platter  | `features/platter/*`   | reuse `channelKnob`, `WaveView`, `deckDropZone`; platter jog = `ctl.nudge()` playing, `ctl.deck.seek` paused       |
| P1c Library  | `features/library/*`   | set `app.importer`, `app.beats.cache`; fills `app.library`; the Console pane reads it; replace the `lib.foot` text |
| P1d Input    | `features/input/*`     | `app.keyBindings` is the one table; Keyboard and MIDI Settings tabs; `data-cmd` hints                              |
| P1e Settings | `features/settings-*/` | Decks, Sync, Mixer, Audio, Library tabs; rows from `ui/rows.ts`                                                    |
| P1f MCP      | `features/mcp/*`       | generate tools from `commands.describe()` / `validate()`; params via `paramTools`                                  |

Shared files (`core/*`, `engine/*`, `shell/*`, `ui/*`, `skins/*`, `state/*`, `main.ts`) belong to P0: keep a change small, say so in your report,
and add a token to **both** skins.

## Console specifics (features/console)

`index.ts` mounts waves (`waves.ts`), two deck panels (`deck.ts`), the mixer row (`mixer.ts`), the library pane (`library.ts`) and the FX / PHONES
popovers (`popovers.ts`, opened from chips in the header slot). Orientation is read when the view mounts and rebuilds it on a change.
