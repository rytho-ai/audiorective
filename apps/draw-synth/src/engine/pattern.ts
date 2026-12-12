// The 16-step pattern as a list of versions keyed by bar (cycle) number.
// An edit made while the loop plays gets `from` = the next bar, so a note of bar b is decided by the newest version with
// from <= b, no matter how far ahead the clock has already scheduled. The ring's "heard" row is the version of the bar
// being heard now; its "pending" row is the newest version.

export const STEPS = 16;
interface Version {
  from: number;
  steps: number[]; // 0 off, 1..6 = C D E G A Ċ
}

export class PatternStore {
  private versions: Version[] = [{ from: 0, steps: [1, 0, 3, 0, 4, 0, 2, 0, 5, 0, 3, 0, 6, 0, 4, 0] }];

  get latest(): readonly number[] {
    return this.versions[this.versions.length - 1]!.steps;
  }
  at(cycle: number): readonly number[] {
    for (let i = this.versions.length - 1; i >= 0; i--) if (this.versions[i]!.from <= cycle) return this.versions[i]!.steps;
    return this.versions[0]!.steps;
  }
  /** Set one step; it is heard from bar `effective` on. */
  set(step: number, slot: number, effective: number) {
    const next = [...this.latest];
    next[step] = slot;
    const last = this.versions[this.versions.length - 1]!;
    if (last.from >= effective) {
      last.steps = next; // still pending for that same bar: merge
      last.from = effective;
    } else this.versions.push({ from: effective, steps: next });
  }
  /** Collapse to the newest version (on stop/start: bar 0 begins again). */
  collapse() {
    const last = this.versions[this.versions.length - 1]!;
    this.versions = [{ from: 0, steps: [...last.steps] }];
  }
  /** Forget versions older than the bar being heard (keeps the one that governs it). */
  prune(heardCycle: number) {
    while (this.versions.length > 1 && this.versions[1]!.from <= heardCycle) this.versions.shift();
  }
  get pending(): boolean {
    return this.versions.length > 1;
  }
}
