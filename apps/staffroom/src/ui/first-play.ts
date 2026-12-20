/**
 * The guided first play: five cues on the real controls (enter a note, change its pitch, play, add a mark, connect your own agent),
 * drawn by the showroom's shared `firstPlay` cue. Each cue moves on when the person has done what it asks, read from the Project
 * and the UI state; nothing here edits the score. It starts on a first visit, remembers that it was seen (or skipped) in
 * localStorage, and the "?" button or `?guide` in the address brings it back.
 *
 * Reads: the Project, `state.selection`, `state.layout`, `state.workspace`, `state.external`.
 */

import { untracked } from "@audiorective/core";
import { firstPlay } from "../../../first-play";
import { marksCell, project } from "../app/model";
import { state } from "../app/state";

/** Every word the cue shows, in one place. */
const TEXT = {
  labels: { open: "怎麼玩", skip: "略過" },
  enter: { title: "寫下第一個音", hint: "點一下圈起來的空小節，再按 C、D、E、F、G、A、B 任一個字母鍵。" },
  pitch: { title: "改它的音高", hint: "按 ↑ 或 ↓，剛寫的音會升降半音。沒被選著的話，先點它一下。" },
  play: { title: "聽聽看", hint: "按播放（或空白鍵），聽你寫的音。" },
  mark: { title: "加一個記號", hint: "選著那個音，打開「記號」選斷奏，或直接按 Shift S。" },
  agent: {
    title: "接上你自己的 Agent",
    hint: "沒有 Agent 就按「略過」。有的話，照面板裡的兩行指令做，再打開「連到 Agent」。",
  },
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
  /** The note the person wrote in the first cue, so the second can point at it. */
  const written = () => (state.selection?.kind === "notes" ? state.selection.ids[0] : undefined);
  return firstPlay(
    "staffroom",
    "#a08bff",
    [
      {
        target: () => {
          const rest = state.layout?.hits.find((h) => h.rest);
          return reveal(rest ? boxOfMeasure(rest.part, rest.staff, rest.measure) : null);
        },
        ...TEXT.enter,
        enter: () => ((revealed = false), (notes = notePitches().size)),
        done: () => notePitches().size > notes,
      },
      {
        target: () => {
          const id = written();
          return reveal(boxOfHit(state.layout?.hits.find((h) => id && h.noteIds.includes(id))));
        },
        ...TEXT.pitch,
        enter: () => ((revealed = false), (pitches = notePitches())),
        done: () => {
          const now = notePitches();
          return [...pitches].some(([id, pitch]) => now.has(id) && now.get(id) !== pitch);
        },
      },
      {
        target: "#playBtn",
        ...TEXT.play,
        done: () => state.workspace?.transport.state.value === "playing",
      },
      {
        target: "#markBtn",
        ...TEXT.mark,
        enter: () => (marks = markCount()),
        done: () => markCount() > marks,
      },
      {
        target: "#extBox",
        ...TEXT.agent,
        done: () => state.external.on,
      },
    ],
    false,
    TEXT.labels,
  );
}
