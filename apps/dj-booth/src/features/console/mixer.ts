// Console mixer row: per-deck TRIM / HI / MID / LOW / FILTER knobs, the two channel faders with level bars, and the crossfader.
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import type { Scope } from "../../core/scope";
import type { DeckCtl } from "../../state/deckctl";
import { channelKnob, type ChannelKnob } from "../../ui/channel";
import { h } from "../../ui/dom";
import { levelBar } from "../../ui/widgets";

/** channel fader taper: 0..1 -> linear gain; 1 is unity, 0.5 is -20 dB, 0 is silent */
export const faderGain = (n: number) => (n <= 0.001 ? 0 : 10 ** ((n - 1) * 2));
const faderPos = (g: number) => (g <= 0 ? 0 : 1 + Math.log10(g) / 2);

export function mountMixerRow(scope: Scope, app: App) {
  const knobs = (ctl: DeckCtl, order: ChannelKnob[]) => {
    const col = h("div", { class: "knob-row", "data-deck": ctl.id });
    const refreshers: (() => void)[] = [];
    for (const k of order) {
      const knob = channelKnob(scope, ctl, k);
      knob.el.dataset.accent = ctl.id.toLowerCase();
      knob.el.dataset.knob = k;
      col.append(knob.el);
      refreshers.push(knob.refresh);
    }
    scope.add(app.onFrame(() => refreshers.forEach((r) => r())));
    return col;
  };
  const fader = (ctl: DeckCtl) => {
    const input = h("input", {
      class: "chan-fader",
      type: "range",
      min: 0,
      max: 100,
      step: 0.5,
      value: 100,
      "aria-label": t("mixer.fader", { deck: ctl.id }),
      "data-deck": ctl.id,
      "data-role": "fader",
    });
    input.style.accentColor = "var(--deck-" + ctl.id.toLowerCase() + ")";
    scope.on(input, "input", () => (ctl.strip.channel.params.gain.value = faderGain(input.valueAsNumber / 100)));
    scope.on(input, "dblclick", () => {
      input.value = "100";
      ctl.strip.channel.params.gain.value = 1;
    });
    const meter = levelBar(14, false);
    meter.el.classList.add("flat");
    meter.el.dataset.role = "meter";
    meter.el.dataset.deck = ctl.id;
    scope.add(
      app.onFrame(() => {
        meter.set(ctl.strip.channel.cells.level.value);
        const v = faderPos(ctl.strip.channel.params.gain.value) * 100;
        if (!input.matches(":active") && Math.abs(input.valueAsNumber - v) > 0.6) input.value = String(v);
      }),
    );
    return h("div", { class: "chan", "data-deck": ctl.id }, input, meter.el);
  };
  const xf = h("input", {
    class: "crossfader",
    type: "range",
    min: 0,
    max: 100,
    step: 0.5,
    value: 50,
    "aria-label": t("mixer.crossfader"),
    "data-role": "crossfader",
  });
  scope.on(xf, "input", () => {
    app.engine.xf.pos = xf.valueAsNumber / 100;
    app.engine.applyCrossfade();
  });
  scope.on(xf, "dblclick", () => app.commands.run("xfader.nudge.center"));
  scope.add(
    app.onFrame(() => {
      const v = app.engine.xf.pos * 100;
      if (!xf.matches(":active") && Math.abs(xf.valueAsNumber - v) > 0.6) xf.value = String(v);
    }),
  );
  return h(
    "section",
    { class: "mixer", "aria-label": t("mixer.title") },
    knobs(app.A, ["trim", "high", "mid", "low", "filter"]),
    h("div", { class: "mixer-mid" }, h("div", { class: "faders" }, fader(app.A), fader(app.B)), xf),
    knobs(app.B, ["filter", "low", "mid", "high", "trim"]),
  );
}
