// The two pieces. Two score steps make a beat; `h` is the hand (0 left, 1 right).
export const songs = [
  [
    [-7, 2],
    [-9, 0],
    [-11, 1],
    [-10, 0],
    [-12, -1],
    [-10, 0],
    [-13, -2],
    [-11, 1],
    [-7, 2],
    [-9, 3],
    [-11, 1],
    [-10, 2],
    [-12, 0],
    [-13, -1],
    [-11, 1],
    [-7, 0],
  ],
  [
    [-9, 0],
    [-12, 2],
    [-10, 1],
    [-11, 0],
    [-9, 0],
    [-8, 2],
    [-10, 1],
    [-11, 0],
    [-12, 1],
    [-9, 3],
    [-10, 2],
    [-11, 1],
    [-9, 0],
    [-12, -1],
    [-11, 1],
    [-9, 0],
  ],
];

const BLACK = [1, 3, 6, 8, 10];
export const isBlack = (n) => BLACK.includes(n % 12);
export const WHITE = Array.from({ length: 88 }, (_, i) => i + 21).filter((n) => !isBlack(n));
/** Where the middle of a key lies along the keyboard, in white-key widths. */
export function keyX(n) {
  const below = WHITE.filter((w) => w < n).length;
  return isBlack(n) ? below - 24 : below - 23.5;
}

export function compose(song) {
  const middle = WHITE.indexOf(60),
    degree = (i) => WHITE[middle + i];
  const score = [];
  songs[song].forEach(([low, high], bar) => {
    const add = (h, step, j, len, vol) => {
      let n = degree((h ? high : low) + j);
      if (song === 1 && n % 12 === 5) n++;
      score.push({ h, n, start: bar * 8 + step, len, vol });
    };
    const left = song ? [0, 4, 2, 4] : [0, 2, 4, 2];
    left.forEach((j, i) => add(0, i * 2, j, 1.92, i ? 0.47 : 0.67));
    let seq = (
      song
        ? [
            [0, 2, 4, 3, 4, 2, 1, 2],
            [4, 3, 1, 2, 0, 2, 3, 1],
          ]
        : [
            [2, 4, 3, 2, 1, 2, 0, 1],
            [4, 2, 0, 1, 3, 2, 1, 0],
            [0, 1, 2, 4, 3, 2, 4, 2],
            [3, 1, 2, 0, 1, 3, 2, 0],
          ]
    )[bar % (song ? 2 : 4)];
    if (bar === 15) seq = [4, 3, 2, 1, 0, null, null, null];
    seq.forEach((j, i) => {
      if (j != null) add(1, i, j, bar === 15 && i === 4 ? 3.85 : 0.94, 0.65 + (i % 4 === 0 ? 0.2 : 0));
    });
    if (bar === 15) {
      add(1, 4, 2, 3.85, 0.5);
      add(1, 4, 4, 3.85, 0.58);
    }
  });
  score.sort((a, b) => a.start - b.start);
  return score;
}
