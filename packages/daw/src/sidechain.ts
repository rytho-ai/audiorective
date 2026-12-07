/** Sidechains between tracks, as data: where an insert's extra input is fed from, the loop check over buses, sends and sidechains, and the list of sources an input can take. Pure: loads in Node without Web Audio. */
import type { ProjectTrack } from "./model";

/** The points of a track a sidechain can listen at. */
export const SIDECHAIN_TAPS = ["pre-fader", "post-fader"] as const;

/**
 * Where on the source track the key is taken: `"pre-fader"` is the track's signal after its devices and inserts and before its volume (and its volume automation), pan, mute and solo, so a muted
 * or pulled-down kick still keys the duck; `"post-fader"` is after them (the signal the track's meter shows), so it follows the fader and mute.
 */
export type SidechainTap = (typeof SIDECHAIN_TAPS)[number];

/** Where an insert's extra input is fed from: a track by its ID (a rename changes nothing) and the point of that track. */
export type SidechainSource = Readonly<{
  /** Opaque ID of the track whose signal keys the input. It may name a track that is gone: the input is then silent and the Workspace reports it. */
  trackId: string;
  /** Where on that track the key is taken. */
  tap: SidechainTap;
  /**
   * The source track's name when the entry was set, kept in step by `setTrackName` (the same edit), so a view can say which track a deleted source was. Informational: the ID is the link. Omitted for an entry
   * written without one.
   */
  label?: string;
}>;

/** The sidechains of one insert, by the name of the extra input they feed (`"sidechain"` on a `Ducker`, a `Compressor` and a rack insert with a Sidechain In module). Frozen. */
export type SidechainInputs = Readonly<Record<string, SidechainSource>>;

const isTap = (value: unknown): value is SidechainTap => (SIDECHAIN_TAPS as readonly unknown[]).includes(value);

/** A frozen copy of `value`, or `undefined` for none (absent, or an empty table). Throws a RangeError naming `what` for a malformed table, input name, track ID or tap. */
export function normalizeSidechain(value: unknown, what: string): SidechainInputs | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new RangeError(`${what} needs sidechain as { "<input name>": { trackId, tap } }; got ${JSON.stringify(value)}.`);
  const out: Record<string, SidechainSource> = {};
  for (const [jack, source] of Object.entries(value)) {
    const row = source as Partial<SidechainSource> | null;
    if (!jack || jack.includes("\u0000")) throw new RangeError(`${what} has a sidechain input with an empty or invalid name.`);
    if (!row || typeof row !== "object" || typeof row.trackId !== "string" || !row.trackId || !isTap(row.tap))
      throw new RangeError(
        `${what} sidechain "${jack}" needs { trackId, tap } with a track ID and a tap of ${SIDECHAIN_TAPS.join(" or ")}; got ${JSON.stringify(source)}.`,
      );
    if (row.label !== undefined && typeof row.label !== "string") throw new RangeError(`${what} sidechain "${jack}" has a label that is not text.`);
    out[jack] = Object.freeze({ trackId: row.trackId, tap: row.tap, ...(row.label === undefined ? {} : { label: row.label }) });
  }
  return Object.keys(out).length ? Object.freeze(out) : undefined;
}

/** One sidechain of a track: the insert and its input, and where it is fed from. */
export type TrackSidechain = Readonly<{
  /** The insert's ID. */
  slotId: string;
  /** The insert's input name. */
  jack: string;
  /** Where it is fed from. */
  source: SidechainSource;
}>;

/** Every sidechain on a track's inserts, in insert order. */
export function trackSidechains(track: Pick<ProjectTrack, "effects">): readonly TrackSidechain[] {
  const out: TrackSidechain[] = [];
  for (const slot of track.effects)
    if (slot.sidechain) for (const [jack, source] of Object.entries(slot.sidechain)) out.push({ slotId: slot.id, jack, source });
  return out;
}

/** The verdict of the loop check, in the style of `graph.check`: allowed, or refused with the tracks on the loop in order (by ID) and a sentence naming them. */
export type RoutingVerdict =
  | Readonly<{
      /** The routing has no loop. */
      ok: true;
    }>
  | Readonly<{
      /** The routing closes a loop. */
      ok: false;
      /** Always `"delay-free-loop"`. */
      reason: "delay-free-loop";
      /** A sentence naming the tracks on the loop in signal order. */
      message: string;
      /** The IDs of the tracks on the loop in signal order: each feeds the next, the last feeds the first. */
      loop: readonly string[];
    }>;

type Edge = Readonly<{ from: string; to: string; kind: "output" | "send" | "sidechain" }>;

/**
 * Whether the outputs, sends and sidechains of `tracks` form a delay-free loop: a track whose signal comes back to itself through buses, sends or the keys of other tracks. Such a loop has no first sample to start
 * from, so it is refused wherever it would be written (`setTrackRouting`, `setTrackEffects`, `setEffectSidechain`). A sidechain from a track that is not in `tracks` is not an edge. On a loop the verdict names
 * the tracks in signal order: the first track feeds the second and the last feeds the first. `from` is the track whose new route is being checked: the loop is searched from it, so the sentence starts with it.
 */
export function checkTrackLoops(tracks: readonly Pick<ProjectTrack, "id" | "name" | "routing" | "effects">[], from?: string): RoutingVerdict {
  const names = new Map(tracks.map((track) => [track.id, track.name]));
  const edges = new Map<string, Edge[]>(tracks.map((track) => [track.id, []]));
  const add = (edge: Edge) => {
    if (names.has(edge.from) && names.has(edge.to)) edges.get(edge.from)!.push(edge);
  };
  for (const track of tracks) {
    if (track.routing.outputBusId !== null) add({ from: track.id, to: track.routing.outputBusId, kind: "output" });
    for (const { busId } of track.routing.sends) add({ from: track.id, to: busId, kind: "send" });
    for (const { source } of trackSidechains(track)) add({ from: source.trackId, to: track.id, kind: "sidechain" });
  }
  const state = new Map<string, "open" | "done">();
  const trail: Edge[] = [];
  const walk = (id: string): readonly Edge[] | undefined => {
    state.set(id, "open");
    for (const edge of edges.get(id) ?? []) {
      const seen = state.get(edge.to);
      if (seen === "open") {
        const start = trail.findIndex((step) => step.from === edge.to);
        return [...(start < 0 ? [] : trail.slice(start)), edge];
      }
      if (seen === "done") continue;
      trail.push(edge);
      const found = walk(edge.to);
      if (found) return found;
      trail.pop();
    }
    state.set(id, "done");
    return undefined;
  };
  const order = from === undefined ? tracks : [...tracks.filter((track) => track.id === from), ...tracks.filter((track) => track.id !== from)];
  for (const track of order) {
    if (state.has(track.id)) continue;
    const loop = walk(track.id);
    if (loop) {
      const label = (id: string) => `"${names.get(id)}"`;
      const how = { output: "outputs to", send: "sends to", sidechain: "keys" } as const;
      const steps = loop.map((edge) => `${label(edge.from)} ${how[edge.kind]} ${label(edge.to)}`);
      return {
        ok: false,
        reason: "delay-free-loop",
        message: `it would close a delay-free loop: ${steps.join(", ")}.`,
        loop: loop.map((edge) => edge.from),
      };
    }
  }
  return { ok: true };
}

/** One track a sidechain input can be fed from. */
export type SidechainChoice = Readonly<{
  /** The track's ID. */
  trackId: string;
  /** The track's name. */
  name: string;
  /** The track's role. */
  kind: ProjectTrack["kind"];
}>;

/** One track a sidechain input cannot be fed from, and why. */
export type SidechainRefusal = SidechainChoice &
  Readonly<{
    /** The sentence the loop check gave, naming the tracks. */
    reason: string;
    /** The IDs of the tracks on the loop in signal order (see `RoutingVerdict`), for a view that writes its own sentence. */
    loop: readonly string[];
  }>;

/** The tracks an input can take as its source, and the ones it cannot (they would close a delay-free loop), each with the reason. */
export type SidechainSources = Readonly<{
  /** Tracks that can feed the input, in track order; each can be tapped at any of `SIDECHAIN_TAPS`. */
  available: readonly SidechainChoice[];
  /** Tracks that cannot, each with the sentence the check gave. */
  refused: readonly SidechainRefusal[];
}>;

/** `tracks` with the sidechain of insert `slotId`, input `jack`, set to `source` (`null` clears it). */
export function withSidechain<T extends Pick<ProjectTrack, "id" | "effects">>(
  tracks: readonly T[],
  trackId: string,
  slotId: string,
  jack: string,
  source: SidechainSource | null,
): T[] {
  return tracks.map((track) => {
    if (track.id !== trackId) return track;
    const effects = track.effects.map((slot) => {
      if (slot.id !== slotId) return slot;
      const { [jack]: _removed, ...rest } = slot.sidechain ?? {};
      const next = source ? { ...rest, [jack]: source } : rest;
      const { sidechain: _old, ...bare } = slot;
      return (Object.keys(next).length ? { ...bare, sidechain: next } : bare) as typeof slot;
    });
    return { ...track, effects };
  });
}

/** Which tracks can feed input `jack` of insert `slotId` on track `trackId`: every other track whose signal would not come back to this track's insert, and the reason for each that would. */
export function sidechainSources(
  tracks: readonly Pick<ProjectTrack, "id" | "name" | "kind" | "routing" | "effects">[],
  trackId: string,
  slotId: string,
  jack: string,
): SidechainSources {
  const available: SidechainChoice[] = [];
  const refused: SidechainRefusal[] = [];
  for (const candidate of tracks) {
    const choice = { trackId: candidate.id, name: candidate.name, kind: candidate.kind };
    const verdict = checkTrackLoops(withSidechain(tracks, trackId, slotId, jack, { trackId: candidate.id, tap: "pre-fader" }), candidate.id);
    if (verdict.ok) available.push(choice);
    else refused.push({ ...choice, reason: verdict.message, loop: verdict.loop });
  }
  return { available, refused };
}
