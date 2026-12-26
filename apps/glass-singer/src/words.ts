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
      this.lines[body] = plan.phrases.map((p, k) => ({
        from: p.start - 0.5,
        to: Math.min(p.end + 0.7, (plan.phrases[k + 1]?.start ?? 1e9) - 0.5),
        words: plan.notes.flatMap((n, i) => {
          const text = sung[i]?.[2];
          return i >= p.from && i < p.to && text ? [{ text, at: n.t - 0.06, end: n.t + n.dur }] : [];
        }),
      }));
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
            return w.text.endsWith("-") ? [s] : [s, " "];
          }),
        );
      }
      line?.words.forEach((w, i) => p.children[i]!.classList.toggle("now", t >= w.at && t < Math.max(w.end, line.words[i + 1]?.at ?? 0)));
    }
  }
}
