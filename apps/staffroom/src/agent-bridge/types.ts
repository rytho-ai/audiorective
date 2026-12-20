import type { Project } from "@audiorective/daw/project";

/** `live`: an agent's edits land in the score. `propose`: nothing an agent calls changes the score; it sends measures for the person to accept. */
export type AgentMode = "live" | "propose";

/** One note of a proposal. `start` counts beats from the start of the piece (the same beats `score.writeRange` takes), not from the measure. */
export type ProposedNote = Readonly<{
  pitch: number;
  start: number;
  duration: number;
  velocity: number;
  /** How the note is written, such as `"Cb5"`, when the agent named it. */ name?: string;
  /** The voice of its staff the note is written in, 1 (stems up) or 2 (stems down), when the agent chose; absent: automatic. */
  voice?: 1 | 2;
}>;

/** Which voice of which staff a proposed measure replaces; absent: every voice (what `score.writeRange` does without `voice`). */
export type ProposalScope = Readonly<{
  /** Replace only the notes of this voice, leave the other alone. */
  voice?: 1 | 2;
  /** The staff of a two-staff part (0 upper, 1 lower); needed with `voice` on a piano. */
  staff?: 0 | 1;
}>;

/** Where `propose_measures` hands its notes. The host shows them in the score and lets the person accept or reject. */
export interface ProposalSink {
  /**
   * Offer `notes` as the new content of one measure of one part. `measureIndex` counts from 0. The measure is already checked: every
   * note starts and ends inside it. Throw (or reject) with a sentence the agent can act on to refuse, for example when another proposal is still open.
   */
  propose(clipId: string, measureIndex: number, notes: readonly ProposedNote[], reason: string, scope?: ProposalScope): void | Promise<void>;
  /**
   * What `score_status` reports about this agent's proposals: the ones still waiting for the person (measures from 0), and what became of the ones
   * answered since the last call (each reported once). Without it the status says nothing is pending and nothing was answered.
   */
  status?(): {
    pending: readonly { clipId: string; measures: readonly number[] }[];
    answered: readonly { clipId: string; measure: number; result: ProposalResult }[];
  };
}

/** How the person answered one proposed measure: accepted it, rejected it, or edited it (the edit drops the proposal). */
export type ProposalResult = "accepted" | "rejected" | "dropped";

/** What the page supplies to serve its score to an agent. */
export interface AgentBridgeHost {
  /** The WRITTEN Project (not the unrolled playback copy). Register the app's `score.*` operations on it before the first call. */
  project: Project;
  /** Read on every call, so a toggle in the UI takes effect without reconnecting. */
  mode(): AgentMode;
  proposals: ProposalSink;
  /** Where `export_midi` puts its file. Without it that tool answers that no save handler exists. */
  save?: (bytes: Uint8Array<ArrayBuffer>, name: string) => void | Promise<void>;
}

/** What `onCall` reports for one tool call. */
export type AgentCall = Readonly<{
  /** `Date.now()` when the call finished. */
  at: number;
  tool: string;
  /** One line: the arguments, shortened; for `run_operation` the operation's name first. */
  summary: string;
  ok: boolean;
  /** Why it failed, when `ok` is false (the start of the tool's answer). */
  error?: string;
  /** True when propose mode refused the call (`ok` is false too). */
  refused?: boolean;
  /** What the call changed in the written score; absent when the host gave no `project` to the observer or nothing changed. */
  changed?: Readonly<{
    clipIds: string[];
    addedNoteIds: string[];
    changedNoteIds: string[];
    removedNoteIds: string[];
    /** Measures (from 1) that hold a note that was added, changed or removed. */
    measures: number[];
  }>;
}>;
