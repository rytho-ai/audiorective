/** Plays a track's saved sampler (`ProjectTrack.sampler`): one core `Sampler` per zone, all into one output, driven as a single MIDI sink.
 * Reads: core `Sampler`, `midi-sink`'s `SamplerSink`, the model's `TrackSampler`. Owns no routing: the Workspace connects `output`.
 */
import { Sampler, type CancellableEvent } from "@audiorective/core";
import type { HitExpression } from "@audiorective/midi";
import { SamplerSink, midiVelocityByte, type MidiSink } from "./midi-sink";
import type { SamplerZone, TrackSampler } from "./track-sampler";

/** The decoded buffer of a zone's audio, made once per context: a rebuilt sampler reuses the buffers of the zones it keeps. */
const buffers = new WeakMap<BaseAudioContext, WeakMap<object, AudioBuffer>>();

function bufferOf(context: BaseAudioContext, zone: SamplerZone): AudioBuffer {
  let known = buffers.get(context);
  if (!known) buffers.set(context, (known = new WeakMap()));
  let buffer = known.get(zone.audio);
  if (!buffer) {
    const { sampleRate, channels } = zone.audio;
    buffer = context.createBuffer(channels.length, channels[0].length, sampleRate);
    channels.forEach((samples, channel) => buffer!.copyToChannel(samples as Float32Array<ArrayBuffer>, channel));
    known.set(zone.audio, buffer);
  }
  return buffer;
}

/** One event standing for several: withdrawing it withdraws each; it has ended when every one has. */
function together(events: readonly CancellableEvent[]): CancellableEvent {
  return {
    cancel: (time) => {
      for (const event of events) event.cancel(time);
    },
    onEnded: (listener) => {
      let left = events.length;
      if (!left) return listener();
      for (const event of events)
        event.onEnded(() => {
          if (--left === 0) listener();
        });
    },
  };
}

/** Whether `zone` sounds a note: its key is in the key range and its velocity (the byte the note sounds at, over 127) is in the velocity range, both ends included. */
const answers = (zone: SamplerZone, note: number, velocity: number): boolean =>
  note >= zone.lowNote && note <= zone.highNote && velocity >= (zone.lowVelocity ?? 0) && velocity <= (zone.highVelocity ?? 1);

type Entry = { zone: SamplerZone; sampler: Sampler; sink: SamplerSink };
const ALL_NOTES_OFF = [0xb0, 123, 0] as const;

/**
 * The sound of a track's `sampler`: a note sounds every zone whose `lowNote`..`highNote` holds its key and whose `lowVelocity`..`highVelocity` holds its velocity (the zones layer;
 * none matching is silence), each as a core `Sampler` with the zone's `rootNote`, `release`, `volume` and `tune` (cents added to the note's pitch), and a zone with `loopStart`/`loopEnd` repeats that region while the note is held. A note on a zone with a `chokeGroup` releases the sounding voices of the other zones of that group. Messages go to every zone's sink, so releases, the sustain pedal and all-notes-off reach the voices wherever they started.
 */
export class StoredSampler implements MidiSink {
  readonly appliesExpression = true;
  /** Where the zones sound; the Workspace connects it into the track. */
  readonly output: GainNode;
  /** The sampler this was built from: the Workspace compares it with the track's to know when to rebuild. */
  readonly source: TrackSampler;
  private readonly zones: readonly Entry[];

  constructor(
    private readonly context: BaseAudioContext,
    source: TrackSampler,
  ) {
    this.source = source;
    this.output = new GainNode(context);
    this.zones = source.zones.map((zone) => {
      const sampler = new Sampler(context, {
        sound: bufferOf(context, zone),
        rootNote: zone.rootNote,
        lowNote: zone.lowNote,
        highNote: zone.highNote,
        release: zone.release,
        volume: zone.volume,
      });
      sampler.connect(this.output);
      const loop =
        zone.loopStart !== undefined && zone.loopEnd !== undefined
          ? ({ loop: true, loopStart: zone.loopStart, loopEnd: zone.loopEnd } as const)
          : undefined;
      return { zone, sampler, sink: new SamplerSink(sampler, context, loop) };
    });
  }

  noteOn(
    note: number,
    options: Readonly<{ velocity?: number; when?: number; channel?: number; detune?: number; expression?: HitExpression }> = {},
  ): CancellableEvent {
    const level = options.velocity === undefined ? 1 : options.velocity > 0 ? midiVelocityByte(options.velocity) / 127 : 0;
    const holding = this.zones.filter(({ zone }) => answers(zone, note, level));
    return together([
      ...this.choke(holding, options.when ?? this.context.currentTime),
      ...holding.map(({ zone, sink }) => sink.noteOn(note, zone.tune ? { ...options, detune: (options.detune ?? 0) + zone.tune } : options)),
    ]);
  }

  /**
   * The releases a note starting at `when` on the `starting` zones asks of the other zones in their choke groups: each target gets one all-notes-off at `when`, which releases the voices
   * it started earlier with the zone's own `release` and, like any pending release, is withdrawn with the note. Voices that start at `when` or later are not touched.
   */
  private choke(starting: readonly Entry[], when: number): CancellableEvent[] {
    return this.zones
      .filter(
        ({ zone }) => zone.chokeGroup !== undefined && starting.some((other) => other.zone !== zone && other.zone.chokeGroup === zone.chokeGroup),
      )
      .map(({ sink }) => sink.scheduleMidi(ALL_NOTES_OFF, when));
  }

  replaceNotes(ended: readonly Readonly<{ pitch: number }>[], started: readonly Readonly<{ pitch: number; velocity: number }>[]): void {
    for (const entry of this.zones) {
      const own = started.filter(({ pitch, velocity }) => answers(entry.zone, pitch, midiVelocityByte(velocity) / 127));
      if (own.length) this.choke([entry], this.context.currentTime);
      entry.sink.replaceNotes(
        ended,
        own.map((note) => ({ ...note, detune: entry.zone.tune })),
      );
    }
  }

  noteOff(note: number, when?: number, since?: number): CancellableEvent {
    return together(this.zones.map(({ sink }) => sink.noteOff(note, when, since)));
  }

  scheduleMidi(
    data: Uint8Array | readonly number[],
    when: number,
    note?: Readonly<{ detune: number; expression?: HitExpression }>,
  ): CancellableEvent {
    // A note-on goes only to the zones that hold its key and velocity; everything else (note-offs, pedal, all-notes-off) goes to every zone.
    const on = (data[0] & 0xf0) === 0x90 && data[2] > 0;
    const reached = this.zones.filter(({ zone }) => !on || answers(zone, data[1], data[2] / 127));
    // A zone's fine tuning joins the note's own detune; it applies to note-ons only (a note-off has no pitch to move).
    const tuned = ({ zone }: Entry) =>
      on && zone.tune ? { detune: (note?.detune ?? 0) + zone.tune, ...(note?.expression ? { expression: note.expression } : {}) } : note;
    return together([...(on ? this.choke(reached, when) : []), ...reached.map((entry) => entry.sink.scheduleMidi(data, when, tuned(entry)))]);
  }

  allNotesOff(): void {
    for (const { sink } of this.zones) sink.allNotesOff();
  }

  messagesHandled(): Promise<void> {
    return Promise.resolve();
  }

  dispose(): void {
    for (const { sampler } of this.zones) sampler.dispose();
    this.output.disconnect();
  }
}
