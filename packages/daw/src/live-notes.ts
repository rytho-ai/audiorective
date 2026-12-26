/** Notes an app plays into a MIDI track by hand (keyboard, Web MIDI, pad hits): they go to the track's own instrument, so they pass the track's channel strip like its clips do.
 * Reads: midi `MidiSink` and the MPE channel pool; the Workspace chooses the track and its tuning and owns the strip.
 */
import { midiVelocityByte, type MidiSink } from "./midi-sink";
import { mpeEvents, type HitExpression, type MpeEvent } from "@audiorective/midi";

/** One live note: the key, its cents and curves, as `workspace.playNote` takes them. */
export type LiveNoteInput = Readonly<{
  /** MIDI key, an integer 0 to 127; the track's tuning table, if any, is applied to it. */
  pitch: number;
  /** 0 to 1; default 0.8. Played at the level its MIDI byte gives, as a clip's note is. */
  velocity?: number;
  /** Cents added for the whole note, on top of the tuning table's. */
  detune?: number;
  /** Curves in seconds from the note's start (pitch, gain and timbre), as a clip note's. */
  expression?: HitExpression;
  /** Zero-based MIDI channel 0 to 15 for a note without detune or expression; default 0. */
  channel?: number;
}>;

/** A note started by `workspace.playNote`. */
export type LiveNote = Readonly<{
  /** The key as played, before the tuning table. */
  pitch: number;
  /** Release the note at audio-context time `when` (default: now, or its start if that is later). Releasing twice, or after the transport stopped or the track's instrument changed, does nothing. */
  noteOff(when?: number): void;
}>;

type Bent = { id: string; pitch: number; velocity: number; start: number; detune: number; expression?: HitExpression };
/** Far enough ahead to stand for "not released yet" on the beat axis `mpeEvents` allocates channels on (here seconds). */
const HOLD = 1e9;
type Held = { sink: MidiSink; release: (when: number) => void; start: number; done: boolean };

/** The live notes still held, by track: what `releaseNotes` and a stop let go. */
export class LiveNotes {
  private readonly held = new Map<string, Set<Held>>();
  /** Per sink, the bent notes still held: they keep their MPE channels while a new bent note is placed. */
  private bent = new WeakMap<MidiSink, Set<Bent>>();
  /** The devices a live note has sent a timbre to: a channel keeps the value, so from then on every note there sends its own. */
  private readonly timbred = new WeakSet<MidiSink>();
  private next = 0;

  constructor(
    private readonly context: BaseAudioContext,
    /** The sink a track plays into now; a note held on another one has already been silenced with it. */
    private readonly sinkOf: (trackId: string) => MidiSink | undefined,
  ) {}

  /** Starts `note` (already tuned) on `sink` at `when`. */
  start(trackId: string, sink: MidiSink, note: LiveNoteInput, when: number, played: number): LiveNote {
    const velocity = midiVelocityByte(note.velocity ?? 0.8);
    const detune = note.detune ?? 0;
    const expressive = detune !== 0 || !!note.expression;
    let release: (when: number) => void;
    if (!expressive || sink.appliesExpression) {
      const channel = note.channel ?? 0;
      sink.scheduleMidi(
        [0x90 | channel, note.pitch, velocity],
        when,
        expressive ? { detune, ...(note.expression ? { expression: note.expression } : {}) } : undefined,
      );
      release = (at) => void sink.scheduleMidi([0x80 | channel, note.pitch, 0], at);
    } else {
      // A device hears detune and curves as MPE: the note takes a channel of the pool and bends on it. `mpeEvents` allocates channels within one call, so the notes
      // of this sink that are still bent and held go in with the new one (they start earlier, so keep their channels) and only the new note's channel is sent.
      const id = `live-${this.next++}`;
      const others = this.bent.get(sink) ?? new Set<Bent>();
      this.bent.set(sink, others);
      const mine: Bent = { id, pitch: note.pitch, velocity, start: when, detune, expression: note.expression };
      const events: MpeEvent[] = [];
      for (const bent of [...others, mine]) {
        events.push(
          {
            beat: bent.start,
            data: Uint8Array.of(0x90, bent.pitch, bent.velocity),
            noteId: bent.id,
            expressive: { detune: bent.detune, ...(bent.expression ? { expression: bent.expression } : {}) },
          },
          { beat: HOLD + (bent === mine ? 1 : 0), data: Uint8Array.of(0x80, bent.pitch, 0), noteId: bent.id },
        );
      }
      const made = mpeEvents(events, { beatToSeconds: (beat) => beat, secondsToBeat: (seconds) => seconds });
      // The note-on loses its `noteId` in the conversion; the note-off keeps it and names the channel.
      const off = made.find((event) => event.noteId === id)!.data;
      const channel = off[0]! & 0x0f;
      const messages = made.filter((event) => event.noteId !== id && (event.data[0]! & 0x0f) === channel);
      // `mpeEvents` knows only the notes still held: after a released note with a timbre curve, a note without one is put at 0 here.
      if (note.expression?.timbre?.length) this.timbred.add(sink);
      else if (this.timbred.has(sink) && !messages.some(({ data }) => data[0]! >> 4 === 0xb && data[1] === 74))
        sink.scheduleMidi([0xb0 | channel, 74, 0], when);
      for (const event of messages) sink.scheduleMidi(event.data, event.beat);
      others.add(mine);
      release = (at) => {
        others.delete(mine);
        sink.scheduleMidi(off, at);
      };
    }
    const entry: Held = { sink, release, start: when, done: false };
    let set = this.held.get(trackId);
    if (!set) this.held.set(trackId, (set = new Set()));
    set.add(entry);
    return { pitch: played, noteOff: (at) => this.end(trackId, entry, at) };
  }

  /** Releases every live note held on `trackId` now. */
  release(trackId: string): void {
    for (const entry of [...(this.held.get(trackId) ?? [])]) this.end(trackId, entry);
  }

  /** Drops what is held without sending anything: the instruments were silenced already (a stop, a pause, a dispose). */
  forget(): void {
    for (const set of this.held.values()) for (const entry of set) entry.done = true;
    this.held.clear();
    this.bent = new WeakMap();
  }

  private end(trackId: string, entry: Held, at?: number): void {
    if (entry.done) return;
    entry.done = true;
    this.held.get(trackId)?.delete(entry);
    if (this.sinkOf(trackId) === entry.sink) entry.release(Math.max(entry.start, at ?? this.context.currentTime));
  }
}
