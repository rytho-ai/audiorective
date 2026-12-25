# Staffroom agent tools (MCP)

An external agent (Claude Code, Codex) can read and write the open score the way a person does: read it as text, rewrite a measure, add marks, lyrics, repeats, key, meter and tempo, and undo its own steps. The tools are served by the page (`src/agent-bridge/`) to the local `@audiorective/mcp` relay over a WebSocket on 127.0.0.1. Nothing leaves the machine.

The agent always works on the **written** score (what the person edits and saves), as author `agent`, never on the unrolled playback copy.

## Connect

1. Add the relay to the agent host. The host runs it from npm by itself (it needs Node.js). It listens on `127.0.0.1:7777`; `--port` changes it.

   ```sh
   claude mcp add staffroom -- npx -y @audiorective/mcp@next --port 7777
   codex mcp add staffroom -- npx -y @audiorective/mcp@next --port 7777
   ```

   A page not served from this machine needs `--allow-origin <its origin>` at the end: the relay accepts loopback origins only by default. For the public site that is `--allow-origin https://audiorective.rytho.ai`.

   To run the relay of this checkout instead, build it with `pnpm --filter @audiorective/mcp build` and use `node <repo>/packages/mcp/dist/cli.js` in place of `npx -y @audiorective/mcp@next`.

2. Start a new agent session.
3. Open the Staffroom page and, in Settings (the gear), turn on 允許外部 Agent 連線 / "Allow an external agent to connect" (see "In the page" below). The page connects to `ws://127.0.0.1:<port>` and reconnects on its own until the relay is up. One page at a time: a newer page replaces the older, and the older one reports "replaced".
4. The agent calls `score_status` (short: the mode, its proposals, the person's selection, the parts), reads `score_guide` once for the manual, then calls `run_operation` with `score.read`.

### In the page

The agent is an optional extra and is off by default. Settings (the gear in the top bar, a panel docked on the right) holds the switch, the port, the status, the mode and the "How to connect" steps with the two commands to run; with no agent connected it says 未連線. Once it is on, a You chip and an Agent chip appear in the top bar; the Agent chip opens the Agent tab (status, mode, the proposal card and the activity log), and the History tab shows "Undo the agent's last batch".

1. Add the relay as in "Connect" above. "How to connect" shows the command for Claude Code and for Codex, each with a copy button, the port you set and, when the page is not served from this machine, `--allow-origin <origin>`. The default port is 7777; type another in the port box and press Enter, and the commands follow it. It must match the `--port` the relay was added with.
2. Turn on **允許外部 Agent 連線** in Settings. Settings (switch, port) are kept in `localStorage`, so the page connects again after a reload. On a public address Chrome asks once whether the page may reach apps on this device: choose Allow. Until then, or when it is blocked, the status says so.
3. Choose **先提議** (the default) or **直接寫入** with the mode switch. The agent reads it on every call, so it takes effect at once.

What the status says:

| status   | meaning                                                                                                                                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 未連線   | the switch is off; nothing is served and the relay answers that no page is connected                                                                                                                                                                                                                                                        |
| 連線中   | trying to reach `ws://127.0.0.1:<port>`                                                                                                                                                                                                                                                                                                     |
| 已連線   | the relay has the page; the agent can call the tools                                                                                                                                                                                                                                                                                        |
| 連線失敗 | the reason is written under it: the relay is not reachable (nothing listens on the port; the page retries by itself), the browser does not let the page reach this computer, the connection was lost (the relay stopped), or the page was replaced by another one. **重新連線** tries again now, and takes the relay back from another page |

While connected, every call is one line in the log: the tool in plain words, its arguments in one line, ok or the error text, and for an edit the part and measures that changed. The newest is at the bottom and the log keeps the last 60.

Proposals from `propose_measures` go to one store: purple boxes in the score, ✓ ✕ per measure, 全部接受 / 全部拒絕 and 按住看原本 in the card, which also shows the agent's reason. Accepting writes as author "agent" (one undo step per accept), and a person's edit in a proposed measure drops that measure's proposal. In 直接寫入 the agent's edits are steps of the author "agent": **撤回 Agent 上一批** takes back its last step, the history list shows them in the agent colour, the notes it wrote flash in the agent colour, and its `select` pointer is drawn as the agent cursor. The page does not stop the agent from editing where you are working; the guide tells it to read your selection first.

To connect Claude Code to the page you have open: run `claude mcp add staffroom -- npx -y @audiorective/mcp@next --port 7777`, start a new Claude Code session, turn on 允許外部 Agent 連線 in Settings in the page, then ask Claude Code to call `score_status`, read `score_guide` once and read the score.

Code wiring: `src/app/external-session.ts` builds `agentTools({ project, mode, proposals, save })` and `installAgentBridge({ tools, project, url, onStatus, onCall })`. The host supplies the written Project, a `mode()` getter and a `ProposalSink` that writes to `src/proposals.ts`. The sink also answers `status()` (open proposals and what the person did with the answered ones, each reported once), which `score_status` reads. `export_midi` saves the file through the browser's download.

## Tools

The list is the same in both modes (an MCP client caches it); the mode is checked at every call.

| tool                 | does                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `score_guide`        | this guide, the parts (index and clip ID), the meter and the mode at that moment. A manual: call it once, not to learn the mode                                                                                                                                                                                                                                                |
| `score_status`       | short and read-only: the mode now, this agent's proposals that wait (part and measures), what the person did with the last ones since the last call, the person's selection (part and measure) and a one-line list of parts (index, name, instrument, clip ID)                                                                                                                 |
| `read_project`       | title, tempo, meter, the person's selection and the other writers', the version, undo history, and the operations with their input schemas                                                                                                                                                                                                                                     |
| `find`, `read_notes` | locate clips; list a clip's raw notes                                                                                                                                                                                                                                                                                                                                          |
| `apply_edits`        | raw project edits as one undo step (live only). Rewriting music with it drops marks: prefer `score.writeRange`                                                                                                                                                                                                                                                                 |
| `undo`               | undo the agent's own newest edit; the person's edits stay (live only)                                                                                                                                                                                                                                                                                                          |
| `select`             | move the agent's own selection pointer; never changes the song (both modes)                                                                                                                                                                                                                                                                                                    |
| `run_operation`      | the app's operations: `score.read`, `score.writeRange`, `score.writeDrumPattern`, `score.setMark`, `score.setKey`, `score.setTimeSignature`, `score.setTempo`, `score.setMeasureCount`, `score.setSpelling`, `score.setVoice`, `score.setNotation`, `score.setTitle`, `score.setRepeat`, `score.exportMusicXml`, `score.proposeKeyAndMeter`. Read-only ones work in both modes |
| `export_midi`        | the written score as a Standard MIDI File through the page's save handler                                                                                                                                                                                                                                                                                                      |
| `propose_measures`   | suggest notes for measures of a part (index or clip ID); the person accepts or rejects (propose mode only)                                                                                                                                                                                                                                                                     |

### `score_status` result

One short JSON line, for example:

```json
{
  "mode": "propose",
  "pending": [{ "part": 0, "measures": [6] }],
  "lastProposal": [{ "part": 0, "accepted": [3], "rejected": [4], "dropped": [5] }],
  "selection": { "part": 1, "measure": 2 },
  "parts": "0 長笛 flute clip2; 1 小提琴 violin clip4"
}
```

- `pending`: this agent's proposals the person has not answered, by part index and measure (from 1).
- `lastProposal`: what the person did since the last `score_status` call, by part: `accepted`, `rejected`, or `dropped` (the person edited that measure, which drops its proposal). `null` when nothing was answered. Each answer is reported once.
- `selection`: the person's selected note or input cursor as part index (null when the cursor is on the ruler) and measure; `null` when they have none.
- `parts`: index, name, instrument and clip ID of every part.

`read_notes` and the `clipId` inside `run_operation` arguments take a part's index as well as its clip ID. Every tool description is under 600 characters with the essentials first, because a client may cut a long one (the library's own `apply_edits` text is about 17,000, so Staffroom replaces it with a short one; the operation types it lists are in the tool's input schema, and a wrong field answers with the allowed list).

Left out on purpose: `listen`, `export_stems` (they render audio, and the written score is not what plays when it has repeats), `read_device_params` and `read_automation` (a score has no devices or lanes), `save_as` (a `.dawproject` file; use `score.exportMusicXml`).

## Modes

- **live**: edits land in the score at once, each one an undo step under author `agent`.
- **propose**: nothing an agent calls may change the written score. `apply_edits`, `undo` and every operation that is not read-only are refused with a message pointing to `propose_measures`; the library's own read-only permission backs this up. `propose_measures` validates each measure against the score's measure map (a note must start and end inside its measure) and hands it to the host's `ProposalSink`.

The host can switch the mode at any time; the next call sees it, with no reconnect. The agent learns the mode from `score_status` (a few lines), not from `score_guide` (the whole manual), and a refused edit names both `propose_measures` and `score_status`.

## Guide the agent receives

`score_guide` returns this text, followed by the score's measure count, meter, parts and the current mode.

```text
Staffroom is a notation editor. The score is a list of parts (one per instrument), each cut into measures. Work like a copyist: read the page, change a measure, read it again.

Read
- Call run_operation { name: "score.read" } first. It prints the score as text: one line per measure per part, with notes (F#4 q, chords C4+E4+G4 h, rests r q, ties ~), the marks on each note in braces, and note IDs after @. It also prints the key, the meter, repeats and each part's clip ID.
- Measures are numbered from 1 in tools you call by measure. Beats count quarter notes from the start of the piece (measure 1 starts at beat 0; in 4/4 measure 3 covers beats 8 to 12).
- read_project shows the person's selection and the version; read_notes lists a clip's raw notes.
- score_status is a short answer, cheap to call often: the mode, your proposals that are waiting, what the person did with them, where the person is working (part and measure) and the parts (index, name, instrument, clip ID). The parts count from 0 in read order. Wherever a tool wants a part (propose_measures, read_notes, the clipId of a run_operation), the index and the clip ID both work.

Write
- Prefer run_operation { name: "score.writeRange", args: { clipId, from, to, notes } } over apply_edits. It rewrites the notes that start in beats [from, to). A note that keeps its start and pitch (or changes only pitch or length) stays the same note, so its marks (staccato, slurs, dynamics, lyrics, bends) stay. Removing and re-adding notes with apply_edits drops their marks.
- Drum parts (instrument drums) read as kit pieces, not pitches: "drums m1 up: hh e | hh+sd e | ..." and "drums m1 down: bd q | r q | ...", where up is the hands (stems up), down the feet, and a hit's length is not written. score.read lists the piece ids with their MIDI keys. Write a drum part with run_operation { name: "score.writeDrumPattern", args: { clipId, fromMeasure, pattern, cell?, repeat? } }, for example pattern "hh: xxxxxxxx | sd: ..x...x. | bd: x...x...", which is one 4/4 bar of eighths (x a hit, . no hit; "cell" is "8", "16", "8t" or "16t"). Or use score.writeRange (or propose_measures) with pitch = the drum's MIDI key: 36 bass drum, 38 snare, 42 closed hi-hat, 46 open hi-hat, 49 crash, 51 ride.
- Marks: score.setMark, for example { mark: "hairpin", range: { from: "<noteId>", to: "<noteId>" }, data: { direction: "crescendo" } } or { mark: "staccato", noteIds: ["<noteId>"] }. Note marks take noteIds, range marks take a range, and a wrong call answers with the data it accepts and an example. Besides articulations, dynamics, slurs and lyrics there are pedal (range, data { retakes?: [beats] }), fermata (note, data { hold? }), rit and accel (range, data { target? }) and atempo (note). The guitar techniques (guitar.bend, guitar.slide, guitar.legato, guitar.pm, guitar.vibrato) are only for parts with a tab staff (guitars and bass guitar): on any other part score.setMark refuses them and names the parts that take them. They change playback only: the pedal holds notes, a fermata holds the note about 1.8 times, rit and accel bend the tempo until atempo or the next written tempo change. The written notes and tempo stay as written.
- Repeats: score.setRepeat. Key: score.setKey. Meter: score.setTimeSignature. Title: score.setTitle { title }. Number of measures: score.setMeasureCount { count } (one undo step). Each operation lists its fields in read_project under operations.
- Tempo: score.setTempo { bpm } sets the starting tempo; { bpm, measure, beat? } sets a tempo from a place on; { changes: [{ measure, beat?, bpm }] } replaces every change. score.read lists them.
- Spelling: a note is written as C#, Db and so on by the key. score.setSpelling { spellings: { "<noteId>": "Cb" } } writes a note as C flat (names such as Cb, B#, Fb, E#, F##; "sharp" or "flat" for a black key; null clears). In score.writeRange and propose_measures a note may give "name" (such as "Cb6") instead of "pitch": it sets the pitch and how it is written.
- Voices: a staff holds two voices, 1 (stems up) and 2 (stems down). A note held while others move over or under it (a bass note under a running line) is ONE long note in voice 2, not a chain of tied pieces; the score already gives it voice 2 by itself when it is lower than the moving notes, and score.read then prints two lines for that measure ("piano-left m9 v1: ..." and "piano-left m9 v2: ..."). To choose: score.setVoice { voices: { "<noteId>": 2 } } (1, 2, or null for automatic), or "voice": 1 or 2 on a note in score.writeRange and propose_measures. Notes that start together and last the same time are a chord and stay in one voice. To tell which voice a note is in, read score.read: a measure with two voices has a "v1:" and a "v2:" line, and a measure with one voice has a single line, which is voice 1.
- Writing into a bar that has two voices: score.writeRange replaces every voice of the range unless you pass "voice": 1 or 2 (and "staff": 0 upper or 1 lower on a piano) next to clipId, from and to. With "voice" only the notes of that voice are replaced and the other voice stays exactly as it is, so a melody rewritten in voice 1 keeps the held bass in voice 2. Without "voice" the held bass is removed too, unless you list it again. propose_measures takes the same "voice" and "staff" on each measure.
- Notation: a part is on the five-line staff by default, or in numbered notation (jianpu: scale degrees of the key, 1=do) or both. score.setNotation { clipId, notation: "staff" | "numbered" | "both", staff? } changes only how the page writes it, never the sound. staff (0 = upper, a piano's right hand; 1 = lower, the left hand) changes one staff of a two-staff part, so a piano can number only the right hand; omit it for the whole part. score_status and the parts list mark a part that is not on the staff ("notation numbered", or "notation staff 0 numbered / staff 1 staff" when its staves differ). MusicXML export keeps the choice in a miscellaneous field other software ignores, and import restores it.
- Pitches are MIDI numbers in write calls (60 = C4) and sounding pitch, so a transposing part's written note differs from what you send.
- Every edit is one undo step under the author "agent". undo takes back only your newest edit; the person's own edits stay. If the person changed what your edit touched, undo answers conflict and does nothing.

Working beside the person
- The person may be editing at the same time. Read selection in read_project before you write and stay out of the measure they are in. Pass expectedVersion when you have it; a conflict means re-read and plan again.
- Say what you changed in measures and parts, not in note IDs.

Modes
- live: your edits land in the score at once.
- propose: nothing you call may change the score. apply_edits, undo and every editing operation are refused. Send measures with propose_measures; the person sees them in the score and accepts or rejects each one. Reading, select and export_midi still work.
- The person can switch the mode at any time, and the next call sees it. To know the mode, call score_status; this guide does not need to be read again. After propose_measures, score_status also tells you which measures were accepted, rejected or dropped (the person edited them), so there is no need to wait and re-read the score.

propose_measures arguments: part (0-based index in read order, or the clip ID), measures: [{ measure (from 1), voice? (1 or 2), staff? (0 or 1, piano), notes: [{ pitch, start (beats from that measure's own start), duration (beats), velocity? 0 to 1 }] }], reason (one sentence for the person). A note must start and end inside its measure; split a note that crosses a barline into two.

Example 1, live: bar 3 of the flute is C5 quarter, D5 quarter, E5 half in 4/4.
  run_operation { name: "score.writeRange", args: { clipId: "<flute clip>", from: 8, to: 12, notes: [
    { pitch: 72, start: 8, duration: 1 }, { pitch: 74, start: 9, duration: 1 }, { pitch: 76, start: 10, duration: 2 } ] } }

Example 3, a held bass under moving notes: bar 9 of a piano is a low C held for the whole bar (beats 32 to 36) while the right hand walks E4 F4 G4 A4 in quarters.
  run_operation { name: "score.writeRange", args: { clipId: "<piano clip>", from: 32, to: 36, notes: [
    { pitch: 36, start: 32, duration: 4, voice: 2 },
    { pitch: 64, start: 32, duration: 1, voice: 1 }, { pitch: 65, start: 33, duration: 1, voice: 1 },
    { pitch: 67, start: 34, duration: 1, voice: 1 }, { pitch: 69, start: 35, duration: 1, voice: 1 } ] } }
  The bass is written once as a whole note, never as four tied quarters. Leave "voice" out and the score picks the same voices.

Example 4, a new melody over a held bass you keep: bar 9 of a piano has a low C held for the whole bar in voice 2 and a left-hand line above it in voice 1. Rewrite only the line.
  run_operation { name: "score.writeRange", args: { clipId: "<piano clip>", from: 32, to: 36, voice: 1, staff: 1, notes: [
    { pitch: 52, start: 32, duration: 2 }, { pitch: 55, start: 34, duration: 1 }, { pitch: 57, start: 35, duration: 1 } ] } }
  The bass is not listed and survives. The same call without "voice" and "staff" would remove it. In propose mode: propose_measures { part: 0, reason: "...", measures: [ { measure: 9, voice: 1, staff: 1, notes: [ { pitch: 52, start: 0, duration: 2 }, ... ] } ] }.

Example 2, propose: the same bar, as a suggestion.
  propose_measures { part: 0, reason: "Stepwise rise into the cadence.", measures: [ { measure: 3, notes: [
    { pitch: 72, start: 0, duration: 1 }, { pitch: 74, start: 1, duration: 1 }, { pitch: 76, start: 2, duration: 2 } ] } ] }
```

## Check it without an agent

`pnpm -C apps/staffroom test:mcp-e2e-app` does the same against the real page: it needs the dev server running on `127.0.0.1:5431`, starts the relay on a free port, allows the agent in Settings with real clicks, and drives proposals, accept and reject in the page, a live write, 撤回 Agent 上一批 and the switch off.

`pnpm -C apps/staffroom test:mcp-e2e` starts the relay from this checkout, opens a harness page in headless Chrome and drives the tools through the MCP SDK client: guide, read, write in live mode, refusal and proposal in propose mode, undo. It needs `pnpm --filter @audiorective/mcp build` and Chrome (`PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH`, default `/usr/bin/google-chrome`).

## Gotchas

- The page must be open and connected; with no page the relay answers that none is connected.
- Playback hears an edit only after the host refreshes its playback copy; `playback.inPlayback` in a receipt describes the written score only.
- A conflict (the person edited since `expectedVersion`) changes nothing: read again and re-plan.
