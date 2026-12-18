import type { Voice } from "./sound";

type Gesture = Parameters<NonNullable<Voice["express"]>>[0];
type Segment = { start: number; end: number; from: number; to: number };

// AudioParam.value is a read at "now". A relative gesture can also begin
// halfway through a future ramp, so keep its pending linear segments.
class Lane {
  private segments: Segment[] = [];

  constructor(
    private readonly param: AudioParam,
    private readonly initial: number,
  ) {}

  value(time: number): number {
    const step = this.segments.findLast((s) => s.start <= time);
    if (!step) return this.initial;
    if (time >= step.end) return step.to;
    return step.from + ((step.to - step.from) * (time - step.start)) / (step.end - step.start);
  }

  write(now: number, start: number, end: number, to: number) {
    const from = this.value(start);
    // Retain the last segment at the clock and any intervening future changes.
    const keep = this.segments.findLastIndex((s) => s.start <= now);
    if (keep > 0) this.segments.splice(0, keep);
    while (this.segments.length && this.segments.at(-1)!.start >= start) this.segments.pop();
    this.segments.push({ start, end, from, to });
    this.param.cancelAndHoldAtTime(start);
    if (end === start) this.param.setValueAtTime(to, start);
    else {
      this.param.setValueAtTime(from, start);
      this.param.linearRampToValueAtTime(to, end);
    }
  }

  freeze(time: number) {
    this.param.cancelAndHoldAtTime(time);
    this.segments = this.segments.filter((s) => s.start < time);
    const last = this.segments.at(-1);
    if (last && last.end > time) {
      last.to = this.value(time);
      last.end = time;
    }
  }
}

// Only a buffer exposes the pitch control. Keep the score, velocity and
// release stages independent. Allocate gesture nodes on the first write.
export class LiveExpression {
  private pitch?: Lane;
  private gain?: Lane;
  private bend?: ConstantSourceNode;
  private level?: GainNode;

  constructor(
    private readonly source: AudioBufferSourceNode,
    private readonly output: AudioNode,
    private readonly destination: GainNode,
    private readonly scoredPitch: boolean,
  ) {}

  apply(g: Gesture, onset: number, stop: number): boolean {
    const ctx = this.source.context;
    const now = ctx.currentTime;
    const { when = now, ramp = 0, gain, gainFactor, pitchCents } = g;
    const at = Math.max(now, onset, when);
    if (Number.isFinite(when) && at >= stop) return false;
    const end = at + ramp;
    if (gain !== undefined && gainFactor !== undefined) throw new Error("Supply either gain or gainFactor.");
    const target = gainFactor === undefined ? gain : (this.gain?.value(at) ?? 1) * gainFactor;
    if (
      (pitchCents === undefined && target === undefined) ||
      ramp < 0 ||
      !Number.isFinite(end) ||
      !Number.isFinite(when) ||
      (pitchCents !== undefined && !Number.isFinite(Math.fround(pitchCents))) ||
      (gainFactor !== undefined && (!Number.isFinite(gainFactor) || gainFactor < 0)) ||
      (target !== undefined && (!Number.isFinite(Math.fround(target)) || target < 0))
    ) {
      throw new Error("Supply a finite pitchCents or nonnegative gain or gainFactor, finite when and nonnegative ramp seconds.");
    }
    if (pitchCents !== undefined) {
      if (!this.pitch) {
        if (!this.scoredPitch) this.pitch = new Lane(this.source.detune, 0);
        else {
          this.bend = new ConstantSourceNode(ctx, { offset: 0 });
          this.bend.connect(this.source.detune);
          this.bend.start();
          this.pitch = new Lane(this.bend.offset, 0);
        }
      }
      this.pitch.write(now, at, end, pitchCents);
      if (end > stop) this.pitch.freeze(stop);
    }
    if (target !== undefined) {
      if (!this.gain) {
        this.level = new GainNode(ctx);
        this.output.disconnect(this.destination);
        this.output.connect(this.level).connect(this.destination);
        this.gain = new Lane(this.level.gain, 1);
      }
      this.gain.write(now, at, end, target);
      if (end > stop) this.gain.freeze(stop);
    }
    return true;
  }

  freeze(at: number) {
    this.pitch?.freeze(at);
    this.gain?.freeze(at);
  }

  dispose() {
    this.bend?.stop();
    this.bend?.disconnect();
    this.level?.disconnect();
  }
}
