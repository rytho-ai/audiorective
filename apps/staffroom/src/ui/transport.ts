/**
 * Playback: play, pause, stop, the loop, the playback Project's refresh after an edit, the position readout and the playhead.
 *
 * Reads: `state.workspace`, `state.playback`, `state.layout`.
 */

import { $ } from "../app/dom";
import { context, map } from "../app/model";
import { state } from "../app/state";
import { xAt } from "../render";
import { TICKS_PER_BEAT, locate } from "../score/meter";
import { writtenAt } from "../score/unroll";
import { toast } from "./toast";

export async function togglePlay() {
  if (!state.workspace) return toast("音色還在載入");
  await context.resume();
  if (state.workspace.transport.state.value === "playing") state.workspace.pause();
  else {
    syncLoop();
    state.workspace.loop.setEnabled(state.loopOn);
    await state.workspace.play();
  }
}
export function stopPlay() {
  state.workspace?.stop();
}
/** The loop covers the whole unrolled piece. */
export function syncLoop() {
  if (state.workspace && state.playback) state.workspace.loop.setRegion({ startBeat: 0, endBeat: state.playback.plan().totalBeats });
}

/** Bring the playback Project in step with the written one (call after any change to it), and the loop with the new length. */
export function syncPlayback() {
  if (!state.playback) return;
  const before = state.playback.plan().totalBeats;
  const plan = state.playback.refresh();
  if (plan.totalBeats !== before) syncLoop();
}

/** Where playback is, as a beat of the written score: through the unrolled order, so a repeat sends it back. */
export function writtenBeatNow(): number | undefined {
  if (!state.workspace || !state.playback) return undefined;
  const plan = state.playback.plan();
  const beat = state.playback.project.tempoMap.secondsToBeat(state.workspace.position);
  const total = plan.totalBeats;
  const played = state.loopOn ? ((beat % total) + total) % total : Math.min(beat, total);
  return writtenAt(plan, played)?.writtenBeat ?? map().totalBeats;
}

export function frame() {
  const ph = document.getElementById("playhead");
  const pos = $("#pos");
  if (state.workspace && state.layout) {
    // The Workspace plays the unrolled Project: map its position back to the written measure.
    const written = writtenBeatNow();
    const b = written ?? 0;
    const here = locate(map(), b);
    pos.textContent = here ? `${here.measure.index + 1}.${Math.floor(here.meterBeat + 1e-9) + 1}` : "1.1";
    const playing = state.workspace.transport.state.value === "playing";
    $("#playBtn").setAttribute("aria-label", playing ? "暫停" : "播放");
    $("#playIcon").innerHTML = playing
      ? '<rect x="2.5" y="2" width="3.4" height="10" rx=".8" fill="currentColor"/><rect x="8.1" y="2" width="3.4" height="10" rx=".8" fill="currentColor"/>'
      : '<path d="M3 1.5v11l9.5-5.5z" fill="currentColor"/>';
    if (ph) {
      const at = playing || b > 0 ? xAt(state.layout, b * TICKS_PER_BEAT) : undefined;
      if (at) {
        ph.style.display = "block";
        ph.style.transform = `translate(${at.x - 1}px, ${at.system.top + 22}px)`;
        ph.style.height = `${at.system.bottom - at.system.top + 12}px`;
      } else ph.style.display = "none";
    }
  }
  requestAnimationFrame(frame);
}
