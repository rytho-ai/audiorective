/**
 * Decides whether the machine gave each edit of a live recording a fair run, from the page's stops and the lost audio alone. Only then is its sound judged, so
 * a wrong sound in a fair run fails at once.
 */
import type { Dropout } from "./live-capture";

/**
 * The player's `playbackLead`: new audio starts this long after the player chooses the cut, so a longer stop of the page in between leaves a gap. Written
 * out, because a player that lost its lead must not get a smaller limit here.
 */
export const LEAD_MS = 40;
/** The same for the player's `chainLead`: how far ahead a change of a track's devices places its crossfade. */
export const CHAIN_LEAD_MS = 25;
/** The player's clock tick: work left to the next tick starts up to this much later. */
export const TICK_MS = 25;
const RECORDINGS = 3;
const BEAT_MS = 4;

type Critical = { name: string; lead: number; from: number; to: number; longest: number };

/** Measures how long the page stops around each edit. It cannot tell a slow machine from slow code: code that always stops the page fails every recording. */
export class PageWatch {
  private beat = performance.now();
  private readonly edits: Critical[] = [];
  private readonly timer = setInterval(() => this.mark(), BEAT_MS);

  private mark() {
    const now = performance.now();
    for (const edit of this.edits) if (this.beat < edit.to && now > edit.from) edit.longest = Math.max(edit.longest, now - this.beat);
    this.beat = now;
  }

  /** Stops the page on purpose. Only a stop beyond this one counts. */
  hold(ms: number) {
    for (const end = performance.now() + ms; performance.now() < end; ) this.mark();
  }

  /** Runs an edit whose new audio has `lead` milliseconds to spare. Stops count until the next tick has used that lead. */
  async during(name: string, lead: number, edit: () => Promise<void> | void) {
    this.mark();
    const critical: Critical = { name, lead, from: this.beat, to: Infinity, longest: 0 };
    this.edits.push(critical);
    await edit();
    critical.to = performance.now() + TICK_MS + LEAD_MS;
  }

  /** The longest stop at the edit `name` that used up its lead. */
  stopAt(name: string): string | undefined {
    this.mark();
    const [worst] = this.edits.filter((edit) => edit.name === name && edit.longest > edit.lead).sort((a, b) => b.longest - a.longest);
    return worst && `the page stopped for ${worst.longest.toFixed(0)} ms, with ${worst.lead} ms to spare`;
  }

  close() {
    clearInterval(this.timer);
  }
}

/** `judged` has one entry for each span to judge, under the name its edit has in `during`, in context frames. */
export type Recorded<T> = { sound: T; dropouts: readonly Dropout[]; judged: ReadonlyArray<{ name: string; from: number; to: number }> };

/**
 * Calls `judge` with the edits that had a fair run, which throws when their sound is wrong. The other edits are printed and judged in a new recording, and
 * this throws when one of them never gets a fair run.
 */
export async function fairly<T>(
  title: string,
  {
    record,
    judge,
    release,
  }: {
    record: (watch: PageWatch) => Promise<Recorded<T>>;
    judge: (sound: T, edits: ReadonlySet<string>) => void;
    release: () => Promise<void>;
  },
): Promise<void> {
  const done = new Set<string>();
  const log: string[] = [];
  for (let attempt = 1; attempt <= RECORDINGS; attempt++) {
    const watch = new PageWatch();
    const fair = new Set<string>();
    let unfair = 0;
    try {
      const { sound, dropouts, judged } = await record(watch);
      for (const name of new Set(judged.map((span) => span.name))) {
        if (done.has(name)) continue;
        const lost = dropouts.filter((gap) => judged.some((span) => span.name === name && gap.startFrame < span.to && gap.endFrame > span.from));
        const stop = watch.stopAt(name);
        const reasons = [...(stop ? [stop] : []), ...lost.map((gap) => `${gap.endFrame - gap.startFrame} audio frames were lost`)];
        if (!reasons.length) {
          fair.add(name);
          continue;
        }
        unfair++;
        log.push(`recording ${attempt} of ${RECORDINGS}, "${name}": ${reasons.join("; ")}`);
        console.log(`[${title}] discarded ${log.at(-1)}`);
      }
      if (fair.size) judge(sound, fair);
    } finally {
      watch.close();
    }
    if (!unfair) return;
    for (const name of fair) done.add(name);
    await release();
  }
  throw new Error(`The machine was too slow to judge "${title}".\n${log.join("\n")}`);
}
