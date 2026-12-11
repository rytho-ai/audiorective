// Dev-only (?probe): an automated player that sends real KeyboardEvents, plus helpers for the P2 checks.
// Events are created and dispatched at a target performance.now() (spun to), so their own timeStamp is the press time;
// they go through the same window listener a keyboard uses.
import type { GameEngine } from "./engine/engine";
import type { Play } from "./engine/play";
import { SPB } from "./engine/song";
import type { Shell, DrumNote, HighwayNote } from "./shell";

type Opts = { shiftMs?: number; skipHoldTail?: string | number; singleKeyBig?: string | number };

export function installPlayProbe(engine: GameEngine, shell: Shell, play: Play) {
  const fire = (type: "keydown" | "keyup", code: string) =>
    window.dispatchEvent(new KeyboardEvent(type, { code, key: code.slice(3).toLowerCase(), bubbles: true, cancelable: true }));
  const hc0 = () => engine.heardContextTime(0);
  /** performance.now() time at which the listener hears song time t */
  const perfOf = (songSeconds: number) => (engine.clock.timeline.beatToTime(songSeconds / SPB) - hc0()) * 1000;

  type Ev = { at: number; type: "keydown" | "keyup"; code: string; key: string };
  let timer: ReturnType<typeof setInterval> | null = null;
  const sent = new Set<string>();
  const log: { id: string; at: number; fired: number; type: string; code: string }[] = [];
  let enabled = false;

  function eventsFor(layout: "drum" | "highway", o: Opts): { id: string; evs: Ev[] }[] {
    const shift = (o.shiftMs ?? 0) / 1000;
    const out: { id: string; evs: Ev[] }[] = [];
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

  /** the perfect player: follows the active layout, presses at the heard time of each chart note (+ shift) */
  function startPlayer(o: Opts = {}) {
    stopPlayer();
    enabled = true;
    sent.clear();
    log.length = 0;
    const layoutOfPlan = new Map<string, "drum" | "highway">();
    const plans: Record<string, ReturnType<typeof eventsFor>> = {
      drum: eventsFor("drum", o),
      highway: eventsFor("highway", o),
    };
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
          layoutOfPlan.set(key, layout);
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
            Math.max(0, target - performance.now() - 4),
          );
        });
      }
    }, 8);
  }
  function stopPlayer() {
    enabled = false;
    if (timer) clearInterval(timer);
    timer = null;
  }
  engine.on("ended", stopPlayer);

  const api = {
    fire,
    startPlayer,
    stopPlayer,
    play,
    playerLog: log,
    stats: () => play.stats(),
    /** auto-play across a script of {atSongSeconds, action} steps (pause/resume/restart/layout/theme) */
    async script(steps: { at: number; do: "pause" | "resume" | "restart" | "layout" | "theme"; arg?: string }[]) {
      const done: string[] = [];
      for (const st of steps) {
        if (st.do === "resume")
          await new Promise((r) => setTimeout(r, 400)); // real time: the song is frozen
        else while (engine.heardSongTime() < st.at || engine.phase === "idle") await new Promise((r) => setTimeout(r, 10));
        if (st.do === "pause") {
          engine.pause();
          shell.setPaused(true);
        } else if (st.do === "resume") {
          shell.setPaused(false);
          engine.resume();
        } else if (st.do === "restart") await engine.restart();
        else if (st.do === "layout") shell.setLayout(st.arg as "drum" | "highway");
        else if (st.do === "theme") shell.setTheme(st.arg as "night" | "paper");
        done.push(`${st.do}@${engine.heardSongTime().toFixed(2)}`);
      }
      return done;
    },
  };
  (window as unknown as { __p2: typeof api }).__p2 = api;
}
