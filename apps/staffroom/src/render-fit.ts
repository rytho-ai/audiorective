/**
 * Where the systems (lines) of a score break. Pure: it takes the narrowest width each measure can be set in (what VexFlow's
 * formatter reports for its busiest staff) and puts as many measures on a line as fit in the width the page has, never counting
 * a note by guess.
 */

/**
 * The index of the first measure of every system. A line takes measures while their narrowest widths (and the room each needs
 * before its first note) fit in `usable` pixels, at most `cap` of them. Among the ways to break the piece, the one chosen has
 * the fewest lines holding a single measure, then the fewest lines, then lines filled most evenly; a measure wider than the
 * line alone still gets a line of its own. `lead[m]` is the room measure `m` needs before its first note (a time signature)
 * and `leadFirst` the extra room the first measure of a system needs (clef and key signature). `give` is how many pixels of
 * its margin each measure may hand back so one more measure joins the line; the notes themselves are never squeezed.
 */
export function systemBreaks(
  minWidth: readonly number[],
  lead: readonly number[],
  leadFirst: number,
  usable: number,
  cap: number,
  give = 0,
): number[] {
  const n = minWidth.length;
  if (n === 0) return [];
  // fits(a, b): measures a..b-1 can share one line.
  const fits = (a: number, b: number) => {
    let sum = leadFirst;
    for (let m = a; m < b; m++) sum += minWidth[m] + lead[m];
    return b - a === 1 || (b - a <= cap && sum - give * (b - a) <= usable);
  };
  const fill = (a: number, b: number) => {
    let sum = leadFirst;
    for (let m = a; m < b; m++) sum += minWidth[m] + lead[m];
    return Math.max(0, usable - sum);
  };
  type Cost = [lone: number, lines: number, ragged: number];
  const better = (x: Cost, y: Cost) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
  // best[b]: the cheapest way to set measures 0..b-1, and where its last line starts.
  const best: { cost: Cost; from: number }[] = [{ cost: [0, 0, 0], from: -1 }];
  for (let b = 1; b <= n; b++) {
    let pick: { cost: Cost; from: number } | null = null;
    for (let a = b - 1; a >= 0 && b - a <= Math.max(1, cap); a--) {
      if (!fits(a, b)) break;
      const prev = best[a].cost;
      // the last line may be short; every other line is measured by how much room it leaves
      const slack = b === n ? 0 : fill(a, b);
      const cost: Cost = [prev[0] + (b - a === 1 ? 1 : 0), prev[1] + 1, prev[2] + slack * slack];
      if (!pick || better(cost, pick.cost) < 0) pick = { cost, from: a };
    }
    best.push(pick!);
  }
  const firsts: number[] = [];
  for (let b = n; b > 0; b = best[b].from) firsts.push(best[b].from);
  return firsts.reverse();
}
