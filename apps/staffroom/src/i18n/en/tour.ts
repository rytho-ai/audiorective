import type { Messages } from "../types";
import type { tour as zh } from "../zh/tour";

/** English: the first-play tour. */
export const tour: Messages<typeof zh> = {
  "tour.open": "How to play",
  "tour.skip": "Skip",
  "tour.enter.title": "Write a first note",
  "tour.enter.hint": "Click the circled empty measure, then press any of the letter keys C, D, E, F, G, A, B.",
  "tour.pitch.title": "Change its pitch",
  "tour.pitch.hint": "Press ↑ or ↓ and the note you just wrote moves up or down a semitone. If it is not selected, click it first.",
  "tour.play.title": "Listen",
  "tour.play.hint": "Press Play (or Space) and listen to what you wrote. Playback stops by itself when this step ends.",
  "tour.mark.title": "Add a mark",
  "tour.mark.hint": 'With that note selected, open "Marks" and choose Staccato, or just press Shift S.',
  "tour.download.title": "Download your score",
  "tour.download.hint": 'Press "Download" at the top and pick a format (PDF, MusicXML, MIDI…) to take it home.',
};
