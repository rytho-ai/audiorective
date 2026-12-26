/** A MIDI clip's playback messages placed on the arrangement's beat axis. Pure: no AudioContext. */
import type { MpeEvent } from "@audiorective/midi";
import type { MidiClip } from "./model";
import type { TempoMap } from "./tempo-map";
import { soundingPitch, type Tuning } from "./tuning";

/** One playback message at an arrangement beat (`beat` is arrangement beats from the song's start). */
export type TimedEvent = MpeEvent;

/**
 * `clip.playbackEvents()` on the arrangement beat axis. A beats clip's events lie `clip.time + beat` beats in; a seconds clip's lie `clip.time + beat` seconds in,
 * converted through the tempo map, so the clip stays at its seconds while the tempo changes. Curves of a beats clip are converted to seconds at the tempo of the note.
 *
 * With a `tuning` table, every note message is sent at the 12-TET semitone nearest to what the table gives its key, and the cents left over are added to the note's own detune
 * (so the note-on and its note-off agree, and a table does not depend on the pitch-bend range). Without one, or when the table gives a key its own semitone, nothing changes.
 */
export function clipTimedEvents(clip: MidiClip, tempo: TempoMap, tuning: Tuning | null = null): readonly TimedEvent[] {
  const inBeats = clip.timeBase === "beats";
  return clip.playbackEvents().map((event) => {
    const position = clip.time + event.beat;
    const origin = inBeats ? tempo.beatToSeconds(position) : position;
    const seconds = (points: ReadonlyArray<{ time: number; value: number }> | undefined) =>
      points?.map((point) => ({ time: inBeats ? tempo.beatToSeconds(position + point.time) - origin : point.time, value: point.value }));
    const beat = inBeats ? position : tempo.secondsToBeat(position);
    const status = event.data[0] & 0xf0;
    const tuned =
      tuning && event.data.length >= 3 && (status === 0x80 || status === 0x90 || status === 0xa0) ? soundingPitch(tuning, event.data[1]) : undefined;
    const data = tuned && tuned.pitch !== event.data[1] ? Uint8Array.of(event.data[0], tuned.pitch, event.data[2]) : event.data;
    const base = { beat, data, ...(event.noteId ? { noteId: event.noteId } : {}) };
    // The cents the table leaves over start with the note, on top of its own detune.
    const cents = status === 0x90 && event.data[2] > 0 ? (tuned?.cents ?? 0) : 0;
    const own = event.expressive;
    if (!own && !cents) return base;
    const pitch = seconds(own?.expression?.pitch),
      gain = seconds(own?.expression?.gain),
      timbre = seconds(own?.expression?.timbre);
    const expression = { ...(pitch ? { pitch } : {}), ...(gain ? { gain } : {}), ...(timbre ? { timbre } : {}) };
    return { ...base, expressive: { detune: (own?.detune ?? 0) + cents, expression } };
  });
}
