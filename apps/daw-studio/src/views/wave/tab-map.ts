import { audioClipTimeMap, type AudioClip, type ClipTimeMap } from "@audiorective/daw/project";
import { windowSeconds } from "../../clip-units";

/**
 * The map the Waveform tab draws and lays its beat ruler, onsets and chords with: clip-local seconds against seconds of the recording window.
 * A warped clip's `duration` is in beats, so the tab shows its window at the recording's own speed (the identity map) and keeps the warp in its own strip.
 */
export function tabMap(clip: AudioClip): ClipTimeMap {
  if (!clip.warp) return audioClipTimeMap(clip);
  // the same clip as an unwarped one that plays its window once at its own speed: no stretch, no loop, `duration` in seconds
  const { warp: _warp, loop: _loop, stretch: _stretch, ...rest } = clip;
  return audioClipTimeMap({ ...rest, duration: windowSeconds(clip) } as AudioClip);
}
