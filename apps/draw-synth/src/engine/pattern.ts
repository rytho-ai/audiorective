// The 16-step pattern and its bar-line commit, as plain data: what the ring shows is `pending` (the edit) next to `heard` (what plays).
// An edit changes `pending` at once; it is heard from the next bar line. While the bar line is already scheduled but has not started,
// an edit still lands on it: `press` then also changes `heard` and says which step the engine must re-issue.
export const STEPS = 16;
export const SLOTS = 7; // 0 = off, 1..6 = C D E G A Ċ

export class Pattern {
  pending: number[] = Array(STEPS).fill(0);
  heard: number[] = Array(STEPS).fill(0);

  /** A tap on a step: primary cycles the note forward, secondary clears it. Returns the new slot. */
  next(step: number, secondary: boolean): number {
    return secondary ? 0 : (this.pending[step]! + 1) % SLOTS;
  }
  /**
   * Set a step. `commit`: nothing is sounding (stopped), or the next bar line is scheduled but not started, so the edit is heard from there
   * (the caller re-issues that step's note). Returns whether `heard` changed.
   */
  set(step: number, slot: number, commit: boolean): boolean {
    this.pending[step] = slot;
    if (!commit || this.heard[step] === slot) return false;
    this.heard[step] = slot;
    return true;
  }
  /** The bar line: pending edits become heard. */
  latch(): void {
    this.heard = [...this.pending];
  }
  /** Stopped: what is pending is what will play. */
  settle(): void {
    this.heard = [...this.pending];
  }
}
