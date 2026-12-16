import { ClipTimeMap, audioClipTimeMap, type AudioClip } from "@audiorective/daw/project";
import { windowSeconds } from "../../clip-units";

/**
 * The map the Waveform tab draws and lays its beat ruler, onsets and chords with: clip-local seconds against seconds of the recording window.
 * A warped clip's `duration` is in beats, so the tab shows its window at the recording's own speed (the identity map) and keeps the warp in its own strip.
 */
export function tabMap(clip: AudioClip): ClipTimeMap {
  if (!clip.warp) return audioClipTimeMap(clip);
  const seconds = windowSeconds(clip);
  return new ClipTimeMap(seconds, seconds, [], clip.sampleRate);
}
