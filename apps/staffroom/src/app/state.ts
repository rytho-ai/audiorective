/**
 * The UI's shared mutable state (selection, input cursor, palette value, mode, layout, transport and dialog flags) in one object.
 *
 * Reads: only the types of the score, the Workspace and the agent.
 */

import type { AgentMode } from "../agent";
import type { AgentBridgeStatus } from "../agent-bridge/bridge";
import { ActivityLog, type AgentSource } from "../external-agent";
import type { PlaybackMirror } from "../binding";
import type { Metronome } from "../metronome";
import type { Layout } from "../render";
import type { KeyAndMeterProposal } from "../score/analysis";
import { TICKS_PER_BEAT } from "../score/meter";
import { DURATIONS } from "../score/notation";
import { Workspace } from "@audiorective/daw/runtime";

/** `anchor` is the note a Shift+click range grows from; `ids` then holds every note between the anchor and the clicked note. */
type NoteSel = { kind: "notes"; part: number; staff: number; ids: string[]; anchor?: string };
export type RestSel = { kind: "rest"; part: number; staff: number; start: number };
type InputCursor = { part: number; staff: number; pos: number; string: number };
/**
 * A triplet being entered: the cursor fills `unit` ticks at a time until `end`, then the value the person had comes back
 * (Ctrl+3 as in MuseScore, or Alt+3). While it runs, `duration` shows the unit's note (an eighth for an eighth triplet).
 */
type TripletRun = { end: number; unit: number; restore: { duration: string; dotted: boolean } };
type Message = { who: "you" | "agent"; text: string; actions?: boolean };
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
  mode: null as AgentMode | null,
  showOriginal: false,
  /** Which agent the panel talks to: the scripted demo, or an external one over MCP (see app/external-session.ts). */
  agentSource: "scripted" as AgentSource,
  /** The external agent: whether the page serves its tools, the relay port, the connection, and what its calls did. */
  external: { on: false, port: 7777, status: { state: "off", reason: null } as AgentBridgeStatus, log: new ActivityLog(), showHow: false },
  /** The last layout drawn: where every staff, note and rest is on the page. */
  layout: undefined as Layout | undefined,
  concert: false,
  lyricEntry: null as LyricEntry | null,
  chordEditor: null as HTMLElement | null,
  /** The mixer's open instrument menu (a part index as text). */
  openMenu: null as string | null,
  /** Whether the meter menu changes the whole piece or only from the selected measure on. */
  meterScope: "all" as "all" | "from",
  loopOn: true,
  /** Fret numbers typed on a tab staff: a second digit within 0.7 s makes a two-digit fret on the same note. */
  lastFret: null as { at: number; digit: number; part: number; pos: number } | null,
  workspace: undefined as Workspace | undefined,
  /** What plays is a second Project: the written one with its repeats and jumps unrolled (see binding/playback.ts). */
  playback: undefined as PlaybackMirror | undefined,
  /** The metronome on the playback transport (made on first use, see ui/transport.ts), and whether the 節拍器 and 預備拍 switches are on. */
  metronome: undefined as Metronome | undefined,
  metronomeOn: false,
  countInOn: false,
  analysisProposal: null as KeyAndMeterProposal | null,
  importing: false,
  recentAgent: new Map<string, number>(),
  lastPitch: new Map<string, number>(),
  messages: [{ who: "agent", text: "我在這。先在上面選我要「直接寫入」還是「先提議」，再告訴我要做什麼，或點下面的建議。" }] as Message[],
};

/** Length in beats of the next entry: the triplet's unit while one is being entered, otherwise the palette value. */
export const noteLength = () => (state.tripletRun ? state.tripletRun.unit / TICKS_PER_BEAT : DURATIONS[state.duration] * (state.dotted ? 1.5 : 1));
/** Stop entering a triplet and bring the palette value back. */
export function endTriplet() {
  if (!state.tripletRun) return;
  ({ duration: state.duration, dotted: state.dotted } = state.tripletRun.restore);
  state.tripletRun = null;
}
