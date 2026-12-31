import { effect } from "@audiorective/core";
import type { App } from "../../app";
import { settings } from "../../settings";
import { recordPhase } from "../record/state";

/** Sounds one click of the metronome or the count-in at an audio time, with the volume and accent from the settings. */
export function click(ctx: AudioContext, when: number, accent: boolean): () => void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t = Math.max(when, ctx.currentTime);
  const loud = accent && settings.metronomeAccent.value;
  const volume = Math.max(0.0002, settings.metronomeVolume.value);
  osc.frequency.value = loud ? 1760 : 1100;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime((loud ? 0.5 : 0.3) * volume, t + 0.002);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
  osc.connect(gain).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.06);
  return () => osc.disconnect();
}

/**
 * Real metronome: a scheduler attached to workspace.transport (the Workspace's Clock).
 * It sounds the transport's own clicks, which follow every time signature change and the loop, while ui.metronome is on.
 * Bar downbeats get a higher, louder click. 設定 > 節拍器 sets the volume, whether beat 1 is accented, and whether it clicks
 * only while recording (count-in included).
 */
export function mountMetronome(app: App): () => void {
  let detach: (() => void) | null = null;

  const attach = () =>
    app.ws.transport.attach({
      schedule(window) {
        if (settings.metronomeOnlyRecording.value && recordPhase.value === "idle") return;
        for (const { beat, when, downbeat } of app.ws.transport.clicks(window)) if (beat >= 0) click(app.ctx, when, downbeat);
      },
    });

  const stop = effect(() => {
    const on = app.ui.metronome.value;
    if (on && !detach) detach = attach();
    else if (!on && detach) {
      detach();
      detach = null;
    }
  });
  return () => {
    stop();
    detach?.();
  };
}
