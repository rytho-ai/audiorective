// In-page measurement helpers for the exam checks (exposed on window.checks). Not used by the UI.
import { pcmFromAudioBuffer } from "@audiorective/core";
import { dspPitchAnalyzer } from "@audiorective/analysis/pitch";
import type { LiveTuneApp } from "./app";
import { median } from "./pitch-math";

const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

/** Compare the live LivePitch frames recorded since vox.mp3 started with an offline dspPitchAnalyzer of the same audio. */
export async function compareVox(app: LiveTuneApp, seconds = 40) {
  // compares the first `seconds` of the sung part (the player starts at the first sound and loops the sung span)
  const audio = app.engine!;
  const buffer = audio.voxBuffer!;
  const t0 = audio.voxStartedAt;
  const analyze = dspPitchAnalyzer({ minHz: 70, maxHz: 1000 }); // the same range the live tuner is given
  const offline = await analyze(pcmFromAudioBuffer(buffer));
  const hop = offline.hop;
  const at = (pos: number) => offline.frames[Math.min(offline.frames.length - 1, Math.max(0, Math.round(pos / hop)))]!;
  const from = audio.voxSpan.start;
  const frames = app.frames;
  // The recorded readings are change events, so look at them as a step function sampled on the offline grid (zero-order hold).
  const stateAt = (time: number) => {
    let lo = 0,
      hi = frames.length - 1,
      ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (frames[mid]!.t <= time) {
        ans = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return ans < 0 ? null : frames[ans]!;
  };
  const grid: number[] = [];
  for (let p = from + 0.5; p < from + seconds; p += hop) grid.push(p);
  const run = (lag: number) => {
    const d: number[] = [];
    for (const p of grid) {
      const f = stateAt(t0 + p + lag);
      const o = at(p);
      if (f && f.voiced && o.hz !== null) d.push(Math.abs(cents(f.hz!, o.hz)));
    }
    return d;
  };
  let best = { lag: 0, m: Infinity };
  for (let lag = 0; lag <= 0.25; lag += 0.005) {
    const d = run(lag);
    if (d.length > 100) {
      const m = median(d)!;
      if (m < best.m) best = { lag, m };
    }
  }
  let bothVoiced = 0,
    liveOnly = 0,
    offOnly = 0,
    neither = 0,
    octave = 0;
  const diffs: number[] = [];
  const signed: number[] = [];
  for (const p of grid) {
    const f = stateAt(t0 + p + best.lag);
    const o = at(p);
    const lv = !!f && f.voiced,
      ov = o.hz !== null;
    if (lv && ov) {
      bothVoiced++;
      const c = cents(f!.hz!, o.hz!);
      if (Math.abs(c) >= 1100) octave++;
      else {
        diffs.push(Math.abs(c));
        signed.push(c);
      }
    } else if (lv) liveOnly++;
    else if (ov) offOnly++;
    else neither++;
  }
  const sorted = [...diffs].sort((a, b) => a - b);
  return {
    gridPoints: grid.length,
    readings: frames.length,
    lagSeconds: best.lag,
    bothVoiced,
    liveOnlyVoiced: liveOnly,
    offlineOnlyVoiced: offOnly,
    bothUnvoiced: neither,
    voicedAgreement: (bothVoiced + neither) / grid.length,
    voicedJaccard: bothVoiced / (bothVoiced + liveOnly + offOnly),
    octaveErrors: octave,
    medianAbsCents: median(diffs),
    p90AbsCents: sorted[Math.floor(sorted.length * 0.9)] ?? null,
    medianSignedCents: median(signed),
  };
}
