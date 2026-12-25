/**
 * The UI's shared mutable state (selection, input cursor, palette value, mode, layout, transport and dialog flags) in one object.
 *
 * Reads: only the types of the score, the Workspace and the agent.
 */

import type { AgentBridgeStatus } from "../agent-bridge/bridge";
import type { AgentMode } from "../agent-bridge";
import type { LocalAccess } from "../../../agent-connect";
import { ActivityLog } from "../external-agent";
import type { Fret, SourceNote } from "@audiorective/score";
import type { ScoreSnapshot } from "../ui/agent-reveal";
import type { PlaybackMirror } from "@audiorective/daw/score";
import type { Metronome } from "../metronome";
import type { Layout } from "../render";
import { DURATIONS, type KeyAndMeterProposal, TICKS_PER_BEAT } from "@audiorective/score";
import type { Workspace } from "@audiorective/daw/runtime";

/**
 * `anchor` is the note a Shift+click range grows from; `ids` then holds every note between the anchor and the clicked note.
 * `measures` (first and last, from 0) is set when whole measures were selected: `ids` holds the notes that start in them.
 */
type NoteSel = { kind: "notes"; part: number; staff: number; ids: string[]; anchor?: string; measures?: readonly [number, number] };
/**
 * An agent's edit being shown along a part: the notes as they were, the beats that changed, and how far the showing has come. `places` is where
 * the old and the new notes are played on a tab staff, so that the mix shown on the way is not fingered as if it were a line of its own.
 */
type Reveal = {
  before: readonly SourceNote[];
  look: ScoreSnapshot;
  places?: { before: ReadonlyMap<string, Fret>; after: ReadonlyMap<string, Fret> };
  beats: readonly number[];
  step: number;
  startedAt: number;
};
/** `voice` is the voice of the rest on a staff written in two voices: typing over it writes into that voice. */
export type RestSel = { kind: "rest"; part: number; staff: number; start: number; voice?: 1 | 2 };
/** `voice` is the voice the cursor writes in (see `entryVoice`); without it the cursor writes in voice 1 and leaves a second voice alone. */
type InputCursor = { part: number; staff: number; pos: number; string: number; voice?: 1 | 2 };
/**
 * A triplet being entered: the cursor fills `unit` ticks at a time until `end`, then the value the person had comes back
 * (Ctrl+3 as in MuseScore, or Alt+3). While it runs, `duration` shows the unit's note (an eighth for an eighth triplet).
 */
type TripletRun = { end: number; unit: number; restore: { duration: string; dotted: boolean } };
/** The syllable being typed: which note and verse, and how many verse rows the part keeps free while it is typed. */
type LyricEntry = { part: number; staff: number; noteId: string; verse: number; verses: number; field: HTMLInputElement | null; shown: string };

/**
 * The one object that holds what the UI changes as the person works. Modules read and write its fields directly
 * (`state.selection = ...`); anything that must redraw after a change calls `scheduleRender()`.
 */
export const state = {
  selection: null as NoteSel | RestSel | null,
  input: null as InputCursor | null,
  duration: "q",
  dotted: false,
  tripletRun: null as TripletRun | null,
  /** How an agent works: propose first (the safe default) or write live. */
  mode: "propose" as AgentMode,
  showOriginal: false,
  /** The agent: whether the page serves its tools, the relay port, the connection, and what its calls did. */
  external: {
    on: false,
    port: 7777,
    status: { state: "off", reason: null } as AgentBridgeStatus,
    /** Whether the browser holds the connection back. */
    access: null as LocalAccess,
    log: new ActivityLog(),
    showHow: false,
    /** Which agent the command to copy is for. */
    agent: "claude" as "claude" | "codex",
  },
  /** The last layout drawn: where every staff, note and rest is on the page. */
  layout: undefined as Layout | undefined,
  concert: false,
  lyricEntry: null as LyricEntry | null,
  chordEditor: null as HTMLElement | null,
  /** The mixer's open instrument menu (a part index as text). */
  openMenu: null as string | null,
  /** The part whose volume popover is open (a part index), if any. */
  openVolume: null as number | null,
  /** Whether the meter menu changes the whole piece or only from the selected measure on. */
  meterScope: "all" as "all" | "from",
  loopOn: true,
  /** Fret numbers typed on a tab staff: a second digit within 0.7 s makes a two-digit fret on the same note. */
  lastFret: null as { at: number; digit: number; part: number; pos: number } | null,
  workspace: undefined as Workspace | undefined,
  /** What plays is a second Project: the written one with its repeats and jumps unrolled (see binding/playback.ts). */
  playback: undefined as PlaybackMirror | undefined,
  /** The metronome on the playback transport (made on first use, see ui/transport.ts), and whether the metronome and count-in switches are on. */
  metronome: undefined as Metronome | undefined,
  metronomeOn: false,
  countInOn: false,
  analysisProposal: null as KeyAndMeterProposal | null,
  importing: false,
  /** How many files the Download menu has made so far (the guide's last cue waits for the next one). */
  downloads: 0,
  recentAgent: new Map<string, number>(),
  /** The agent edits being shown now, by clip ID (see ui/agent-reveal.ts). */
  reveals: new Map<string, Reveal>(),
  lastPitch: new Map<string, number>(),
};

/** Length in beats of the next entry: the triplet's unit while one is being entered, otherwise the palette value. */
export const noteLength = () => (state.tripletRun ? state.tripletRun.unit / TICKS_PER_BEAT : DURATIONS[state.duration] * (state.dotted ? 1.5 : 1));
/** Stop entering a triplet and bring the palette value back. */
export function endTriplet() {
  if (!state.tripletRun) return;
  ({ duration: state.duration, dotted: state.dotted } = state.tripletRun.restore);
  state.tripletRun = null;
}
