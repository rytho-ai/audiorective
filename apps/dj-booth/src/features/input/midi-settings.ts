// Settings → MIDI: devices (connect, hot-plug list, use / ignore), mapping (preset, count, Learn, clear), the control cards and the monitor.
import type { SettingsSection } from "../../core/features";
import { t } from "../../core/i18n";
import { Scope } from "../../core/scope";
import { h } from "../../ui/dom";
import { buttonRow, group, infoRow, segRow } from "../../ui/rows";
import { CONTROLS, type ControlGroup } from "./midi-controls";
import { activeMap, ignoredSetting, mineSetting, sourceText, useSetting } from "./midi-map";
import { midi, type LogEntry } from "./midi";

/** a monitor line's text in the current language */
export function didText(d: LogEntry["did"]): string {
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(d.params ?? {})) params[k] = typeof v === "string" && /^midi\.(need|got)\./.test(v) ? t(v) : v;
  if (d.ctl) {
    const c = CONTROLS.find((x) => x.id === d.ctl)!;
    params.control = `${t(`midi.group.${c.group}`)} · ${t(c.label)}`;
  }
  return t(d.key, params);
}

export const midiSections: SettingsSection[] = [
  {
    id: "midi.devices",
    tab: "midi",
    order: 10,
    mount(el) {
      const scope = new Scope();
      const render = () => {
        el.replaceChildren();
        const status = midi.status.value;
        const on = status === "on";
        const rows = [
          buttonRow({
            id: "midiConnect",
            label: t("midi.connect.label"),
            desc: status === "error" ? t("midi.state.error", { reason: midi.error.value }) : t(`midi.state.${status}`),
            button: on ? t("midi.turnOff") : t("midi.connect"),
            onClick: () => (on ? midi.disconnect() : void midi.connect()),
          }),
        ];
        if (on && !midi.devices.value.length)
          rows.push(infoRow({ id: "midiNone", label: t("midi.none.label"), desc: t("midi.none.desc"), value: "" }));
        for (const input of midi.devices.value) {
          const ignored = midi.isIgnored(input);
          const lights = midi.hasLights(input);
          const row = buttonRow({
            id: "midiDevice",
            label: input.name ?? input.id,
            desc: [input.manufacturer, ignored ? t("midi.dev.ignored") : lights ? t("midi.dev.inuseLights") : t("midi.dev.inuse")]
              .filter(Boolean)
              .join(" · "),
            button: ignored ? t("midi.dev.use") : t("midi.dev.ignore"),
            onClick: () => midi.toggleIgnored(input),
          });
          row.dataset.device = input.name ?? input.id;
          row.dataset.state = ignored ? "ignored" : "in-use";
          rows.push(row);
        }
        group(el, t("settings.midi.devices.title"), ...rows);
      };
      scope.sub(midi.status, render);
      scope.sub(midi.devices, render, false);
      scope.sub(midi.lightsOn, render, false);
      scope.sub(ignoredSetting, render, false);
      return () => scope.dispose();
    },
  },
  {
    id: "midi.mapping",
    tab: "midi",
    order: 20,
    mount(el) {
      const scope = new Scope();
      const count = infoRow({ id: "midiCount", label: t("midi.count.label"), desc: t("midi.count.desc"), value: "" });
      const learn = buttonRow({
        id: "midiLearn",
        label: t("midi.learn.label"),
        desc: t("midi.learn.desc"),
        button: t("midi.learn.start"),
        onClick: () => midi.setLearning(!midi.learning.value),
      });
      const learnBtn = learn.querySelector("button")!;
      group(
        el,
        t("settings.midi.mapping.title"),
        segRow(scope, {
          id: "midiPreset",
          label: t("midi.preset.label"),
          desc: t("midi.preset.desc"),
          options: [
            { value: "generic", label: t("midi.preset.generic") },
            { value: "mine", label: t("midi.preset.mine") },
          ],
          cell: useSetting,
        }),
        count,
        learn,
        buttonRow({
          id: "midiClear",
          label: t("midi.clear.label"),
          desc: t("midi.clear.desc"),
          button: t("midi.clear.button"),
          onClick: () => midi.clearAll(),
        }),
      );
      const refresh = () => {
        const n = Object.keys(activeMap()).length;
        (count as HTMLElement & { update?: (s: string) => void }).update?.(t("midi.count.value", { n, total: CONTROLS.length }));
      };
      scope.sub(useSetting, refresh);
      scope.sub(mineSetting, refresh, false);
      scope.sub(midi.learning, (on) => {
        learnBtn.textContent = on ? t("midi.learn.done") : t("midi.learn.start");
        learnBtn.classList.toggle("on", on);
      });
      // leaving the page ends Learn: a stray message must not rebind a control after the user looked away
      return () => {
        midi.setLearning(false);
        scope.dispose();
      };
    },
  },
  {
    id: "midi.controls",
    tab: "midi",
    order: 30,
    mount(el) {
      const scope = new Scope();
      el.classList.add("set-group", "midi-controls");
      const banner = h("div", { class: "midi-banner", role: "status" });
      const cols = h("div", { class: "midi-cols" });
      el.append(h("div", { class: "set-group-title" }, t("settings.midi.controls.title")), banner, cols);
      const render = () => {
        const learning = midi.learning.value;
        const target = midi.target.value;
        banner.dataset.learning = String(learning);
        banner.textContent = !learning ? t("midi.banner.idle") : target ? t("midi.banner.move") : t("midi.banner.pick");
        cols.replaceChildren();
        const map = activeMap();
        for (const g of ["A", "M", "B"] as ControlGroup[]) {
          const col = h("section", { class: "midi-col", "data-group": g, "aria-label": t(`midi.group.${g}`) }, h("h3", {}, t(`midi.group.${g}`)));
          for (const c of CONTROLS.filter((x) => x.group === g)) {
            const src = map[c.id];
            const wait = midi.waiting.value[c.id];
            const sub =
              target === c.id
                ? t("midi.card.move")
                : wait !== undefined
                  ? t("midi.card.takeover", { pct: Math.round(wait * 100) })
                  : src
                    ? sourceText(src)
                    : t("midi.card.notMapped");
            const b = h(
              "button",
              {
                class: "midi-card",
                type: "button",
                "data-control": c.id,
                "data-mapped": String(!!src),
                "data-state": target === c.id ? "target" : wait !== undefined ? "waiting" : undefined,
                disabled: !learning,
              },
              h("span", { class: "midi-card-name" }, t(c.label)),
              h("span", { class: "midi-card-sub" }, sub),
            );
            b.addEventListener("click", () => midi.pickTarget(c.id));
            col.append(b);
          }
          cols.append(col);
        }
      };
      scope.sub(midi.learning, render);
      scope.sub(midi.target, render, false);
      scope.sub(midi.waiting, render, false);
      scope.sub(useSetting, render, false);
      scope.sub(mineSetting, render, false);
      return () => scope.dispose();
    },
  },
  {
    id: "midi.monitor",
    tab: "midi",
    order: 40,
    mount(el) {
      const scope = new Scope();
      el.classList.add("set-group", "midi-monitor");
      const list = h("div", { class: "midi-log", role: "log", "aria-live": "off" });
      el.append(h("div", { class: "set-group-title" }, t("settings.midi.monitor.title")), list);
      scope.sub(midi.log, (entries) => {
        list.replaceChildren();
        if (!entries.length) list.append(h("p", { class: "set-empty" }, t("midi.monitor.empty")));
        for (const e of entries) {
          list.append(
            h(
              "div",
              { class: "midi-line", "data-kind": e.kind },
              h("span", { class: "midi-raw" }, e.count > 1 ? `${e.raw}  ×${e.count}` : e.raw),
              h("span", { class: "midi-did" }, didText(e.did)),
            ),
          );
        }
      });
      return () => scope.dispose();
    },
  },
  {
    id: "midi.handled",
    tab: "midi",
    order: 50,
    mount(el) {
      group(
        el,
        t("settings.midi.handled.title"),
        ...["fine", "jog", "takeover", "lights"].map((k) =>
          h("div", { class: "set-row midi-handled" }, h("span", { class: "row-desc" }, t(`midi.handled.${k}`))),
        ),
      );
      return () => {};
    },
  },
];
