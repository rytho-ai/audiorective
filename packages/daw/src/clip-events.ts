/** A MIDI clip's playback messages placed on the arrangement's beat axis. Pure: no AudioContext. */
import type { MpeEvent } from "@audiorective/midi";
import type { MidiClip } from "./model";
import type { TempoMap } from "./tempo-map";

/** One playback message at an arrangement beat (`beat` is arrangement beats from the song's start). */
export type TimedEvent = MpeEvent;

/**
 * `clip.playbackEvents()` on the arrangement beat axis. A beats clip's events lie `clip.time + beat` beats in; a seconds clip's lie `clip.time + beat` seconds in,
 * converted through the tempo map, so the clip stays at its seconds while the tempo changes. Curves of a beats clip are converted to seconds at the tempo of the note.
 */
export function clipTimedEvents(clip: MidiClip, tempo: TempoMap): readonly TimedEvent[] {
  const inBeats = clip.timeBase === "beats";
  return clip.playbackEvents().map((event) => {
    const position = clip.time + event.beat;
    const beat = inBeats ? position : tempo.secondsToBeat(position);
    const base = { beat, data: event.data, ...(event.noteId ? { noteId: event.noteId } : {}) };
    if (!event.expressive) return base;
    const origin = inBeats ? tempo.beatToSeconds(position) : position;
    const seconds = (points: NonNullable<typeof event.expressive.expression>["pitch"]) =>
      points?.map((point) => ({ time: inBeats ? tempo.beatToSeconds(position + point.time) - origin : point.time, value: point.value }));
    const pitch = seconds(event.expressive.expression?.pitch),
      gain = seconds(event.expressive.expression?.gain);
    return { ...base, expressive: { detune: event.expressive.detune, expression: { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}) } } };
  });
}
