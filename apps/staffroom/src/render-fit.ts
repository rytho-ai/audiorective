/**
 * Where the systems (lines) of a score break. Pure: it takes the narrowest width each measure can be set in (what VexFlow's
 * formatter reports for its busiest staff) and puts as many measures on a line as fit in the width the page has, never counting
 * a note by guess.
 */

/**
 * The index of the first measure of every system. A line takes measures while their narrowest widths (and the room each needs
 * before its first note) fit in `usable` pixels, at most `cap` of them; a measure that is wider than the line alone gets a line
 * of its own, so one measure per line happens only when two cannot fit. `lead[m]` is the room measure `m` needs before its first note
 * (a time signature) and `leadFirst` the extra room the first measure of a system needs (clef and key signature).
 */
export function systemBreaks(minWidth: readonly number[], lead: readonly number[], leadFirst: number, usable: number, cap: number): number[] {
  const firsts: number[] = [];
  let sum = 0;
  let count = 0;
  for (let m = 0; m < minWidth.length; m++) {
    const need = minWidth[m] + lead[m];
    if (count > 0 && (sum + need > usable || count >= cap)) {
      sum = 0;
      count = 0;
    }
    if (count === 0) {
      firsts.push(m);
      sum = leadFirst;
    }
    sum += need;
    count++;
  }
  return firsts;
}
