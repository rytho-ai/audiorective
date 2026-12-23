# Staffroom development

[Back to Staffroom](./README.md)

## Run

From the repository root, build the packages once and start the dev server:

```sh
pnpm -r build
pnpm --filter @audiorective/staffroom dev
```

The server listens on `127.0.0.1:5431` (`--strictPort`). Open `http://127.0.0.1:5431/?t=satb` to start from a template. The ids are `demo`, `piano`, `waltz`, `dscoda`, `jig`, `satb`, `quartet`, `winds`, `guitar` and `rock` (see [templates.ts](./src/templates.ts)). Add `&notation=numbered` (or `both`) to write every pitched part in numbered notation (jianpu), for example `?t=satb&notation=numbered`; in the mixer each part has its own Staff / Numbers / Both buttons. The choice is saved in the song (`staffroom.notation`, [notation.ts](./src/notation.ts)) and drawn by [jianpu-draw.ts](./src/jianpu-draw.ts) from `layoutJianpu`, at the columns VexFlow gives the same notes. In the page, `window.__score` holds the Project, the parts, the agent, the last layout, the selection and the playback Project, which is what the browser checks read back.

## Tests

From `apps/staffroom`:

```sh
npx vitest run                 # node tests of the app on its templates: operations, MusicXML round trips, the import report, samples (the rules are tested in packages/score, the binding in packages/daw)
npm run typecheck              # the app and its tests
npm run test:browser           # tests that need Chromium
npm run check:bundle           # builds, and fails if the first screen's JavaScript holds the playback engine, the agent bridge or the file formats
npm run measure:startup        # time to reveal and to playback-ready in headless Chrome, cold cache, throttled network (--dist, --runs, --server, --url)
npm run test:language-e2e      # the language switch in the running page (dev server on 5431): default, switch, reload, nothing left in the other language
npm run test:ui-e2e-app        # real clicks and keys in the running page (dev server on 5431): instrument menu, lyric typing, metronome switches
```

The node tests need no browser. The browser tests run in headless Chromium through Playwright (install it once with `pnpm exec playwright install chromium` from the repository root):

- offline renders of a sine through a saved sampler, measuring what marks do to the sound: guitar bend, vibrato, palm mute, hammer-on, layered pitch curves, dynamics, and repeats played through the playback Project;
- `render-ranges`: a slur or hairpin across a system break is drawn in both systems, on a piano and a guitar part.
- `metronome`: the click bus rendered offline for a 4/4 to 3/4 piece and a 6/8 bar: onsets within 2 ms of their beats, accents on the bar lines, and a count-in that ends on the start time.

To look at a change in a real page, use a browser at 1440 px and at 390 px wide, in light and dark, and read the result back from `window.__score` instead of trusting how it looks. The MusicXML checks below are the other half of the verification.

## The layers

The notation work is split across two packages and the app, so the rules and the binding can serve another app.

| Where                                                      | What it does                                                                                                                                                                                                                        | May import                               |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| [`@audiorective/score`](../../packages/score/src/)         | The rules, as pure functions of plain data: layout of a staff, spelling, keys, meters, marks and what sound they make, repeat order, unrolling. `/musicxml` reads and writes MusicXML. Names are English by id.                     | No `@audiorective/*` package.            |
| [`@audiorective/daw/score`](../../packages/daw/src/score/) | Reads the Project into plain data and writes score edits back: extensions, operations, `syncScore`, the playback mirror, MusicXML read and apply.                                                                                   | `daw/project` and `@audiorective/score`. |
| [src/](./src/) (UI)                                        | VexFlow drawing, DOM, keyboard, menus, the Workspace, the audio context, file picking, the zip reader, the words in both languages ([catalogues](../i18n/staffroom/), [names.ts](./src/names.ts)), the room, templates and samples. | Everything.                              |

`pnpm check:layers` enforces the package rules. A rule that needs the Project, a browser or a package does not belong in `score`: compute in `score`, write in `daw/score`. So the MusicXML converter in `score/musicxml` knows nothing about the Project; `daw/score` turns one into the other, and [src/mxl.ts](./src/mxl.ts) is where a `.mxl` zip is opened (it needs `fflate`). The app passes its own words in: Undo labels to each operation factory, `instrumentName` in the `ScoreEnv`, and [names.ts](./src/names.ts) for drum pieces and keys. What stayed here on purpose: the shared room (an app taste, 25% by default), the `you` and `agent` author names ([authors.ts](./src/authors.ts)), the sample sets and their loading, the chord-symbol mark, the templates and the agent bridge with its proposals.

## The UI modules

[src/main.ts](./src/main.ts) only wires; each module starts with a header saying what it owns and reads. The piece (Project, extension cells, operations, audio context) is [app/model.ts](./src/app/model.ts). The metronome and count-in ticks are audio code in [metronome.ts](./src/metronome.ts): the UI (`ui/transport.ts`) only calls its methods, and its ticks go to their own bus, never into the playback Project or an export. What the UI changes as the person works (selection, input cursor, palette value, agent mode, layout, dialog flags) is one object, `state` in [app/state.ts](./src/app/state.ts), which modules import and write directly. There is no context object. A module that listens to events exports a `bindXxx()` that `main.ts` calls once.

| Folder   | Owns                                                                                                                                                                                     |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`   | `model` (the piece), `state`, `dom`, `selection` (selected notes, range, measure), `agent-session` (the open proposals), `boot` (effects, sounds, Workspace, `window.__score`)           |
| `edit/`  | what the person does to the score: `commands` (notes, pitch, length), `entry` (input mode, triplets, selection moves), `marks`, `lyrics`                                                 |
| `input/` | `keyboard`, `pointer` (hit testing), `toolbar` (one click dispatcher)                                                                                                                    |
| `ui/`    | views and dialogs: `score-view`, `overlay`, `status`, `menus`, `tempo`, `parts` (mixer), `transport`, `history`, `agent-panel`, `analysis-dialog`, `file-dialog`, `toast`, `render-loop` |

Imports point one way and have no cycles. The one upward call, "redraw", goes through `scheduleRender()`, `refreshPanel()` and `refreshChat()` in `ui/render-loop.ts`, which `main.ts` binds to the real views. A new feature adds a module in the folder it belongs to and, if it has listeners, a `bindXxx()` call in `main.ts`.

## Samples

The instrument sounds are in `public/samples/`, with a `manifest.json` that says how each set is built; [src/samples.ts](./src/samples.ts) turns it into sampler zones. A set is one of two kinds:

- A list of roots (piano, the guitars, bass guitar: notes that die away by themselves): one mono MP3 every four semitones (`<set>/<root>.mp3`) that plays once. These are rendered from FluidR3_GM with [render-samples.py](./scripts/render-samples.py), which needs `fluidsynth` and `ffmpeg` on the path.
- Layers: mono FLACs (`<set>/<layer>/<root>.flac`) with a sustain loop per zone (`loopStart`, `loopEnd`) and one set of zones per dynamic (`lowVelocity`, `highVelocity`). The clarinet and trumpet are recordings from VSCO-2 CE (CC0; credits and licence note in `public/samples/vsco-credits.md`); the flute, violin, viola, cello and choir are FluidR3 notes held 5.2 s and looped with the same method (one layer, `main`). How they are made, and how to redo them, is in [scripts/sample-prep/](./scripts/sample-prep/README.md). `public/samples/` is about 16.5 MB, 2.0 MB of it the drum kit.
- The drum kit (`public/samples/drums/`, instrument `drums`): mono 44.1 kHz FLACs, one set of velocity layers per kit piece (CC0 recordings from Virtuosity Drums and VCSL; the mid tom is the low tom resampled and is labelled derived; credits and licence evidence in `CREDITS.md` and `LICENSES.md` there). Its own `manifest.json` maps each GM key to a piece and lists the layers and the hi-hat choke group. [samples.ts](./src/samples.ts) `buildKitZones` makes one zone per key and layer, each on its own key, played once (no loop), with release 0.25 s (15 ms for the hi-hats, so a closed or pedal hi-hat stops an open one at once through the daw saved sampler's `chokeGroup`). Keys 35, 40 and 57 reuse the zones of 36, 38 and 49. The layers split at velocity 0.5 and 0.88 (an unmarked hit, 0.8, is the medium layer; an accent, 0.96, and `f`/`ff` the loud one; the clap, cowbell and tambourine have two layers split at 0.6). A written length never shortens a drum, so the playback Project holds every hit of a drum part for at least `DRUM_RING_SECONDS` (4.5 s); `tests/drums.browser.test.ts` measures the choke, a crash written as an eighth note and the accent.

```sh
python3 scripts/render-samples.py /usr/share/sounds/sf2/FluidR3_GM.sf2          # all one-shot instruments (piano, guitars, bass guitar)
python3 scripts/render-samples.py /usr/share/sounds/sf2/FluidR3_GM.sf2 piano    # one
```

FluidR3 is distributed under the MIT license by its author; the license text and credits ship in `public/samples/fluid-license.txt`. Keep that file with the samples.

### Dynamics and layers

A note chooses its layer by velocity, compared as the MIDI byte over 127. A note without a mark has velocity 0.8; with the default base of 0.8, `pp p mp mf f ff` come out at 0.36, 0.48, 0.64, 0.8, 0.96 and 1.0 (velocity and hairpin mode; the `gain` mode leaves velocity at 0.8 and only scales level). The splits in [build_manifest.py](./scripts/sample-prep/build_manifest.py) are set against those numbers:

| Instrument | Layers                                                          |
| ---------- | --------------------------------------------------------------- |
| clarinet   | soft `pp p`, medium `mp mf` (and an unmarked note), loud `f ff` |
| trumpet    | soft `pp p mp mf` (and an unmarked note), loud `f ff`           |

The trumpet's soft recording is 16 dB under its loud one (levelled that way on purpose, so a `pp` is much softer than an `ff`). An unmarked note and `mf` therefore sit in the loud layer: in the soft layer an unmarked trumpet would sit about 8 dB under the flute and 12 dB under the clarinet (measured unmarked levels with the split at 0.7: flute -28.5 dB, clarinet -24.6, trumpet -23, violin -30.2, cello -29.7). A hairpin changes layer where its velocity crosses a split.

### The shared room

One room for the whole song: [room.ts](./src/room.ts). The Project holds an effect bus `room` with daw's built-in reverb (1.8 s decay, 50 ms pre-delay, fully wet), and every part sends to it after its fader, so a part's dry level never changes. The parts card has one control, 空間感 (0 to 100%, default 25%), stored in the song (`score.room`) and turned into every send's gain (100% is a send of 4, because the built-in reverb is quiet: at 25% its tail sits about 19 dB under a held note). `syncRoom` makes the Project match, and runs when a template is made and when a MusicXML import replaces the tracks; the playback mirror copies the bus and the sends. Measured on an offline render of a sine: at 0% the render is bit-for-bit the render of a song with no bus; at 50% the room starts 50 ms after the note, so the first 50 ms are the dry ones, and the tail is 1.35 s long to 50 dB under the note (see `tests/room.browser.test.ts`).

### Natural vibrato

A performance default, not a mark ([vibrato.ts](../../packages/score/src/vibrato.ts), the table in `INSTRUMENTS` of `@audiorective/score`). A note that sounds longer than 0.6 s on a flute, trumpet (light), violin, viola, cello or a choir voice gets a pitch curve: flat for the instrument's delay, then a sine that grows to its depth (flute ±16 cents at 5.2 Hz after 0.35 s, trumpet ±8, violin ±22 at 5.8 Hz after 0.3 s, viola ±20, cello ±17, voices ±15; the clarinet, piano and guitars have none). It goes through the same layers as marks ([layers.ts](../../packages/score/src/layers.ts)), so a note keeps the sound it was given: a curve of the note's own (pitch or gain), or any mark that makes a pitch curve (vibrato, bend, slide), replaces the default on that note, and a curve someone writes over it is theirs and is not reported as detached. The switch 自然抖音 in the parts card is the song setting `naturalVibrato` (stored with the marks settings; unset is on), and `score.read` tells agents whether it is on and for which parts. Because every long note of those instruments now carries a curve, an edit that can shorten a note goes through `editNotes` ([sync.ts](../../packages/daw/src/score/sync.ts)): it hands the curves back, applies the edit, cuts what the edit shortened and lays them again. Measured in `tests/natural-vibrato.browser.test.ts`.

## Drums

A drum part (instrument `drums`, 鼓組, short "Dr.") is a five-line staff with a percussion clef, no key signature and no transposition. Its notes are MIDI keys of a drum map, [drums.ts](../../packages/score/src/drums.ts), not pitches: the map gives each piece an id, its MIDI keys, a staff position (a VexFlow key such as `g/5`), a notehead (`normal`, `x`, `diamond`, `triangle`), a voice (hands up, feet down), an optional open mark and an input letter. `GM_DRUMS` follows MuseScore's standard drumset; the sources and the places it differs on purpose are in the comment on it. An app may pass its own `DrumMap` to every function in the file.

- **Layout.** `layoutDrumStaff` writes the hands as the up voice and the feet as the down voice. A hit has no written length: it runs to the next hit of its voice, never past its beat (the dotted quarter in 6/8) or its triplet group, and the rest of the gap is rests. The renderer ([render.ts](./src/render.ts)) draws `drawDrumEvent`'s description: x, diamond and triangle heads through VexFlow's key suffixes, the open hi-hat as an `ao` articulation, beams per voice, tuplets.
- **Input** ([edit/commands.ts](./src/edit/commands.ts), `enterDrum`): in input mode a piece's letter enters it at the cursor with the current value. A piece entered where hits already are joins them as a chord; the same piece again changes nothing, and a piece drawn like another of the same voice (an open on a closed hi-hat) takes its place (`planDrumEntry`). To remove one piece of a chord, click its notehead and press Delete. `↑` `↓` move selected hits to the next piece in the map's order, which runs up the staff. Accidentals, spelling, octave moves, lyrics, guitar techniques, staccato, tenuto and slurs are off on a drum staff (`commandApplies` in [score/staff.ts](./src/score/staff.ts)); accents and dynamics work, and an accent raises the velocity and with it the sample layer.
- **Sound.** See "Samples". `tests/drums.browser.test.ts` measures the hi-hat choke, a crash written as an eighth note, and the accent.
- **Agents.** `score.read` prints `drums m1 up: hh e | hh+sd e | …`; `score.writeRange` takes MIDI keys; `score.writeDrumPattern` takes the one-line pattern (`parseDrumPattern`).
- **Switching** a part between a pitched instrument and the drums rewrites nothing: each note keeps its MIDI number, which the kit reads as a drum (a key outside the map is drawn on the middle line as `unknown`) and a pitched staff reads as a pitch.

## MusicXML

The converter reads and writes score-partwise MusicXML 4.0: parts, clefs, transposition, key and time signatures (a pickup or a bar split in two keeps its own length), tempo, ties, triplets down to 32nds, 32nd and 64th notes, articulations, dynamics, hairpins, slurs, lyrics, chord symbols, guitar techniques, tablature, and repeats with endings, Segno, Coda and jumps. What the score cannot hold is counted in `dropped` on import (the dialog shows it) and in `skipped` on export. Notes are written from the whole note down to the 64th, with dots down to the 32nd, and as triplets from the quarter to the 32nd (48 ticks to a quarter note, so every one of those is a whole tick). Known limits: a start or length that is not on the 64th grid or a 3:2 triplet grid (a 128th note, a quintuplet, a septuplet, a nested tuplet) cannot be written. The import keeps such a note at its true place and lists it in `dropped` as `approximated note: ...` (the dialog shows the count in its own section); the export writes the nearest value and lists every note it moved, shortened or lengthened in `skipped` with its part, measure and the amount (the toast counts them). Grace notes, ornaments, a tempo change after the first, and a key or clef change after the start are dropped on import.

Drum parts are unpitched percussion. The export writes each hit as `<unpitched>` at its place on the percussion clef (`<display-step>`, `<display-octave>`) with a `<notehead>`, a `<stem>`, an `<instrument>` that names its piece and, in the part list, a `<midi-instrument>` with `<midi-unpitched>` (the MIDI key plus one, as the format counts) and channel 10; the hands are voice 1 and the feet voice 2, an accent and a dynamic are written, an open hi-hat also gets `<technical><open/>`, and the part has no key. The import reads a part with percussion clef or unpitched notes as a drum part: each note's `<instrument>` is looked up in the part list's `<midi-unpitched>` to get its MIDI key, and a note with no instrument is read by where it sits on the staff and its notehead (G5 with an x is the hi-hat, G5 with a round head is not in the map). A hit whose key the drum map does not have is counted as `unpitched note not in the drum map`; stems and noteheads of a drum part are not reported lost, because they are drawn again from the map. A drum hit's length is not written (it runs to the next hit of its voice), so a round trip keeps keys and starts, not the length a hit was stored with. A percussion part of pitched notes is still dropped (`percussion part`).

Repeats follow where a mark sits in its measure: a jump (To Coda, D.C., D.S., Fine) above the first note of measure N belongs to the end of measure N-1, one after the last note belongs to N; a Segno or Coda after the last note of N is the start of N+1. The exporter writes targets before a measure's notes and jumps after them, each with `<words>` and `<sound>`. The rule is documented on `placeMarks` in `score/musicxml/import.ts`.

The converter's tests are in `packages/score/tests/musicxml-*.test.ts` with small files under `packages/score/tests/fixtures/musicxml/`; the Project round trips are in `tests/musicxml-binding.test.ts` and `tests/mxl.test.ts`.

### Check an export with music21

music21 is a separate MusicXML reader, which makes it a good judge of the export. It is not part of the app and not a dependency. Create a scratch environment outside the repository (never commit it), write the exports of the fixtures, the templates and generated scores, and compare:

```sh
uv venv /tmp/m21env && uv pip install --python /tmp/m21env/bin/python music21
MUSICXML_DUMP_DIR=/tmp/xml-dump npx vitest run tests/musicxml-oracle-dump.test.ts
/tmp/m21env/bin/python scripts/check-musicxml-music21.py /tmp/xml-dump
```

[check-musicxml-music21.py](./scripts/check-musicxml-music21.py) compares, for each file and each part: the notes with sounding pitch, offset and length (ties merged; for a drum part the number of hits, their offsets, their places on the staff and their noteheads), written key, time signatures, measure count, lyrics, dynamics, hairpins, slurs, chord symbols, tempo and the order of the repeat expansion. It prints every mismatch and exits 1 if there is one. Where music21 itself is wrong (its `stripTies` merges notes of two voices, its repeat expander gives up on some structures) the script says so in a dotted note instead of counting it.

### Try real files

music21 ships a corpus of public-domain scores (`site-packages/music21/corpus/`, `.mxl` and `.xml`). Import them in a scratch script or test, and do not copy any into the repository. [musicxml-corpus.test.ts](./tests/musicxml-corpus.test.ts) does that sweep: it imports every file in a list, exports it, imports the export and writes the note counts of each part before and after (`CORPUS_LIST=/some/list.txt CORPUS_OUT=/some/out.json npx vitest run tests/musicxml-corpus.test.ts`; the list is one path per line, and the files are read where they are).
