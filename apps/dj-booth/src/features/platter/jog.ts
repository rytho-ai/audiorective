// Jog: drag on a platter. Playing: the drag speed becomes a momentary rate bend (`DeckCtl.nudge`), released on pointer up. Paused: the
// drag is a scratch. One platter turn = 1.8 s (33 1/3 rpm) of track; the hand sets a target position, and each frame the deck is
// scrubbed (`LivePlayer.scrub`) at the rate that closes the gap, so the sound follows the hand forwards, backwards and falls silent
// when the hand stops.
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import type { Scope } from "../../core/scope";
import type { DeckCtl } from "../../state/deckctl";
import { slip, vinyl } from "./state";

/** seconds of track per full platter turn at 33 1/3 rpm */
export const SEC_PER_TURN = 1.8;
/** degrees per second the platter turns at rate 1 */
export const NATURAL_DEG_PER_SEC = 360 / SEC_PER_TURN;
const BEND_VINYL = 0.5;
const BEND_RIM = 0.08;

/** seconds the scrub takes to catch up with the hand: shorter is tighter, longer is smoother */
const SCRUB_LAG = 0.05;
const SCRUB_MAX_RATE = 8;
let scrubNoteShown = false;

export interface Jog {
  /** frame callback: turns pointer movement into a bend */
  frame(): void;
  /** true while a paused scrub is under the pointer (the layout shows "SCRUB") */
  readonly scrubbing: boolean;
  readonly grabbed: boolean;
}

export function attachJog(scope: Scope, app: App, ctl: DeckCtl, el: HTMLElement): Jog {
  let grab: {
    id: number;
    last: number;
    pending: number;
    omega: number;
    at: number;
    origin: number;
    target: number;
    wasPlaying: boolean;
    t0: number;
  } | null = null;
  let scrubbing = false;
  const angleOf = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  };
  const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
  const inside = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    return Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) <= r.width * 0.495;
  };
  scope.on(el, "pointerdown", (e: PointerEvent) => {
    if (e.button !== 0 || !inside(e)) return;
    if (!ctl.track.value) return app.notify("platter.noTrackJog", { deck: ctl.id });
    const wasPlaying = ctl.deck.cells.playing.value;
    grab = {
      id: e.pointerId,
      last: angleOf(e),
      pending: 0,
      omega: 0,
      at: performance.now(),
      origin: ctl.deck.positionAt(),
      target: ctl.deck.positionAt(),
      wasPlaying,
      t0: ctl.deck.context.currentTime,
    };
    el.setPointerCapture(e.pointerId);
    if (!wasPlaying) {
      if (!vinyl.value) app.notify("platter.scrubOff");
      else {
        scrubbing = true;
        ctl.deck.scrub(0);
        if (!scrubNoteShown) {
          scrubNoteShown = true;
          app.notify("platter.scrubNote", undefined, "info");
        }
      }
    }
  });
  scope.on(el, "pointermove", (e: PointerEvent) => {
    if (!grab || e.pointerId !== grab.id) return;
    const a = angleOf(e);
    const d = wrap(a - grab.last);
    grab.last = a;
    if (ctl.deck.cells.playing.value) grab.pending += d;
    else if (scrubbing) grab.target = Math.min(ctl.deck.duration, Math.max(0, grab.target + (d / 360) * SEC_PER_TURN));
  });
  const release = () => {
    if (!grab) return;
    const g = grab;
    grab = null;
    ctl.nudge(0);
    if (scrubbing && !ctl.deck.cells.playing.value) {
      ctl.deck.scrub(null);
      ctl.deck.seek(slip.value ? g.origin : g.target);
    }
    scrubbing = false;
  };
  scope.on(el, "pointerup", release);
  scope.on(el, "pointercancel", release);
  scope.on(el, "lostpointercapture", release);
  scope.add(() => ctl.nudge(0));
  return {
    frame() {
      if (!grab) return;
      const now = performance.now();
      const dt = Math.max(1, now - grab.at) / 1000;
      grab.at = now;
      const playing = ctl.deck.cells.playing.value;
      if (!playing) {
        grab.pending = 0;
        if (scrubbing && !ctl.deck.cells.stretchReady.value)
          ctl.deck.seek(grab.target); // the scratch engine is still loading: move silently
        else if (scrubbing) {
          const rate = (grab.target - ctl.deck.positionAt()) / SCRUB_LAG;
          ctl.deck.scrub(Math.max(-SCRUB_MAX_RATE, Math.min(SCRUB_MAX_RATE, rate)));
        }
        return;
      }
      // a playing deck: smoothed drag speed relative to the natural platter speed becomes the bend
      const omega = grab.pending / dt;
      grab.pending = 0;
      grab.omega = grab.omega * 0.7 + omega * 0.3;
      const max = vinyl.value ? BEND_VINYL : BEND_RIM;
      ctl.nudge(Math.max(-max, Math.min(max, grab.omega / NATURAL_DEG_PER_SEC)));
    },
    get scrubbing() {
      return scrubbing;
    },
    get grabbed() {
      return grab !== null;
    },
  };
}

/** the label a deck shows in the middle of its platter */
export function platterState(ctl: DeckCtl, jog: Jog): string {
  if (!ctl.track.value) return t("platter.state.empty");
  if (jog.scrubbing) return t("platter.scrubSilent");
  return ctl.deck.cells.playing.value ? t("platter.state.playing") : t("platter.state.stopped");
}
