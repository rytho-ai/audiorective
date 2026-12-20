/**
 * What the person's keys and buttons do to the notes: enter, change pitch or length, delete, respell, accidentals, a letter key, a fret number, a guitar string. Each is one undo step by "you".
 *
 * Reads: `state`, the Project.
 */

import { proposals } from "../app/agent-session";
import {
  context,
  fretsCell,
  keyOf,
  map,
  mine,
  partClip,
  parts,
  project,
  scoreEnv,
  shiftOf,
  spellingCell,
  syncMine,
  syncSound,
  tabOf,
} from "../app/model";
import { endTriplet, noteLength, state } from "../app/state";
import { editNotes, setVoice } from "@audiorective/daw/score";
import { YOU } from "../authors";
import {
  clearSpan,
  DRUM_RING_SECONDS,
  drumForKey,
  INSTRUMENTS,
  isKit,
  isTab,
  keyForShortcut,
  measureAtBeat,
  neighbourKey,
  onStaff,
  pitchForLetter,
  pitchName,
  planDrumEntry,
  spell,
  spellingOf,
  spellingsOf,
  type Spelling,
  staffMiddle,
  toBeats,
  toTicks,
} from "@audiorective/score";
import { scheduleRender } from "../ui/render-loop";
import { toast } from "../ui/toast";
import { drumNameOfKey, drumPieceName } from "../names";

/** Whether a part is a drum kit: its notes are drum-map keys, so the pitch commands do not apply to it. */
export const kitPart = (part: number): boolean => {
  const p = parts()[part];
  return !!p && isKit(p.instrument);
};
const NO_PITCH = "鼓組沒有音高：用 ↑ ↓ 換鼓件，或按鼓件的字母";
/** The drum staff the person is working on: the input cursor's, else the selection's. */
export function kitTarget(): { part: number; staff: number } | undefined {
  const at = state.input ?? state.selection;
  return at && kitPart(at.part) ? { part: at.part, staff: at.staff } : undefined;
}

const isBlackKey = (pitch: number) => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);

export function afterHumanEdit(part: number, starts: number[]) {
  const p = parts()[part];
  let dropped = false;
  for (const s of starts) dropped = proposals.invalidate(p.clipId, measureAtBeat(map(), s)?.index ?? 0) || dropped;
  if (dropped) toast("你改了 Agent 提議中的小節，那一小節的提議作廢了");
  mine.point(state.input ? { trackId: p.trackId, beat: toBeats(state.input.pos) } : null);
}
export function audition(part: number, pitches: number[]) {
  if (!state.workspace) return;
  void context.resume();
  const p = parts()[part];
  // A drum rings by itself: hold it as playback does, and let the hi-hat choke stop it.
  const hold = kitPart(part) ? DRUM_RING_SECONDS : 0.45;
  for (const pitch of pitches) {
    try {
      state.workspace.playNote(p.trackId, { pitch, velocity: 0.8 }).noteOff(context.currentTime + hold);
    } catch {
      /* instrument still loading */
    }
  }
}

/**
 * Enter a drum hit (a MIDI key of the kit) at a tick position, or clear the hits of the span with `null` (a rest). A piece added where
 * hits already are joins them as a chord (see `planDrumEntry`); nothing else is replaced, because a drum has no length on the staff.
 */
function insertDrumAt(part: number, staff: number, pos: number, key: number | null) {
  const { clip } = partClip(part);
  const start = toBeats(pos);
  const end = map().totalBeats;
  const length = Math.min(noteLength(), end - start);
  if (length <= 0) return;
  const piece = key === null ? undefined : drumForKey(key);
  project.edit(
    key === null ? "輸入休止符" : `輸入${piece ? drumPieceName(piece) : "鼓"}`,
    () => {
      editNotes(project, clip, scoreEnv(), (draft) => {
        const gone = new Set<string>();
        if (key === null) {
          for (const n of draft) if (n.start >= start - 1e-6 && n.start < start + length - 1e-6) gone.add(n.id!);
        } else {
          const plan = planDrumEntry(
            draft.filter((n) => Math.abs(n.start - start) < 1e-6).map((n) => ({ id: n.id!, pitch: n.pitch })),
            key,
          );
          plan.remove.forEach((id) => gone.add(id));
          if (plan.add) draft.push({ pitch: key, velocity: 0.78, start, duration: length });
        }
        if (gone.size) draft.splice(0, draft.length, ...draft.filter((n) => !gone.has(n.id!)));
      });
      syncSound(part);
    },
    { author: YOU },
  );
  afterHumanEdit(part, [start]);
  if (key !== null) {
    const created = clip.midi.notes.value.find((n) => Math.abs(n.start - start) < 1e-6 && n.pitch === key);
    state.selection = created ? { kind: "notes", part, staff, ids: [created.id], anchor: created.id } : null;
    syncMine(part, created ? [created.id] : []);
    audition(part, [key]);
  }
  if (state.input) state.input = { ...state.input, pos: Math.min(toTicks(end) - 1, pos + toTicks(length)) };
  if (state.tripletRun && (!state.input || state.input.pos >= state.tripletRun.end)) endTriplet();
  scheduleRender();
}

/**
 * A drum letter (MuseScore's: A bass drum, B snare, C closed hi-hat ...) pressed on a drum staff: in input mode it enters that piece at the
 * cursor with the current value, on a selected rest it starts input there, and on selected hits it changes them to that piece. Returns false
 * when the key is not a drum letter or no drum staff is being worked on, so the caller can treat it as an ordinary key.
 */
export function enterDrum(letter: string): boolean {
  const target = kitTarget();
  const key = keyForShortcut(letter);
  if (!target || key === undefined) return false;
  if (state.selection?.kind === "rest" && !state.input)
    state.input = { part: state.selection.part, staff: state.selection.staff, pos: state.selection.start, string: 1 };
  if (state.input) insertDrumAt(state.input.part, state.input.staff, state.input.pos, key);
  else if (state.selection?.kind === "notes") retargetDrums(() => key, `改成${drumNameOfKey(key) ?? "鼓"}`);
  else toast("先按 N 進入輸入模式並點一個小節，再按鼓件的字母");
  return true;
}

/** Change the selected drum hits to other keys (`next` gives the new key, or undefined to leave one). One undo step; a hit that would land on a piece already there is left. */
function retargetDrums(next: (key: number) => number | undefined, label: string) {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  const { clip } = partClip(sel.part);
  const moved = new Map<string, number>();
  let blocked = false;
  const hits = clip.midi.notes.value;
  for (const n of hits) {
    if (!sel.ids.includes(n.id)) continue;
    const key = next(n.pitch);
    if (key === undefined || key === n.pitch) continue;
    const here = hits
      .filter((o) => o.id !== n.id && Math.abs(o.start - n.start) < 1e-6)
      .map((o) => ({ id: o.id, pitch: moved.get(o.id) ?? o.pitch }));
    if (!planDrumEntry(here, key).add) blocked = true;
    else moved.set(n.id, key);
  }
  if (!moved.size) return toast(blocked ? "那個位置已經有這件鼓了" : "已經是最上面或最下面的鼓件");
  const starts = hits.filter((n) => moved.has(n.id)).map((n) => n.start);
  project.edit(
    label,
    () => {
      clip.midi.edit((draft) => {
        for (const n of draft) if (moved.has(n.id!)) n.pitch = moved.get(n.id!)!;
      });
      syncSound(sel.part);
    },
    { author: YOU },
  );
  afterHumanEdit(sel.part, starts);
  audition(sel.part, [...moved.values()]);
  scheduleRender();
}

/** The up and down arrows on a drum staff: move the selected hits to the next piece up or down the map, which runs up the staff. */
export function moveDrum(dir: 1 | -1) {
  retargetDrums((key) => neighbourKey(key, dir), dir > 0 ? "鼓件往上" : "鼓件往下");
}

/** Change the selected drum hits to the named piece (the piece menu). */
export function setDrumPiece(key: number) {
  retargetDrums(() => key, `改成${drumNameOfKey(key) ?? "鼓"}`);
}

/** Enter a piece from the piece menu: at the cursor in input mode, else on the selected hits. */
export function enterDrumPiece(key: number) {
  const target = kitTarget();
  if (!target) return toast("先選一個鼓組的音，或按 N 進入輸入模式並點鼓組的小節");
  if (state.selection?.kind === "rest" && !state.input)
    state.input = { part: state.selection.part, staff: state.selection.staff, pos: state.selection.start, string: 1 };
  if (state.input) insertDrumAt(state.input.part, state.input.staff, state.input.pos, key);
  else setDrumPiece(key);
}

export function insertAt(part: number, staff: number, pos: number, pitch: number | null, fret?: { string: number; fret: number }) {
  if (kitPart(part)) return pitch === null ? insertDrumAt(part, staff, pos, null) : insertDrumAt(part, staff, pos, pitch);
  const { p, clip } = partClip(part);
  const start = toBeats(pos);
  const end = map().totalBeats;
  const length = Math.min(noteLength(), end - start);
  if (length <= 0) return;
  project.edit(
    pitch == null
      ? "輸入休止符"
      : fret
        ? `輸入 ${fret.string} 弦 ${fret.fret} 格`
        : `輸入 ${pitchName(pitch + shiftOf(part), undefined, keyOf(part))}`,
    () => {
      editNotes(project, clip, scoreEnv(), (draft) => {
        clearSpan(draft, start, length, (n) => onStaff(p.instrument, staff, n.pitch));
        if (pitch != null) draft.push({ pitch, velocity: 0.78, start, duration: length });
      });
      if (pitch != null && fret) {
        const made = clip.midi.notes.value.find((n) => Math.abs(n.start - start) < 1e-9 && n.pitch === pitch);
        if (made) fretsCell.update((d) => void (d[made.id] = fret));
      }
      syncSound(part);
    },
    { author: YOU },
  );
  afterHumanEdit(part, [start]);
  if (pitch != null) {
    state.lastPitch.set(`${part}:${staff}`, pitch + shiftOf(part));
    const created = clip.midi.notes.value.find((n) => Math.abs(n.start - start) < 1e-9 && n.pitch === pitch);
    state.selection = created ? { kind: "notes", part, staff, ids: [created.id] } : null;
    syncMine(part, created ? [created.id] : []);
    audition(part, [pitch]);
  }
  if (state.input) state.input = { ...state.input, pos: Math.min(toTicks(end) - 1, pos + toTicks(length)) };
  if (state.tripletRun && (!state.input || state.input.pos >= state.tripletRun.end)) endTriplet();
  scheduleRender();
}

export function changePitch(delta: number | ((pitch: number) => number), spellAs?: Spelling | null, label = "改音高") {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  if (kitPart(sel.part)) return toast(NO_PITCH);
  const { clip } = partClip(sel.part);
  const changed: number[] = [];
  const starts: number[] = [];
  project.edit(
    label,
    () => {
      clip.midi.edit((draft) => {
        for (const n of draft) {
          if (!sel.ids.includes(n.id!)) continue;
          n.pitch = Math.max(21, Math.min(108, typeof delta === "number" ? n.pitch + delta : delta(n.pitch)));
          changed.push(n.pitch);
          starts.push(n.start);
        }
      });
      const tuning = INSTRUMENTS[parts()[sel.part].instrument].staves.find(isTab)?.tab;
      if (tuning)
        fretsCell.update((d) => {
          for (const id of sel.ids) {
            const f = d[id] ?? state.layout?.fingering.get(id);
            const note = clip.midi.notes.value.find((n) => n.id === id);
            if (!f || !note) continue;
            const fret = note.pitch - tuning[f.string - 1];
            if (fret >= 0 && fret <= 20) d[id] = { string: f.string, fret };
            else delete d[id];
          }
        });
      if (spellAs !== undefined)
        spellingCell.update((d) => {
          for (const id of sel.ids) {
            if (spellAs) d[id] = spellAs;
            else delete d[id];
          }
        });
      syncSound(sel.part);
    },
    { author: YOU },
  );
  afterHumanEdit(sel.part, starts);
  audition(sel.part, changed);
  scheduleRender();
}

export function changeDuration() {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  if (kitPart(sel.part)) return; // a drum hit has no length on the staff; the value is for the next one entered
  const { p, clip } = partClip(sel.part);
  const notes = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id!));
  if (!notes.length) return;
  const start = notes[0].start;
  const end = map().totalBeats;
  // A member of a triplet keeps its two-thirds scale: an eighth key on a triplet note gives an eighth triplet.
  const inTriplet = !!state.layout?.hits.some((h) => h.part === sel.part && h.tuplet && h.noteIds.some((id) => sel.ids.includes(id)));
  const length = Math.min(noteLength() * (inTriplet ? 2 / 3 : 1), end - start);
  project.edit(
    "改時值",
    () => {
      editNotes(project, clip, scoreEnv(), (draft) => {
        // clear what the longer note now covers, then set every selected note's length
        clearSpan(draft, start + 1e-6, length - 1e-6, (n) => !sel.ids.includes(n.id!) && onStaff(p.instrument, sel.staff, n.pitch));
        for (const n of draft) if (sel.ids.includes(n.id!)) n.duration = length;
      });
    },
    { author: YOU },
  );
  afterHumanEdit(sel.part, [start]);
  scheduleRender();
}

export function deleteSelected() {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  const { clip } = partClip(sel.part);
  const starts = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id!)).map((n) => n.start);
  project.edit(
    "刪除音符",
    () => {
      clip.midi.edit((draft) => draft.splice(0, draft.length, ...draft.filter((n) => !sel.ids.includes(n.id!))));
      syncSound(sel.part);
    },
    { author: YOU },
  );
  afterHumanEdit(sel.part, starts);
  state.selection = starts.length ? { kind: "rest", part: sel.part, staff: sel.staff, start: toTicks(starts[0]) } : null;
  syncMine(null, []);
  scheduleRender();
}

/**
 * Write the selected notes in voice 1 (stems up), voice 2 (stems down) or, with `null`, the voice the score picks by itself. One undo step by "you";
 * it is the same `setVoice` the `score.setVoice` operation runs for an agent.
 */
export function setVoiceOfSelection(voice: 1 | 2 | null) {
  if (state.selection?.kind !== "notes") return toast("先選一個音，再指定聲部");
  const sel = state.selection;
  if (kitPart(sel.part)) return toast("鼓組有自己的聲部：手在上、腳在下");
  const voices = Object.fromEntries(sel.ids.map((id) => [id, voice]));
  project.edit("聲部", () => setVoice(project, { voices }), { author: YOU });
  scheduleRender();
}

export function respell() {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  if (kitPart(sel.part)) return toast("鼓組沒有升降記號");
  const { clip } = partClip(sel.part);
  const shift = shiftOf(sel.part);
  const key = keyOf(sel.part);
  const notes = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id!));
  if (!notes.length) return;
  // Each note goes to the next name its pitch has (B, then C-flat, then back), counting up from the flats.
  const next = new Map<string, Spelling>();
  for (const n of notes) {
    const names = spellingsOf(n.pitch + shift);
    const now = spell(n.pitch + shift, spellingCell.value[n.id], key);
    const at = names.findIndex((s) => s.letter === now.letter && s.alter === now.alter);
    const to = names[(at + 1) % names.length];
    const choice = to && spellingOf(n.pitch + shift, to.letter, to.alter);
    if (names.length > 1 && choice) next.set(n.id, isBlackKey(n.pitch + shift) ? (to.alter > 0 ? "sharp" : "flat") : choice);
  }
  if (!next.size) return toast("這個音沒有別的寫法");
  project.edit(
    "換寫法",
    () =>
      spellingCell.update((d) => {
        for (const [id, choice] of next) d[id] = choice;
      }),
    { author: YOU },
  );
  scheduleRender();
}

export function setAccidental(alter: -1 | 0 | 1) {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  if (kitPart(sel.part)) return toast("鼓組沒有升降記號");
  const { clip } = partClip(sel.part);
  const spelling = spellingCell.value;
  const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
  const shift = shiftOf(sel.part);
  changePitch(
    (pitch) => {
      const s = spell(
        pitch + shift,
        spelling[clip.midi.notes.value.find((n) => n.pitch === pitch && sel.ids.includes(n.id!))?.id ?? ""],
        keyOf(sel.part),
      );
      return (s.octave + 1) * 12 + LETTER_PC[s.letter] + alter - shift;
    },
    alter > 0 ? "sharp" : alter < 0 ? "flat" : null,
    alter > 0 ? "加升記號" : alter < 0 ? "加降記號" : "還原記號",
  );
}

export function enterLetter(letter: string) {
  if (state.selection?.kind === "rest" && !state.input)
    state.input = { part: state.selection.part, staff: state.selection.staff, pos: state.selection.start, string: 1 };
  if (state.input) {
    const p = parts()[state.input.part];
    const ref = state.lastPitch.get(`${state.input.part}:${state.input.staff}`) ?? staffMiddle(p.instrument, state.input.staff);
    insertAt(state.input.part, state.input.staff, state.input.pos, pitchForLetter(letter, ref) - shiftOf(state.input.part));
    return;
  }
  if (state.selection?.kind === "notes") {
    const shift = shiftOf(state.selection.part);
    changePitch((pitch) => pitchForLetter(letter, pitch + shift) - shift, null, `改成 ${letter.toUpperCase()}`);
  }
}

// Fret numbers typed on a tab staff: a second digit within 0.7 s makes a two-digit fret on the same note.

export function enterFret(digit: number) {
  if (!state.input) return;
  const tuning = tabOf(state.input.part, state.input.staff);
  if (!tuning) return;
  const now = performance.now();
  let fret = digit;
  let pos = state.input.pos;
  if (
    state.lastFret &&
    now - state.lastFret.at < 700 &&
    state.lastFret.part === state.input.part &&
    state.lastFret.digit > 0 &&
    state.lastFret.digit * 10 + digit <= 24
  ) {
    fret = state.lastFret.digit * 10 + digit;
    pos = state.lastFret.pos;
    state.lastFret = null;
    // The first digit was already entered as its own note; take it back so the two digits are one step.
    project.undo({ author: YOU });
  } else state.lastFret = { at: now, digit, part: state.input.part, pos };
  state.input = { ...state.input, pos };
  insertAt(state.input.part, state.input.staff, pos, tuning[state.input.string - 1] + fret, { string: state.input.string, fret });
}

/** Move the selected guitar notes to the next string up or down, keeping their pitch. */
export function moveString(dir: 1 | -1) {
  if (state.selection?.kind !== "notes") return;
  const sel = state.selection;
  const tuning = INSTRUMENTS[parts()[sel.part].instrument].staves.find(isTab)?.tab;
  if (!tuning) return toast("只有吉他和貝斯有弦可以換");
  const { clip } = partClip(sel.part);
  const next: Record<string, { string: number; fret: number }> = {};
  for (const id of sel.ids) {
    const f = fretsCell.value[id] ?? state.layout?.fingering.get(id);
    const note = clip.midi.notes.value.find((n) => n.id === id);
    if (!f || !note) continue;
    const string = f.string + dir;
    const fret = string >= 1 && string <= tuning.length ? note.pitch - tuning[string - 1] : -1;
    if (fret < 0 || fret > 20) return toast("那條弦彈不到這個音");
    next[id] = { string, fret };
  }
  project.edit("換弦", () => fretsCell.update((d) => Object.assign(d, next)), { author: YOU });
  scheduleRender();
}
