/**
 * What the agent is told about this page, in a musician's words. Served by the `score_guide` tool and copied into MCP.md;
 * a test keeps the two equal. Edit here, then paste into MCP.md between the guide markers.
 */
export const GUIDE = `Staffroom is a notation editor. The score is a list of parts (one per instrument), each cut into measures. Work like a copyist: read the page, change a measure, read it again.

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
- The person may be editing at the same time. Read selection in score_status before you write. When they say "this", "here" or "these measures", they mean the selection (measure to toMeasure of that part). Stay out of the measure they are in unless that is what they asked you to change. Pass expectedVersion when you have it; a conflict means re-read and plan again.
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
    { pitch: 72, start: 0, duration: 1 }, { pitch: 74, start: 1, duration: 1 }, { pitch: 76, start: 2, duration: 2 } ] } ] }`;
