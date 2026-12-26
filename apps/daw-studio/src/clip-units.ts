import type { AudioClip, ProjectClip } from "@audiorective/daw/project";

/** True for a clip whose place and length are project beats: a MIDI clip in beats, or audio that follows the beat grid (it has a `warp`). The others are in seconds. */
export const inBeats = (clip: ProjectClip): boolean => (clip.kind === "midi" ? clip.timeBase === "beats" : !!clip.warp);

/** Seconds of the recording that the clip's window covers (its audio at the recording's own speed). */
export const windowSeconds = (clip: AudioClip): number => (clip.media ? clip.frameCount : (clip.channels?.[0]?.length ?? 0)) / clip.sampleRate;

/** The length in seconds the clip's envelope and editors work in: the window of a warped clip (its `duration` is in beats), else its duration. */
export const audioSeconds = (clip: AudioClip): number => (clip.warp ? windowSeconds(clip) : clip.duration);
