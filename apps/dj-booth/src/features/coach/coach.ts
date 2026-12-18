// coach.ts: the steps of a transition and the card that shows them. `plan()` reads the app and returns one step; `installCoach` draws it.
import type { App } from "../../core/app";
import { defineSetting } from "../../core/settings";
import { t } from "../../core/i18n";
import { motionMs } from "../../core/motion";
import { h } from "../../ui/dom";
import type { DeckCtl } from "../../state/deckctl";
import { keyLabel, keyOf } from "../input/keymap";
import { controllerFor } from "../simple/controller";

export const coachEnabled = defineSetting("coach.enabled", true);
const collapsed = defineSetting("coach.collapsed", false);
/** hidden for this session only (not saved); turning the setting off and on again brings the card back */
let dismissed = false;

type Side = "A" | "B";
interface Step {
  id: string;
  /** i18n key and params; `cmd` / `cmd2` name the commands whose keys fill {key} / {key2} */
  key: string;
  cmd?: string;
  cmd2?: string;
  params?: Record<string, string | number>;
  /** a waiting step shows a line under the text: progress 0..1 and a label */
  wait?: { fraction: number; label: string };
}

const other = (s: Side): Side => (s === "A" ? "B" : "A");

/** where the crossfader journey stands: the end it last sat on, whether it has left that end, and the deck a finished move faded out */
class Journey {
  lastEnd: Side | null = null;
  travelled = false;
  arrived: Side | null = null;
  spent: Partial<Record<Side, string>> = {};
  update(app: App) {
    const pos = app.engine.xf.pos;
    const end: Side | null = pos <= 0.02 ? "A" : pos >= 0.98 ? "B" : null;
    if (end) {
      if (end !== this.lastEnd) {
        // a move from the far end, or (first move of the session) from the middle while the other deck still plays, faded that deck out
        const from: Side | null =
          this.lastEnd && this.travelled ? this.lastEnd : !this.lastEnd && app[other(end)].deck.cells.playing.value ? other(end) : null;
        if (from) {
          this.arrived = from;
          const id = app[from].track.value?.id;
          if (id) this.spent[from] = id;
        }
        this.lastEnd = end;
        this.travelled = false;
      }
    } else if (this.lastEnd) {
      const away = Math.abs(pos - (this.lastEnd === "A" ? 0 : 1));
      if (away > 0.1) this.travelled = true;
      if (this.arrived && away > 0.1) this.arrived = null;
    }
    if (this.arrived && !app[this.arrived].deck.cells.playing.value) this.arrived = null;
  }
}

export function plan(app: App, j: Journey): Step {
  const sx = controllerFor(app);
  const pos = app.engine.xf.pos;
  const playing = (c: DeckCtl) => c.deck.cells.playing.value;
  const atEnd: Side | null = pos <= 0.02 ? "A" : pos >= 0.98 ? "B" : null;

  // the deck on air: the end the crossfader sits at, else the end it came from, else the one that is playing, else the master
  const out: Side = atEnd ?? j.lastEnd ?? (playing(app.B) && !playing(app.A) ? "B" : (app.masterDeck()?.id ?? "A"));
  const O = app[out];
  const inn = other(out);
  const I = app[inn];
  const p = inn === "B" ? pos : 1 - pos;
  const base = { out, in: inn };
  // A shortcut can only load the selected library entry. Avoid suggesting the on-air track again.
  const load = (deck: Side, id: "loadOut" | "pick" | "failed"): Step => {
    const selected = app.selected.value;
    const needAnother = deck === inn && selected === O.track.value?.id;
    if (!selected || needAnother) {
      const more = app.library.value.length > (needAnother ? 1 : 0);
      return { id, key: more ? "coach.step.select" : "coach.step.import", params: { deck } };
    }
    return { id, key: "coach.step." + id, cmd: "library.loadSelected." + deck, params: base };
  };

  if (j.arrived) return { id: "done", key: "coach.step.done", cmd: `deck.${j.arrived}.play`, params: { out: j.arrived } };
  if (!O.track.value) return load(out, "loadOut");
  if (!playing(O)) return { id: "playOut", key: "coach.step.playOut", cmd: `deck.${out}.play`, params: base };
  if (!I.track.value || j.spent[inn] === I.track.value.id) return load(inn, "pick");
  const a = I.analysis.value;
  if (a.kind === "failed") return load(inn, "failed");
  if (!I.baseGrid.value) {
    const f = a.kind === "running" ? a.fraction : 0;
    return {
      id: "analysing",
      key: "coach.step.analysing",
      params: base,
      wait: { fraction: f, label: t("coach.step.analysing.pct", { pct: Math.round(f * 100) }) },
    };
  }
  if (!I.sync.value) return { id: "sync", key: "coach.step.sync", cmd: `deck.${inn}.sync`, params: base };
  if (!playing(I)) {
    if (p > 0.12) {
      return { id: "side", key: "coach.step.side", cmd: out === "A" ? "xfader.nudge.left" : "xfader.nudge.right", params: base };
    }
    return { id: "start", key: "coach.step.start", cmd: `deck.${inn}.play`, params: base };
  }
  // both are playing
  const slide = inn === "B" ? "xfader.nudge.right" : "xfader.nudge.left";
  const bars = sx.barsLeft();
  const blending = !!sx.blend;
  if (p <= 0.1 && !blending) return { id: "blend", key: "coach.step.blend", cmd: "simple.blend", cmd2: slide, params: base };
  const swapped = sx.bassOn() === inn;
  if (!swapped && p >= 0.5)
    return {
      id: "swap",
      key: "coach.step.swap",
      cmd: "simple.swapBass",
      params: base,
      wait: blending ? { fraction: p, label: t("coach.step.swap.bars", { n: bars }) } : undefined,
    };
  if (swapped && p >= 0.5)
    return {
      id: "finish",
      key: "coach.step.finish",
      params: base,
      wait: blending ? { fraction: p, label: t("coach.step.blending.bars", { n: bars }) } : undefined,
    };
  if (blending)
    return { id: "blending", key: "coach.step.blending", params: base, wait: { fraction: p, label: t("coach.step.blending.bars", { n: bars }) } };
  return { id: "slide", key: "coach.step.slide", cmd: slide, params: base, wait: { fraction: p, label: `${Math.round(p * 100)}%` } };
}

/** the text with its {key} / {key2} slots filled by key caps (a command with no key shows "no key") */
function renderText(app: App, s: Step): Node[] {
  const cap = (cmd?: string) => {
    const k = cmd ? keyOf(app, cmd) : null;
    return h("kbd", { class: "coach-cap", "data-cmd-key": cmd ?? "" }, k ? keyLabel(k) : t("coach.key.none"));
  };
  const text = t(s.key, { ...s.params, key: "\u0001", key2: "\u0002" });
  return text
    .split(/([\u0001\u0002])/)
    .map((part) => (part === "\u0001" ? cap(s.cmd) : part === "\u0002" ? cap(s.cmd2) : document.createTextNode(part)));
}

export function installCoach(app: App): () => void {
  const j = new Journey();
  const title = h("span", { class: "coach-title" }, t("coach.title"));
  const fold = h("button", { class: "coach-btn", type: "button", "data-role": "coach-collapse" }, "–");
  const close = h("button", { class: "coach-btn", type: "button", "data-role": "coach-dismiss" }, "×");
  const dot = h("button", { class: "coach-dot", type: "button", "data-role": "coach-expand" });
  const text = h("div", { class: "coach-text", role: "status", "aria-live": "polite" });
  const fill = h("div", { class: "coach-fill" });
  const label = h("span");
  const wait = h("div", { class: "coach-wait" }, h("div", { class: "coach-bar" }, fill), label);
  const card = h("aside", { class: "coach", "data-role": "coach" }, h("div", { class: "coach-head" }, title, fold, close), text, wait, dot);
  document.body.append(card);

  fold.addEventListener("click", () => (collapsed.value = true));
  dot.addEventListener("click", () => (collapsed.value = false));
  close.addEventListener("click", () => {
    dismissed = true;
  });
  let enabledBefore = coachEnabled.value;
  let sig = "";
  const draw = () => {
    if (coachEnabled.value && !enabledBefore) dismissed = false;
    enabledBefore = coachEnabled.value;
    const show = coachEnabled.value && !dismissed && app.route.value === "perform";
    card.hidden = !show;
    document.body.toggleAttribute("data-coach", show && !collapsed.value);
    if (!show) return;
    j.update(app);
    const step = plan(app, j);
    const keys = [step.cmd, step.cmd2].map((c) => (c ? keyOf(app, c) : "")).join("|");
    const next = [step.id, step.key, JSON.stringify(step.params), keys, app.settings.lang.value].join("~");
    if (next !== sig) {
      const first = sig === "";
      sig = next;
      // crossfade: the old text stays as a ghost that fades out while the new text fades in
      const ms = motionMs("--dur-text");
      if (!first && ms && !card.hidden && card.dataset.collapsed !== "true") {
        const ghost = text.cloneNode(true) as HTMLElement;
        ghost.removeAttribute("role");
        ghost.removeAttribute("aria-live");
        ghost.setAttribute("aria-hidden", "true");
        ghost.classList.add("coach-ghost");
        Object.assign(ghost.style, { top: `${text.offsetTop}px`, left: `${text.offsetLeft}px`, width: `${text.offsetWidth}px` });
        card.append(ghost);
        const out = ghost.animate({ opacity: [1, 0] }, { duration: ms, easing: "ease-in" });
        out.onfinish = () => ghost.remove();
        text.animate({ opacity: [0, 1], transform: ["translateY(3px)", "none"] }, { duration: ms, easing: "cubic-bezier(0.2, 0, 0, 1)" });
      }
      text.replaceChildren(...renderText(app, step));
      const stage = ["loadOut", "playOut"].includes(step.id)
        ? 1
        : ["pick", "failed", "analysing"].includes(step.id)
          ? 2
          : ["sync", "side", "start"].includes(step.id)
            ? 3
            : 4;
      title.textContent = t("coach.title") + " · " + stage + " / 4";
      fold.title = fold.ariaLabel = t("coach.collapse");
      close.title = close.ariaLabel = t("coach.dismiss");
      dot.title = dot.ariaLabel = t("coach.expand");
      card.dataset.step = step.id;
    }
    card.dataset.collapsed = String(collapsed.value);
    wait.hidden = !step.wait;
    if (step.wait) {
      fill.style.width = `${Math.round(step.wait.fraction * 100)}%`;
      if (label.textContent !== step.wait.label) label.textContent = step.wait.label;
    }
  };
  const stop = app.onFrame(draw);
  return () => {
    stop();
    document.body.removeAttribute("data-coach");
    card.remove();
  };
}
