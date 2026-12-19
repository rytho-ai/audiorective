# Staffroom agent tools (MCP)

An external agent (Claude Code, Codex) can read and write the open score the way a person does: read it as text, rewrite a measure, add marks, lyrics, repeats, key, meter and tempo, and undo its own steps. The tools are served by the page (`src/agent-bridge/`) to the local `@audiorective/mcp` relay over a WebSocket on 127.0.0.1. Nothing leaves the machine.

The agent always works on the **written** score (what the person edits and saves), as author `agent`, never on the unrolled playback copy.

## Connect

1. Build the relay once in a checkout (no `dist` until built): `pnpm --filter @audiorective/mcp build`.
2. Register it with the agent host. It listens on `127.0.0.1:7777`; `--port` changes it.

   ```sh
   # from this repository
   claude mcp add staffroom -- node /path/to/audiorective/packages/mcp/dist/cli.js --port 7777
   # once the package is published
   claude mcp add staffroom -- npx -y @audiorective/mcp --port 7777
   # Codex, ~/.codex/config.toml
   #   [mcp_servers.staffroom]
   #   command = "npx"
   #   args = ["-y", "@audiorective/mcp", "--port", "7777"]
   ```

3. Open the Staffroom page. The page connects to `ws://127.0.0.1:7777` and reconnects on its own until the relay is up. One page at a time: a newer page replaces the older, and the older one reports "replaced".
4. The agent calls `score_guide` first, then `run_operation` with `score.read`.

Wiring in the page: `installAgentBridge({ tools: agentTools(host), project, url, onStatus, onCall })` from `src/agent-bridge`. The host supplies the written Project, a `mode()` getter and a `ProposalSink`.

## Tools

The list is the same in both modes (an MCP client caches it); the mode is checked at every call.

| tool                 | does                                                                                                                                                                                                                                          |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `score_guide`        | this guide, the parts (index and clip ID), the meter and the current mode                                                                                                                                                                     |
| `read_project`       | title, tempo, meter, the person's selection and the other writers', the version, undo history, and the operations with their input schemas                                                                                                    |
| `find`, `read_notes` | locate clips; list a clip's raw notes                                                                                                                                                                                                         |
| `apply_edits`        | raw project edits as one undo step (live only). Rewriting music with it drops marks: prefer `score.writeRange`                                                                                                                                |
| `undo`               | undo the agent's own newest edit; the person's edits stay (live only)                                                                                                                                                                         |
| `select`             | move the agent's own selection pointer; never changes the song (both modes)                                                                                                                                                                   |
| `run_operation`      | the app's operations: `score.read`, `score.writeRange`, `score.setMark`, `score.setKey`, `score.setTimeSignature`, `score.setTempo`, `score.setRepeat`, `score.exportMusicXml`, `score.proposeKeyAndMeter`. Read-only ones work in both modes |
| `export_midi`        | the written score as a Standard MIDI File through the page's save handler                                                                                                                                                                     |
| `propose_measures`   | suggest notes for measures; the person accepts or rejects (propose mode only)                                                                                                                                                                 |

Left out on purpose: `listen`, `export_stems` (they render audio, and the written score is not what plays when it has repeats), `read_device_params` and `read_automation` (a score has no devices or lanes), `save_as` (a `.dawproject` file; use `score.exportMusicXml`).

## Modes

- **live**: edits land in the score at once, each one an undo step under author `agent`.
- **propose**: nothing an agent calls may change the written score. `apply_edits`, `undo` and every operation that is not read-only are refused with a message pointing to `propose_measures`; the library's own read-only permission backs this up. `propose_measures` validates each measure against the score's measure map (a note must start and end inside its measure) and hands it to the host's `ProposalSink`.

The host can switch the mode at any time; the next call sees it, with no reconnect.

## Guide the agent receives

`score_guide` returns this text, followed by the score's measure count, meter, parts and the current mode.

```text
Staffroom is a notation editor. The score is a list of parts (one per instrument), each cut into measures. Work like a copyist: read the page, change a measure, read it again.

Read
- Call run_operation { name: "score.read" } first. It prints the score as text: one line per measure per part, with notes (F#4 q, chords C4+E4+G4 h, rests r q, ties ~), the marks on each note in braces, and note IDs after @. It also prints the key, the meter, repeats and each part's clip ID.
- Measures are numbered from 1 in tools you call by measure. Beats count quarter notes from the start of the piece (measure 1 starts at beat 0; in 4/4 measure 3 covers beats 8 to 12).
- read_project shows the person's selection and the version; read_notes lists a clip's raw notes.

Write
- Prefer run_operation { name: "score.writeRange", args: { clipId, from, to, notes } } over apply_edits. It rewrites the notes that start in beats [from, to). A note that keeps its start and pitch (or changes only pitch or length) stays the same note, so its marks (staccato, slurs, dynamics, lyrics, bends) stay. Removing and re-adding notes with apply_edits drops their marks.
- Marks: score.setMark. Lyrics are marks too. Repeats: score.setRepeat. Key: score.setKey. Meter: score.setTimeSignature. Tempo: score.setTempo. Each operation lists its fields in read_project under operations.
- Pitches are MIDI numbers in write calls (60 = C4) and sounding pitch, so a transposing part's written note differs from what you send.
- Every edit is one undo step under the author "agent". undo takes back only your newest edit; the person's own edits stay. If the person changed what your edit touched, undo answers conflict and does nothing.

Working beside the person
- The person may be editing at the same time. Read selection in read_project before you write and stay out of the measure they are in. Pass expectedVersion when you have it; a conflict means re-read and plan again.
- Say what you changed in measures and parts, not in note IDs.

Modes
- live: your edits land in the score at once.
- propose: nothing you call may change the score. apply_edits, undo and every editing operation are refused. Send measures with propose_measures; the person sees them in the score and accepts or rejects each one. Reading, select and export_midi still work.

propose_measures arguments: part (0-based index in read order, or the clip ID), measures: [{ measure (from 1), notes: [{ pitch, start (beats from that measure's own start), duration (beats), velocity? 0 to 1 }] }], reason (one sentence for the person). A note must start and end inside its measure; split a note that crosses a barline into two.

Example 1, live: bar 3 of the flute is C5 quarter, D5 quarter, E5 half in 4/4.
  run_operation { name: "score.writeRange", args: { clipId: "<flute clip>", from: 8, to: 12, notes: [
    { pitch: 72, start: 8, duration: 1 }, { pitch: 74, start: 9, duration: 1 }, { pitch: 76, start: 10, duration: 2 } ] } }

Example 2, propose: the same bar, as a suggestion.
  propose_measures { part: 0, reason: "Stepwise rise into the cadence.", measures: [ { measure: 3, notes: [
    { pitch: 72, start: 0, duration: 1 }, { pitch: 74, start: 1, duration: 1 }, { pitch: 76, start: 2, duration: 2 } ] } ] }
```

## Check it without an agent

`pnpm -C apps/staffroom test:mcp-e2e` starts the relay from this checkout, opens a harness page in headless Chrome and drives the tools through the MCP SDK client: guide, read, write in live mode, refusal and proposal in propose mode, undo. It needs `pnpm --filter @audiorective/mcp build` and Chrome (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, default `/usr/bin/google-chrome`).

## Gotchas

- The page must be open and connected; with no page the relay answers that none is connected.
- Playback hears an edit only after the host refreshes its playback copy; `playback.inPlayback` in a receipt describes the written score only.
- A conflict (the person edited since `expectedVersion`) changes nothing: read again and re-plan.
