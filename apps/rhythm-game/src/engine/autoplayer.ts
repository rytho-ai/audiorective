// The automated player: sends real KeyboardEvents (window listener, same path as a keyboard) at the heard time of every
// chart note of the active layout, plus an optional shift. Shared by the ?probe helpers and the ?mcp tools.
// Events are created and dispatched at a target performance.now() (spun to), so their own timeStamp is the press time.
import type { GameEngine } from "./engine";
import { SPB } from "./song";
import type { Shell, DrumNote, HighwayNote } from "../shell";

export type PlayerOpts = { shiftMs?: number; skipHoldTail?: string | number; singleKeyBig?: string | number };
type Ev = { at: number; type: "keydown" | "keyup"; code: string; key: string };
type Plan = { id: string; evs: Ev[] };

export function createAutoPlayer(engine: GameEngine, shell: Shell) {
  const fire = (type: "keydown" | "keyup", code: string) =>
    window.dispatchEvent(new KeyboardEvent(type, { code, key: code.slice(3).toLowerCase(), bubbles: true, cancelable: true }));
  const hc0 = () => engine.heardContextTime(0);
  /** performance.now() time at which the listener hears song time t */
  const perfOf = (songSeconds: number) => (engine.clock.timeline.beatToTime(songSeconds / SPB) - hc0()) * 1000;

  let timer: ReturnType<typeof setInterval> | null = null;
  const sent = new Set<string>();
  const log: { id: string; at: number; fired: number; type: string; code: string }[] = [];
  let enabled = false;

  function eventsFor(layout: "drum" | "highway", o: PlayerOpts): Plan[] {
    const shift = (o.shiftMs ?? 0) / 1000;
    const out: Plan[] = [];
    let alt = 0;
    if (layout === "drum") {
      for (const n of engine.charts.drum as DrumNote[]) {
        const keys = n.type === "centre" ? ["KeyF", "KeyJ"] : ["KeyD", "KeyK"];
        const single = String(o.singleKeyBig) === String(n.id);
        const use = n.big && !single ? keys : [keys[alt++ % 2]];
        out.push({ id: `d${n.id}`, evs: use.map((code) => ({ at: n.time + shift, type: "keydown", code, key: code })) });
        out[out.length - 1].evs.push(...use.map((code) => ({ at: n.time + shift + 0.05, type: "keyup" as const, code, key: code })));
      }
    } else {
      const codes = ["KeyD", "KeyF", "KeyJ", "KeyK", "KeyL"];
      for (const n of engine.charts.highway as HighwayNote[]) {
        const code = codes[n.lane];
        const evs: Ev[] = [{ at: n.time + shift, type: "keydown", code, key: code }];
        const rel = n.duration && String(o.skipHoldTail) === String(n.id) ? n.duration * 0.4 : (n.duration ?? 0.05);
        evs.push({ at: n.time + shift + rel, type: "keyup", code, key: code });
        out.push({ id: `h${n.id}`, evs });
      }
    }
    return out;
  }

  /** follows the active layout, presses at the heard time of each chart note (+ shift) */
  function start(o: PlayerOpts = {}) {
    stop();
    enabled = true;
    sent.clear();
    log.length = 0;
    const plans = { drum: eventsFor("drum", o), highway: eventsFor("highway", o) };
    const sig = (id: string, i: number) => `${id}#${i}`;
    timer = setInterval(() => {
      if (!enabled || engine.phase !== "playing") return;
      const layout = shell.getState().layout;
      const nowP = performance.now();
      for (const plan of plans[layout]) {
        plan.evs.forEach((ev, i) => {
          const key = sig(plan.id, i);
          if (sent.has(key)) return;
          const target = perfOf(ev.at);
          if (target > nowP + 35) return;
          if (target < nowP - 100) return sent.add(key); // far past (after a pause): leave it
          sent.add(key);
          setTimeout(
            () => {
              while (performance.now() < target);
              if (engine.phase !== "playing" || shell.getState().layout !== layout) {
                sent.delete(key); // the world changed under us: try again if it still applies
                return;
              }
              const before = performance.now();
              fire(ev.type, ev.code);
              log.push({ id: plan.id, at: target, fired: before, type: ev.type, code: ev.code });
            },
            Math.max(0, target - performance.now() - 25),
          );
        });
      }
    }, 8);
  }
  function stop() {
    enabled = false;
    if (timer) clearInterval(timer);
    timer = null;
  }
  engine.on("ended", stop);
  engine.on("start", () => sent.clear());

  return {
    start,
    stop,
    fire,
    log,
    get running() {
      return enabled;
    },
  };
}
export type AutoPlayer = ReturnType<typeof createAutoPlayer>;
