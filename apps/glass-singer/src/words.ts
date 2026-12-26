/** The words on screen: each singer's line, with the word being sung lit. */
import type { Part } from "./performer";
import type { Song } from "./songs";
import type { Body } from "./voice/singer.js";

interface Line {
  from: number;
  to: number;
  words: { text: string; at: number; end: number }[];
}
export class Words {
  private lines: Record<Body, Line[]> = { man: [], woman: [] };
  private shown: Record<Body, Line | undefined> = { man: undefined, woman: undefined };
  constructor(private readonly root: HTMLElement) {}

  load(song: Song, parts: Record<Body, Part>): void {
    for (const body of ["man", "woman"] as const) {
      const { plan } = parts[body], sung = song.parts[body].filter((n) => n[0]); // prettier-ignore
      this.lines[body] = plan.phrases.flatMap((p, k) => {
        const to = Math.min(p.end + 0.7, (plan.phrases[k + 1]?.start ?? 1e9) - 0.5);
        // a line ends at a rest, and in typed lyrics at punctuation too
        const lines: Line["words"][] = [[]];
        for (let i = p.from; i < p.to; i++) {
          const n = plan.notes[i]!,
            text = sung[i]?.[2];
          if (text) lines.at(-1)!.push({ text, at: n.t - 0.06, end: n.t + n.dur });
          if (n.syllable?.phraseEnd && i < p.to - 1) lines.push([]);
        }
        const starts = lines.map((words, j) => (j ? (words[0]?.at ?? to) - 0.3 : p.start - 0.5));
        return lines.map((words, j) => ({ from: starts[j]!, to: starts[j + 1] ?? to, words }));
      });
    }
    this.show(-1);
  }
  show(t: number): void {
    for (const body of ["man", "woman"] as const) {
      const p = this.root.querySelector<HTMLElement>("." + body)!, line = this.lines[body].find((l) => t >= l.from && t < l.to); // prettier-ignore
      if (line !== this.shown[body]) {
        this.shown[body] = line;
        p.replaceChildren(
          ...(line?.words ?? []).flatMap((w) => {
            const s = document.createElement("span");
            s.textContent = w.text.replace(/-$/, "");
            // Chinese and Japanese are written without spaces
            return /(-|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana})$/u.test(w.text) ? [s] : [s, " "];
          }),
        );
      }
      line?.words.forEach((w, i) => p.children[i]!.classList.toggle("now", t >= w.at && t < Math.max(w.end, line.words[i + 1]?.at ?? 0)));
    }
  }
}
