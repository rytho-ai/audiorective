// Console header chips: FX (beat effect) and PHONES (headphone cue). Each opens a small popover under the top bar. They sit in the
// layout's header slot, so other layouts do not carry them.
import type { App } from "../../core/app";
import { t } from "../../core/i18n";
import { Scope } from "../../core/scope";
import { h } from "../../ui/dom";
import { cmdBtn, lit, segmented } from "../../ui/widgets";
import { cell } from "@audiorective/core";

export function mountChips(scope: Scope, app: App, host: HTMLElement) {
  let open: "fx" | "phones" | null = null;
  const fxChip = h("button", { class: "chip", type: "button", "data-chip": "fx" }, "FX");
  const phChip = h("button", { class: "chip", type: "button", "data-chip": "phones" }, "PHONES");
  const pop = h("div", { class: "popover", hidden: true });
  host.append(h("div", { class: "chips" }, fxChip, phChip), pop);
  document.body.append(pop);
  scope.add(() => pop.remove());
  const toggle = (which: "fx" | "phones") => {
    open = open === which ? null : which;
    render();
  };
  scope.on(fxChip, "click", () => toggle("fx"));
  scope.on(phChip, "click", () => toggle("phones"));
  scope.on(window, "keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape" && open) toggle(open);
  });
  scope.on(window, "pointerdown", (e: PointerEvent) => {
    const el = e.target as Node;
    if (open && !pop.contains(el) && !host.contains(el)) {
      open = null;
      render();
    }
  });

  let ps = new Scope();
  scope.add(() => ps.dispose());
  function render() {
    ps.dispose();
    ps = new Scope();
    pop.hidden = open === null;
    lit(fxChip, open === "fx");
    lit(phChip, open === "phones");
    if (!open) return;
    pop.dataset.which = open;
    pop.replaceChildren();
    const r = host.getBoundingClientRect();
    pop.style.left = `${Math.min(window.innerWidth - 330, r.left)}px`;
    pop.style.top = `${r.bottom + 4}px`;
    if (open === "fx") fxBody(pop, ps);
    else phonesBody(pop, ps);
  }

  function fxBody(el: HTMLElement, s: Scope) {
    const fx = app.engine.fx;
    const st = fx.state;
    const kinds = cell<string>(st.kind);
    const beats = cell<number>(st.beats);
    const kindSeg = segmented(
      s,
      t("fx.kind"),
      [
        { value: "echo", label: "Echo" },
        { value: "reverb", label: "Reverb" },
        { value: "sweep", label: "Sweep" },
      ],
      kinds,
    );
    kinds.subscribe(
      (v) => {
        st.kind = v as typeof st.kind;
        app.refreshFx();
      },
      { immediate: false },
    );
    const beatSeg = segmented(
      s,
      t("fx.beats"),
      [0.25, 0.5, 1, 2, 4].map((n) => ({ value: n, label: n === 0.25 ? "¼" : n === 0.5 ? "½" : String(n) })),
      beats,
    );
    beats.subscribe(
      (v) => {
        st.beats = v;
        app.refreshFx();
      },
      { immediate: false },
    );
    const wet = h("input", { type: "range", min: 0, max: 100, value: Math.round(st.wet * 100), "aria-label": t("fx.mix"), "data-role": "fx-mix" });
    wet.addEventListener("input", () => {
      st.wet = wet.valueAsNumber / 100;
      app.refreshFx();
    });
    const targets = (["A", "B", "M"] as const).map((x) => {
      const b = h("button", { class: "btn", type: "button", "data-target": x }, x === "M" ? "MASTER" : `DECK ${x}`);
      lit(b, st.target.has(x));
      b.addEventListener("click", () => {
        if (st.target.has(x)) st.target.delete(x);
        else st.target.add(x);
        lit(b, st.target.has(x));
        app.refreshFx();
      });
      return b;
    });
    const on = cmdBtn(app, "fx.toggle", t("fx.onoff"), { class: "wide" });
    const tick = () => {
      lit(on, st.on);
      const timer = window.setInterval(() => lit(on, st.on), 100);
      s.add(() => clearInterval(timer));
    };
    tick();
    el.append(
      h("div", { class: "pop-title" }, t("fx.title")),
      h("div", { class: "pop-row" }, h("span", {}, t("fx.kind")), kindSeg),
      h("div", { class: "pop-row" }, h("span", {}, t("fx.beats")), beatSeg),
      h("div", { class: "pop-row" }, h("span", {}, t("fx.mix")), wet),
      h("div", { class: "pop-row" }, h("span", {}, t("fx.target")), h("div", { class: "pop-btns" }, ...targets)),
      h("div", { class: "pop-row" }, on),
      h("p", { class: "pop-note" }, t("fx.note", { bpm: app.masterBpm().toFixed(1) })),
    );
  }

  function phonesBody(el: HTMLElement, s: Scope) {
    const ph = app.engine.phones;
    const mix = h("input", {
      type: "range",
      min: 0,
      max: 100,
      value: Math.round(ph.mix * 100),
      "aria-label": t("phones.mix"),
      "data-role": "phones-mix",
    });
    mix.addEventListener("input", () => {
      ph.mix = mix.valueAsNumber / 100;
      ph.applyMix();
    });
    const level = h("input", {
      type: "range",
      min: 0,
      max: 100,
      value: Math.round(ph.nodes.cueLevel.gain.value * 100),
      "aria-label": t("phones.level"),
      "data-role": "phones-level",
    });
    level.addEventListener("input", () => ph.nodes.cueLevel.gain.setTargetAtTime(level.valueAsNumber / 100, app.ctx.currentTime, 0.01));
    const decks = app.decks.map((c) => {
      const b = cmdBtn(app, `deck.${c.id}.phones`, `CUE ${c.id}`, { class: "wide", title: t("cmd.phones", { deck: c.id }) });
      return b;
    });
    const status = h("p", { class: "pop-note", "data-role": "phones-status" });
    const timer = window.setInterval(() => {
      status.textContent = t(ph.statusKey, ph.statusParams);
      for (const [i, c] of app.decks.entries()) lit(decks[i]!, c.strip.params.cue.value);
    }, 150);
    s.add(() => clearInterval(timer));
    status.textContent = t(ph.statusKey, ph.statusParams);
    el.append(
      h("div", { class: "pop-title" }, t("phones.title")),
      h("div", { class: "pop-row" }, h("span", {}, t("phones.cueDecks")), h("div", { class: "pop-btns" }, ...decks)),
      h("div", { class: "pop-row" }, h("span", {}, t("phones.mix")), mix),
      h("div", { class: "pop-row" }, h("span", {}, t("phones.level")), level),
      h("p", { class: "pop-note" }, t("settings.audio.phones.where")),
      status,
    );
  }
}
