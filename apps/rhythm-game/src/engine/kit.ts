// The song's instrument: routes MidiClip note-ons (by MIDI channel and pitch) to Samplers over the voices.
// It also logs every note-on it is handed, so margins and the chart-to-sound check have a scheduler log.
import { Sampler, type SoundFactory, type Voice } from "@audiorective/core";
import type { Instrument } from "@audiorective/midi";
import { CH, DRUM } from "./song";
import * as v from "./voices";

export type Samplers = Record<"kick" | "snare" | "hat" | "crash" | "clap" | "bass" | "lead", Sampler>;

export function createSamplers(ctx: BaseAudioContext): Samplers {
  const one = (sound: SoundFactory, release: number, polyphony = 16) => new Sampler(ctx, { sound, release, polyphony });
  return {
    kick: one(v.kick, 0.01),
    snare: one(v.snare, 0.01),
    hat: one(v.hat, 0.005, 24),
    crash: one(v.crash, 0.02, 4),
    clap: one(v.clap, 0.01),
    bass: one(v.bass, 0.03, 4),
    lead: one(v.lead, 0.09, 4),
  };
}

export type ScheduleEntry = { seq: number; channel: number; pitch: number; when: number; margin: number; cancelled: boolean };

export class Kit implements Instrument {
  /** every note-on the clip handed us, newest last (cancelled ones stay, flagged) */
  readonly log: ScheduleEntry[] = [];
  onSchedule: ((e: ScheduleEntry) => void) | null = null;
  private seq = 0;
  private voices = new Map<string, { voice: Voice; when: number }[]>();

  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly s: Samplers,
  ) {}

  noteOn(note: number, options: { velocity?: number; when?: number; channel?: number } = {}) {
    const when = options.when ?? this.ctx.currentTime;
    const velocity = options.velocity ?? 1;
    const channel = options.channel ?? 0;
    const entry: ScheduleEntry = { seq: this.seq++, channel, pitch: note, when, margin: when - this.ctx.currentTime, cancelled: false };
    this.log.push(entry);
    this.onSchedule?.(entry);
    const made: Voice[] = [];
    const key = `${channel}:${note}`;
    const keep = (voice: Voice | null) => {
      if (!voice) return;
      made.push(voice);
      const list = this.voices.get(key) ?? [];
      list.push({ voice, when });
      this.voices.set(key, list);
    };
    if (channel === CH.drums) {
      const s = this.s;
      if (note === DRUM.kick) keep(s.kick.trigger({ when, velocity }));
      else if (note === DRUM.bigKick) {
        keep(s.kick.trigger({ when, velocity }));
        keep(s.crash.trigger({ when, velocity }));
      } else if (note === DRUM.snare) keep(s.snare.trigger({ when, velocity }));
      else if (note === DRUM.bigSnare) {
        keep(s.snare.trigger({ when, velocity }));
        keep(s.clap.trigger({ when, velocity }));
      } else if (note === DRUM.hat) keep(s.hat.trigger({ when, velocity }));
    } else if (channel === CH.bass) keep(this.s.bass.noteOn(note, { when, velocity }));
    else if (channel === CH.lead) keep(this.s.lead.noteOn(note, { when, velocity }));
    // the clip uses cancel() to revoke a note that has not started (pause, seek, restart)
    return {
      cancel: () => {
        entry.cancelled = true;
        for (const voice of made) voice.stop();
      },
    };
  }

  noteOff(note: number, when?: number, since?: number) {
    const t = when ?? this.ctx.currentTime;
    for (const [key, list] of this.voices) {
      if (!key.endsWith(`:${note}`)) continue;
      const keepers: typeof list = [];
      for (const item of list) {
        if (since === undefined || item.when <= since + 1e-6) item.voice.stop(t);
        else keepers.push(item);
      }
      this.voices.set(key, keepers);
    }
  }
}
