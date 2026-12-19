/**
 * Guitar technique sound, as pure rules: a technique mark on a note becomes a pitch and gain curve
 * (`expression`) that daw's samplers play (pitch in cents onto the voice's detune, gain as a level multiplier).
 */

/** Guitar technique on one note: a bend of a half (1) or whole (2) tone, a slide or hammer-on/pull-off into the next note, palm mute, vibrato. */
export type Technique = { bend?: 1 | 2; slide?: boolean; legato?: boolean; pm?: boolean; vibrato?: boolean };

export type Point = { time: number; value: number };
export type Expression = { pitch?: Point[]; gain?: Point[] };
export type NoteLike = {
  id: string;
  pitch: number;
  start: number;
  duration: number;
  expression?: Readonly<{ pitch?: readonly Point[]; gain?: readonly Point[] }>;
};

const round = (x: number) => Math.round(x * 1000) / 1000;

/** The expression a note should carry for its own marks, the next note it slides into and a hammer-on landing on it. */
export function expressionFor(
  note: NoteLike,
  tech: Technique | undefined,
  next: NoteLike | undefined,
  landedLegato: boolean,
  beatsPerSecond: number,
): Expression | undefined {
  const d = note.duration;
  let pitch: Point[] | undefined;
  if (tech?.bend) {
    const rise = round(Math.min(0.25, d * 0.35));
    pitch = [
      { time: 0, value: 0 },
      { time: rise, value: tech.bend * 100 },
      { time: round(d), value: tech.bend * 100 },
    ];
  }
  if (tech?.slide && next && next.start >= note.start + d - 1e-6) {
    const target = Math.max(-4800, Math.min(4800, (next.pitch - note.pitch) * 100));
    const base = tech.bend ? tech.bend * 100 : 0;
    pitch = (pitch ?? [{ time: 0, value: 0 }]).filter((p) => p.time < d * 0.55);
    pitch.push({ time: round(d * 0.55), value: base }, { time: round(d * 0.95), value: target }, { time: round(d), value: target });
  }
  if (tech?.vibrato) {
    // About 5.5 Hz and ±35 cents, starting a little after the attack, added on top of any bend.
    const rate = 5.5 / beatsPerSecond; // cycles per beat
    const startAt = Math.min(0.2, d * 0.3);
    const step = 1 / rate / 8;
    const base = (t: number) => {
      if (!pitch) return 0;
      for (let i = pitch.length - 1; i >= 0; i--) {
        if (pitch[i].time <= t) {
          const a = pitch[i];
          const b = pitch[i + 1];
          return b ? a.value + ((t - a.time) / (b.time - a.time || 1)) * (b.value - a.value) : a.value;
        }
      }
      return 0;
    };
    const out: Point[] = [{ time: 0, value: base(0) }];
    for (let t = startAt; t <= d + 1e-9; t += step)
      out.push({ time: round(t), value: Math.round(base(t) + 35 * Math.sin(2 * Math.PI * rate * (t - startAt))) });
    pitch = out;
  }
  let gain: Point[] | undefined;
  if (tech?.pm)
    gain = [
      { time: 0, value: 1 },
      { time: round(Math.min(0.08, d * 0.2)), value: 0.4 },
      { time: round(Math.min(0.3, d * 0.6)), value: 0.08 },
      { time: round(d), value: 0.03 },
    ];
  if (landedLegato) {
    // A hammer-on or pull-off is not picked: start the note softer.
    const g = gain ?? [{ time: round(d), value: 1 }];
    gain = [{ time: 0, value: 0.55 }, { time: round(Math.min(0.15, d * 0.4)), value: 0.85 }, ...g.filter((p) => p.time > Math.min(0.15, d * 0.4))];
  }
  if (!pitch && !gain) return undefined;
  return { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}) };
}
