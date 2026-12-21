/**
 * The guided first play: five cues on the real controls (enter a note, change its pitch, play, add a mark, download the score),
 * drawn by the showroom's shared `firstPlay` cue. Each cue moves on when the person has done what it asks, read from the Project
 * and the UI state; nothing here edits the score. It starts on a first visit, remembers that it was seen (or skipped) in
 * localStorage, and the "?" button or `?guide` in the address brings it back.
 *
 * Reads: the Project, `state.selection`, `state.layout`, `state.workspace`, `state.downloads`.
 */

import { untracked } from "@audiorective/core";
import { firstPlay } from "../../../first-play";
import { marksCell, project } from "../app/model";
import { state } from "../app/state";
import { onLanguageChange, t } from "../i18n";
import { stopPlay } from "./transport";

/** The words of one cue, read when the cue is shown (messages `tour.<step>.title` and `.hint`), so they follow the language. */
const words = (step: "enter" | "pitch" | "play" | "mark" | "download") => ({
  title: () => t(`tour.${step}.title`),
  hint: () => t(`tour.${step}.hint`),
});
const labels = () => ({ open: t("tour.open"), skip: t("tour.skip") });

/** The play cue is done once the person has listened this long (or pressed stop): it does not move on the instant play starts. */
export const LISTEN_MS = 3000;
const playing = () => state.workspace?.transport.state.value === "playing";
/** Playback the cue asked the person to start ends with the cue, so it does not run on under the next ones. */
const stopListening = () => {
  if (playing() || state.metronome?.counting) stopPlay();
};

/** Every note of every part, by ID, with its pitch. */
const notePitches = () =>
  untracked(
    () =>
      new Map(
        project.tracks.flatMap((t) => t.clips.flatMap((c) => (c.kind === "midi" ? c.midi.notes.value.map((n) => [n.id, n.pitch] as const) : []))),
      ),
  );

/** How many marks the score holds: one per mark on a note, one per range mark (a slur, a hairpin). */
const markCount = () =>
  untracked(() => {
    const marks = marksCell.value;
    return Object.values(marks.notes).reduce((n, m) => n + Object.keys(m).length, 0) + marks.ranges.length;
  });

/** Where a note or rest is on screen, as a rectangle around its head. */
function boxOfHit(hit: { x: number; ys: number[] } | undefined): DOMRect | null {
  const wrap = document.getElementById("wrap");
  if (!hit || !wrap) return null;
  const at = wrap.getBoundingClientRect();
  const top = Math.min(...hit.ys);
  const bottom = Math.max(...hit.ys);
  return new DOMRect(at.left + hit.x - 14, at.top + top - 14, 28, bottom - top + 28);
}

/** Where a measure of a part is on screen: its staff box. */
function boxOfMeasure(part: number, staff: number, measure: number): DOMRect | null {
  const wrap = document.getElementById("wrap");
  const box = state.layout?.staves.find((s) => s.part === part && s.staff === staff && s.measure === measure);
  if (!box || !wrap) return null;
  const at = wrap.getBoundingClientRect();
  return new DOMRect(at.left + box.x, at.top + box.top - 6, box.width, box.bottom - box.top + 12);
}

/** Whether the cue has already brought its target into view: on a narrow screen the score sits below the panels. */
let revealed = false;
/** Scroll the page once per cue so that `box` is in the window; a person who scrolled away on purpose is left alone. */
function reveal(box: DOMRect | null): DOMRect | null {
  if (box && !revealed) {
    revealed = true;
    if (box.top < 0 || box.bottom > innerHeight) {
      scrollBy({ top: box.top - innerHeight / 3 });
      return new DOMRect(box.x, innerHeight / 3, box.width, box.height);
    }
  }
  return box;
}

/** Start the guide. Call once, after the first draw (the cues look for the score's layout). */
export function startFirstPlay() {
  let notes = 0;
  let pitches = notePitches();
  let marks = 0;
  let downloads = 0;
  /** When the person started playing in the play cue (0: not playing), and whether they have played at all in it. */
  let playingSince = 0;
  let played = false;
  /** The note the person wrote in the first cue, so the second can point at it. */
  const written = () => (state.selection?.kind === "notes" ? state.selection.ids[0] : undefined);
  const tour = firstPlay(
    "staffroom",
    "#a08bff",
    [
      {
        target: () => {
          const rest = state.layout?.hits.find((h) => h.rest);
          return reveal(rest ? boxOfMeasure(rest.part, rest.staff, rest.measure) : null);
        },
        ...words("enter"),
        enter: () => ((revealed = false), (notes = notePitches().size)),
        done: () => notePitches().size > notes,
      },
      {
        target: () => {
          const id = written();
          return reveal(boxOfHit(state.layout?.hits.find((h) => id && h.noteIds.includes(id))));
        },
        ...words("pitch"),
        enter: () => ((revealed = false), (pitches = notePitches())),
        done: () => {
          const now = notePitches();
          return [...pitches].some(([id, pitch]) => now.has(id) && now.get(id) !== pitch);
        },
      },
      {
        target: "#playBtn",
        ...words("play"),
        enter: () => ((playingSince = 0), (played = false)),
        done: () => {
          if (!playing()) {
            playingSince = 0;
            return played; // they listened and pressed stop
          }
          played = true;
          playingSince ||= performance.now();
          return performance.now() - playingSince >= LISTEN_MS;
        },
        leave: stopListening,
      },
      {
        target: "#markBtn",
        ...words("mark"),
        enter: () => (marks = markCount()),
        done: () => markCount() > marks,
      },
      {
        target: "#downloadBtn",
        ...words("download"),
        enter: () => (downloads = state.downloads),
        done: () => state.downloads > downloads,
      },
    ],
    false,
    labels,
  );
  onLanguageChange(() => tour.refresh());
  return tour;
}
