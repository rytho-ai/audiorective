import { expect, test } from "vitest";
import { drawDrumScore, fontsReady } from "../../src/components/landing/notationDraw";
import { patternToNotes, type PatternLane } from "../../src/components/landing/notationSource";

const steps = (...on: number[]) => Array.from({ length: 16 }, (_, i) => on.includes(i));
const lanes = (kick: number[], snare: number[], hat: number[], clap: number[]): PatternLane[] => [
  { id: "kick", pattern: steps(...kick), muted: false },
  { id: "snare", pattern: steps(...snare), muted: false },
  { id: "hat", pattern: steps(...hat), muted: false },
  { id: "clap", pattern: steps(...clap), muted: false },
];

const PATTERNS: Record<string, PatternLane[]> = {
  default: lanes([0, 4, 8, 12], [4, 12], [2, 6, 10, 14], []),
  "clap on an offbeat": lanes([0, 4, 8, 12], [4, 12], [2, 6, 10, 14], [6]),
  "no hats on beat 2": lanes([0, 4, 8, 12], [4, 12], [2, 10, 14], []),
  busy: lanes([0, 3, 8, 11], [4, 12], [0, 2, 4, 6, 8, 10, 12, 14], [5, 13]),
};

/** Every stem (a note's own or a beamed one) must stand on a notehead: its x inside the head's horizontal extent. */
function strayStems(host: HTMLElement) {
  const origin = host.getBoundingClientRect().left;
  const heads = [...host.querySelectorAll(".vf-notehead")].map((head) => {
    const box = head.getBoundingClientRect();
    return [box.left - origin, box.right - origin] as const;
  });
  const stems = [...host.querySelectorAll(".vf-stem path")].map((path) => Number(/^M\s*([\d.]+)/.exec(path.getAttribute("d") ?? "")?.[1]));
  return { heads, stray: stems.filter((x) => !heads.some(([left, right]) => x >= left - 1.5 && x <= right + 1.5)) };
}

for (const [name, pattern] of Object.entries(PATTERNS))
  for (const width of [560, 900, 1100]) {
    test(`noteheads sit on their stems: ${name} at ${width}px`, async () => {
      await fontsReady;
      const host = document.createElement("div");
      document.body.append(host);
      const { notes, bars } = patternToNotes(pattern);
      drawDrumScore(host, notes, bars, { width, ink: "#fff" });
      const { heads, stray } = strayStems(host);
      expect(heads.length).toBeGreaterThan(0);
      expect(stray, `stems with no head under them: ${stray}; heads: ${JSON.stringify(heads)}`).toEqual([]);
      host.remove();
    });
  }
