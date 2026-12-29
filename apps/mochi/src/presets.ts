// Flavours: thirteen made by hand, and as many as you shake out of the rabbit. Values are in the knobs' own units; the volume is never part of one.
export type Flavour = Record<(typeof KEYS)[number], number | string>;
const KEYS = ["sound", "position", "spray", "size", "density", "tune", "sparkle", "spread", "attack", "release", "space"] as const;
const make = (...v: (number | string)[]): Flavour => Object.fromEntries(KEYS.map((k, i) => [k, v[i]!])) as Flavour;
//                       sound   position spray size  density tune sparkle width attack release space
export const FLAVOURS: Record<string, Flavour> = {
  "Window Seat": make("mallets", 0.05 / 1.5, 0.017 / 1.5, 0.235, 17, 0, 0, 0.26, 0.00435, 0.42, 0.45),
  "Fresh Mochi": make("choir", 0.3, 0.12, 0.16, 22, 0, 0.15, 0.7, 0.06, 0.7, 0.45),
  "Choir Cloud": make("choir", 0.5, 0.6, 0.42, 26, 0, 0.2, 0.95, 0.5, 1.8, 0.75),
  "Tiny Monks": make("choir", 0.15, 0.05, 0.09, 40, -12, 0, 0.5, 0.02, 0.5, 0.6),
  "Glass Rain": make("bells", 0.02, 0.9, 0.06, 14, 12, 0.6, 1, 0.002, 1.2, 0.7),
  "Music Box": make("bells", 0, 0.01, 0.42, 4, 0, 0.25, 0.4, 0.001, 0.9, 0.4),
  "Frozen Bell": make("bells", 0.12, 0.04, 0.5, 28, 0, 0.1, 0.8, 0.2, 2, 0.8),
  "Warm Bread": make("strings", 0.5, 0.2, 0.35, 24, 0, 0.05, 0.6, 0.15, 0.6, 0.35),
  "Slow Sunrise": make("strings", 0.5, 0.8, 0.5, 28, 0, 0.3, 1, 1, 2, 0.85),
  "Cello Crumbs": make("strings", 0.4, 0.5, 0.05, 18, -12, 0, 0.8, 0.005, 0.3, 0.3),
  "Soda Pop": make("bubbles", 0.2, 1, 0.08, 16, 0, 0.4, 1, 0.002, 0.4, 0.35),
  "Fish Tank": make("bubbles", 0.6, 0.5, 0.3, 30, -12, 0.1, 0.9, 0.3, 1.5, 0.8),
  "Arcade Snack": make("bubbles", 0.35, 0.02, 0.03, 60, 0, 0.5, 0.3, 0.001, 0.15, 0.15),
};

const FIRST = [
  "Fuzzy",
  "Sleepy",
  "Crispy",
  "Cosmic",
  "Wobbly",
  "Salty",
  "Velvet",
  "Lucky",
  "Toasted",
  "Misty",
  "Giddy",
  "Midnight",
  "Sticky",
  "Paper",
  "Lemon",
  "Snowy",
];
const LAST = [
  "Pudding",
  "Dumpling",
  "Biscuit",
  "Taiyaki",
  "Jelly",
  "Pancake",
  "Noodle",
  "Sorbet",
  "Truffle",
  "Waffle",
  "Custard",
  "Popcorn",
  "Parfait",
  "Matcha",
  "Macaron",
  "Tofu",
];

/** A new flavour. `keep`: the snack it must stay on, when it is eating your own sound. */
export function shake(keep?: string, random: () => number = Math.random): { name: string; flavour: Flavour } {
  const pick = <T>(a: readonly T[]) => a[Math.floor(random() * a.length)]!;
  const between = (a: number, b: number) => a + (b - a) * random();
  const log = (a: number, b: number) => a * (b / a) ** random();
  // three kinds of cloud: smooth, broken and plucked. Size and number are drawn together, so it is neither a click now and then nor mud
  const kind = pick(["smooth", "smooth", "broken", "pluck"] as const);
  const size = kind === "smooth" ? log(0.14, 0.5) : kind === "broken" ? log(0.03, 0.12) : log(0.06, 0.3);
  const layers = kind === "smooth" ? log(3, 12) : kind === "broken" ? log(0.7, 2.5) : log(1.2, 5);
  const density = Math.min(80, Math.max(4, layers / size));
  const flavour = make(
    keep ?? pick(["choir", "bells", "strings", "bubbles"]),
    random(),
    random() < 0.5 ? between(0, 0.15) : between(0.15, 1),
    size,
    density,
    pick([0, 0, 0, 0, -12, 12, 7, -5]),
    random() ** 2,
    between(0.35, 1),
    kind === "smooth" ? log(0.05, 1) : log(0.001, 0.02),
    kind === "smooth" ? log(0.5, 2) : log(0.12, 1.2),
    between(0.15, kind === "smooth" ? 0.9 : 0.7),
  );
  return { name: `${pick(FIRST)} ${pick(LAST)}`, flavour };
}
