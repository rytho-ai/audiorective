// Live capture of the rig's output (post cab, pre destination) for measurements made through the real UI: `window.examLive`.
import { AudioRecorder } from "@audiorective/recorder";
import type { LiveEngine } from "./live";
import { longestSilence, maxStep } from "./measure";

export interface LiveEvent {
  kind: string;
  t: number; // AudioContext time when the shell emitted it
}

export function createLiveCapture(e: LiveEngine) {
  const events: LiveEvent[] = [];
  let take: { y: Float32Array; startTime: number; sampleRate: number } | null = null;
  let recorder: AudioRecorder | null = null;
  return {
    events,
    log(kind: string) {
      events.push({ kind, t: e.context.currentTime });
    },
    /** Records the output for `seconds` (a fixed-length take). Resolves when the take is complete. */
    async record(seconds: number) {
      recorder?.dispose();
      recorder = new AudioRecorder(e.context, { channels: 1 });
      e.rig.cab.connect(recorder);
      events.length = 0;
      const t = await recorder.record({ length: seconds });
      take = { y: t.channels[0]!, startTime: t.startTime, sampleRate: t.sampleRate };
      return { frames: t.channels[0]!.length, startTime: t.startTime };
    },
    /** For every logged event: largest step in [-30 ms, +30 ms] and [-30 ms, +200 ms] of the event, the longest silence in the larger window; and the same for the whole take (events excluded by 0.5 s margins). */
    analyse(eventWindowAfterMs = 200) {
      if (!take) return null;
      const { y, startTime, sampleRate: sr } = take;
      const at = (t: number) => Math.round((t - startTime) * sr);
      const ev = events.map((x) => {
        const c = at(x.t);
        const a = maxStep(y, c - Math.round(0.03 * sr), c + Math.round(0.03 * sr));
        const b = maxStep(y, c - Math.round(0.03 * sr), c + Math.round((eventWindowAfterMs / 1000) * sr));
        return {
          kind: x.kind,
          atS: +(x.t - startTime).toFixed(2),
          step30: +a.step.toFixed(4),
          stepPlus200: +b.step.toFixed(4),
          silence: longestSilence(y, c - Math.round(0.03 * sr), c + Math.round((eventWindowAfterMs / 1000) * sr)),
        };
      });
      // untouched stretches: windows more than 0.4 s from any event
      const bad = events.map((x) => at(x.t));
      let untouched = 0;
      let untouchedSilence = 0;
      const win = Math.round(0.23 * sr);
      for (let i = Math.round(0.5 * sr); i + win < y.length; i += Math.round(0.1 * sr)) {
        if (bad.some((c) => Math.abs(c - i) < Math.round(0.45 * sr) || Math.abs(c - (i + win)) < Math.round(0.45 * sr))) continue;
        untouched = Math.max(untouched, maxStep(y, i, i + win).step);
        untouchedSilence = Math.max(untouchedSilence, longestSilence(y, i, i + win));
      }
      let peak = 0;
      for (const v of y) peak = Math.max(peak, Math.abs(v));
      return {
        seconds: +(y.length / sr).toFixed(2),
        peak: +peak.toFixed(3),
        untouchedMaxStep: +untouched.toFixed(4),
        untouchedLongestSilenceSamples: untouchedSilence,
        events: ev,
      };
    },
  };
}
