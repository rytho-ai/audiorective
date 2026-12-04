import { effect } from "@audiorective/core";
import type { App } from "../../app";
import { settings } from "../../settings";
import { recordPhase } from "../record/state";

/**
 * Real metronome: a scheduler attached to workspace.transport (the Workspace's Clock).
 * It clicks on every beat the clock hands us (each window's beats exactly once) while ui.metronome is on.
 * Bar downbeats get a higher, louder click. 設定 > 節拍器 sets the volume, whether beat 1 is accented, and whether it clicks
 * only while recording (count-in included).
 */
export function mountMetronome(app: App): () => void {
  let detach: (() => void) | null = null;

  const click = (when: number, accent: boolean) => {
    const ctx = app.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = accent ? 1760 : 1100;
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
  };

  const attach = () =>
    app.ws.transport.attach({
      schedule(window, timing) {
        if (settings.metronomeOnlyRecording.value && recordPhase.value === "idle") return;
        const meter = app.project.meterMap;
        for (let beat = Math.ceil(window.beat.start - 1e-9); beat < window.beat.end - 1e-9; beat++) {
          if (beat < 0) continue;
          const { beatInBar } = meter.beatToBar(beat);
          click(timing.beatToTime(beat), Math.abs(beatInBar) < 1e-6);
        }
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
