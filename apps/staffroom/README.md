# Staffroom

Write, play and download scores in your browser. Pick a template, click a note or press **N** to enter notes from the keyboard, press **Space** to hear the score, and take it home as PDF, PNG, MusicXML, MIDI or audio. The parts and the score's settings are one row of chips above the score; language, theme and the change history are in a side panel on the right. An AI agent can join through MCP on your own machine: it is off until you allow it in Settings, and then Claude Code or another MCP client edits the same score through named operations, in the same undo history.

## Built with Audiorective

All packages below use the `@audiorective/` scope.

| Packages           | Role in Staffroom                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `score`            | The rules of notation as pure functions of plain data: staff layout, spelling, keys and meters, what each mark sounds like, repeat order and unrolling, and MusicXML in and out.                                                            |
| `daw`, `daw/score` | Hold the score as a `Project` (notes, tempo, meter, edit history, several writers) and play it through a `Workspace` whose tracks use the sampler. `daw/score` reads the Project into plain data and writes score edits back as operations. |
| `daw/mcp`, `mcp`   | `daw/mcp` turns the Project into agent tools; `mcp` carries them from the page over a WebSocket to a local relay that an agent host starts.                                                                                                 |
| `clock`            | Count bars through every meter change, so the metronome and the count-in click on the right beats.                                                                                                                                          |
| `core`             | `effect` keeps the screen in step with the Project's cells.                                                                                                                                                                                 |

The staff is drawn with VexFlow. Instrument sounds are sampled notes rendered from FluidR3 and played through the Project's sampler.

## What you can do

- **Write.** Click a note or rest, or press **N** for input mode. Letters set the pitch, digits set the length, arrow keys change it by a semitone or an octave. Guitar parts show a tab staff, where digits are frets. The strings and frets you do not choose are picked so that the hand stays in one position. A drum part (Drum kit) is a percussion staff where each letter is a kit piece.
- **Mark up.** Articulations, slurs, crescendo and diminuendo, dynamics, chord symbols, lyrics under the notes (several verses), guitar bends, slides, hammer-ons, palm mutes and vibrato. Marks that change sound do change it: a crescendo makes the notes louder, a bend raises the pitch.
- **Shape the piece.** Change the time signature for the whole piece or from a measure, the key signature, the tempo, and add repeat bars, endings, Segno, Coda, Fine, D.C. and D.S. Playback follows the repeats and the playhead jumps back with them.
- **Exchange files.** The **New score** menu imports MusicXML (`.musicxml`, `.xml` and compressed `.mxl`). You can also drop a file on the score. An import replaces the score as one step you can undo, and a dialog counts what the file held that Staffroom does not keep. The **Download** menu in the top bar takes the score home as `<title>.pdf` (A4 pages at 300 dpi, black on white, title on page 1, page numbers from page 2, cut between whole systems), `<title>.png` (the same pages; several arrive as `<title>.zip` of `page-1.png`…), `<title>.musicxml`, `<title>.mid` (the playback Project, so repeats are written out) and `<title>.wav` (the whole piece rendered offline with the loaded sounds, plus a two-second tail). The print pages, the PDF and zip writers and the audio render load on first use. `pnpm test:download-e2e` downloads each one in a real page and checks it.
- **Switch language.** The interface is in English and Traditional Chinese. It starts in your browser's language (any `zh` locale gives Traditional Chinese, everything else English); the switch in Settings (the gear in the top bar) changes it at once without touching the piece, and the choice is remembered. Instrument names use each language's standard names; music terms such as `rit.` and the dynamics letters are not translated. The words live in `src/i18n/` (`zh/*.ts` is the source of truth, `en/*.ts` must cover the same ids).
- **Work with an agent (optional).** Turn on "Allow an external agent to connect" in Settings (the gear), which also shows how to connect one (the tool list is in `apps/staffroom/MCP.md`). The top bar then shows a You chip and an Agent chip; the chip opens the Agent tab with its status, its proposals and its activity log. With "Propose first" (the default) it shows a draft you accept or reject measure by measure; with "Write directly" it writes into the score as you watch. You can undo its last batch without touching your own edits.

## Keyboard

| Keys                                        | What they do                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `N`, `Esc`                                  | Start and leave input mode; `Esc` also clears the selection.                                                                                                                                                                                                                                                                                                                                   |
| `A`–`G`                                     | Input mode: enter that note. With notes selected: move them to that letter.                                                                                                                                                                                                                                                                                                                    |
| Drum staff: `A` `B` `C` `D` `E` `F` …       | Input mode: enter a kit piece (A bass drum, B snare, C closed hi-hat, D open hi-hat, E crash, F ride, G high-mid tom, H high floor tom; X side stick, P pedal hi-hat, T high tom, Y clap, K cowbell, Z tambourine, W ride bell, L U M low toms). A second piece on the same beat makes a chord; `↑` `↓` move the selected hit to the next piece up or down. The **Drums** menu lists them all. |
| `3` `4` `5` `6` `7`                         | Sixteenth, eighth, quarter, half and whole note. `.` adds a dot, `0` enters a rest.                                                                                                                                                                                                                                                                                                            |
| `Ctrl 3` or `Alt 3`                         | Triplet: turn the selected value, or the next entry, into three notes of the next shorter unit.                                                                                                                                                                                                                                                                                                |
| `↑` `↓`, `Ctrl ↑` `Ctrl ↓`                  | Raise or lower by a semitone, or by an octave. `J` swaps ♯ and ♭ spelling.                                                                                                                                                                                                                                                                                                                     |
| `←` `→`, `Shift` + click                    | Move the selection or input cursor; select a range of notes.                                                                                                                                                                                                                                                                                                                                   |
| Drag along a staff                          | Select whole measures. A connected agent knows which ones you mean by "these measures".                                                                                                                                                                                                                                                                                                        |
| Tab staff: digits, `↑` `↓`, `Alt ↑` `Alt ↓` | Enter a fret; choose the string in input mode; move a selected note to the next string. `-` and `+` make the entry shorter or longer.                                                                                                                                                                                                                                                          |
| `S`, `<`, `>`                               | Slur, crescendo and diminuendo over the selected range.                                                                                                                                                                                                                                                                                                                                        |
| `Shift S`, `Shift N`, `Shift V`             | Staccato, tenuto, accent.                                                                                                                                                                                                                                                                                                                                                                      |
| `Shift B` `H` `L` `P` `W`                   | Guitar bend, hammer-on or pull-off, slide, palm mute, vibrato.                                                                                                                                                                                                                                                                                                                                 |
| `Ctrl Alt 1`, `Ctrl Alt 2`, `Ctrl Alt 0`    | Write the selected notes in voice 1 (stems up), voice 2 (stems down) or the automatic voice. The 聲部 menu does the same and shows the voice of the selection.                                                                                                                                                                                                                                 |
| `Ctrl K`                                    | Chord symbol on the selected note (empty text removes it).                                                                                                                                                                                                                                                                                                                                     |
| `Ctrl L`                                    | Lyrics: type a syllable, `Space` for the next note, `-` to continue the word, `Enter` for the next verse, `Esc` to stop.                                                                                                                                                                                                                                                                       |
| `Delete`                                    | Remove the selected notes.                                                                                                                                                                                                                                                                                                                                                                     |
| `Ctrl Z`, `Ctrl Shift Z`                    | Undo and redo your own edits. The agent's edits have their own undo button.                                                                                                                                                                                                                                                                                                                    |
| `Space`                                     | Play and pause.                                                                                                                                                                                                                                                                                                                                                                                |

## What an agent can do

Every edit an agent makes is a named operation on the Project, so it appears in the history under the agent's name and is one undo step. The operations are registered in [app/model.ts](./src/app/model.ts) and defined in [`@audiorective/daw/score`](https://github.com/rytho-ai/audiorective/tree/main/packages/daw/src/score):

| Operation                  | What it does                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------- |
| `score.read`               | Read the score as text: one line per measure per part, with note IDs and marks. A query.          |
| `score.exportMusicXml`     | Read the whole score as a MusicXML text. A query.                                                 |
| `score.writeRange`         | Replace the notes of a part in a range of beats, keeping the marks of notes that stay.            |
| `score.writeDrumPattern`   | Write a drum part from a one-line pattern such as `hh: xxxxxxxx \| sd: ..x...x. \| bd: x...x...`. |
| `score.setMark`            | Set or clear a mark on notes, or a range mark such as a slur or hairpin between two notes.        |
| `score.setTimeSignature`   | Change the time signature for the whole piece or from a measure.                                  |
| `score.setKey`             | Set the key signature.                                                                            |
| `score.setTempo`           | Set the starting tempo.                                                                           |
| `score.setRepeat`          | Set or clear the repeat marks of one measure; the answer lists problems in the structure.         |
| `score.proposeKeyAndMeter` | Turn a key and beats analysis into a proposed key, meter and tempo. A query: it changes nothing.  |

An agent reaches the same list through the DAW's MCP tools (`run_operation`); see [MCP tools for the DAW](../../docs/mcp-daw.md) and [Extensions](../../docs/daw-editing.md#extensions). The page keeps its Project in `window.__score` for inspection.

## How it works

**Project with score data → pure rules → drawn staff and playback**

The notes are an ordinary MIDI clip per part. What a score needs beyond notes (instruments, spelling, marks, lyrics, frets, key, repeats) lives in Project extensions, and each part's sound is derived from its marks. The rules that decide what a score looks like and what the marks mean are pure functions in [`@audiorective/score`](https://github.com/rytho-ai/audiorective/tree/main/packages/score/src); [`@audiorective/daw/score`](https://github.com/rytho-ai/audiorective/tree/main/packages/daw/src/score) applies them to the Project inside one edit; the files under `src/`, wired together in [main.ts](./src/main.ts), are the screen. `apps/staffroom/DEVELOPMENT.md` explains the boundary.

A score with repeats sounds in a different order than it is written, and the transport has no jumps. Staffroom keeps a second, playback-only Project with the repeats unrolled and plays that one, mapping the playhead back to the written measure. Nothing is ever written back to the written Project.

## How an agent connects

The page serves tools; it does not talk to a model. [`agentTools()`](./src/agent-bridge/tools.ts) wraps the library's DAW tools for the written score and adds `score_guide`, `score_status` and `propose_measures`. [`installAgentBridge()`](./src/agent-bridge/bridge.ts) connects them to the relay (`packages/mcp`) that Claude Code or another MCP client starts, and reports each call so the Agent tab can log it. The switch in Settings turns the connection on (it is off by default, and the bridge code is only fetched once it is on); [app/external-session.ts](./src/app/external-session.ts) holds the wiring and `apps/staffroom/MCP.md` lists every tool. In **先提議** the editing tools are refused and the agent sends measures with `propose_measures`; they wait in [`ProposalStore`](./src/proposals.ts) as purple drafts until you accept or reject them. In **直接寫入** its edits land at once as author `agent`, one undo step each.

## Patterns to Explore

### Give an agent a safe way to edit a measure

`score.writeRange` compares the notes you ask for with the notes that are there, and keeps a note (and its marks) when its start and pitch match or only its length changes. An agent can rewrite a bar without deleting the guitar bend you placed.

[Extensions and operations](../../docs/daw-editing.md#extensions) · [`writeRange()`](https://github.com/rytho-ai/audiorective/blob/main/packages/daw/src/score/range.ts) · [`writeMeasure()`](./src/proposals.ts)

### Let two writers share one score

The person's edits and the agent's carry different authors. Undo for one writer leaves the other's later edits alone, and says so when the two touched the same note.

[Several writers on one song](../../docs/daw-editing.md#several-writers-on-one-song) · [`undoAgentBatch()`](./src/ui/history.ts)

### Let an agent propose instead of write

Serve the same tools in two modes and read the mode on every call. In propose mode every editing tool answers with a refusal that names `propose_measures`, so a measure reaches the score only after the person accepts it, and one accept is one undo step.

[MCP tools for the DAW](../../docs/mcp-daw.md#tools) · [`agentTools()`](./src/agent-bridge/tools.ts) · [`ProposalStore`](./src/proposals.ts)

### Play a score that jumps

Unroll the written score into a second Project for playback, keep note IDs stable across passes, and map the playhead back to the written measure.

[Repeats play through a second project](../../docs/daw-score.md#repeats-play-through-a-second-project) · [`createPlayback()`](https://github.com/rytho-ai/audiorective/blob/main/packages/daw/src/score/playback.ts) · [`syncPlayback()`](./src/ui/transport.ts)

## Run locally

After installing dependencies, run these commands from the repository root.

```sh
pnpm -r build
pnpm --filter @audiorective/staffroom dev
```

[Open locally](http://127.0.0.1:5431/) · [Development and testing](./DEVELOPMENT.md)
