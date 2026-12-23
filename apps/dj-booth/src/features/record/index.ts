// Mix recorder: a REC control in the top bar on every screen (and the `mix.record` command, key 5) that records the master to a WAV
// file; after Stop the same place offers the file. Files: recorder.ts (capture and WAV), record.css, strings.ts.
import "./record.css";
import type { App } from "../../core/app";
import type { Feature } from "../../core/features";
import { t } from "../../core/i18n";
import { Scope } from "../../core/scope";
import { h, setAttr, setText } from "../../ui/dom";
import { MixRecorder } from "./recorder";
import { strings } from "@audiorective/i18n/dj-booth/record";

const recorders = new WeakMap<App, MixRecorder>();
const recorderOf = (app: App) => {
  let r = recorders.get(app);
  if (!r) recorders.set(app, (r = new MixRecorder(app)));
  return r;
};

const clock = (s: number) => {
  const total = Math.floor(s);
  const hh = Math.floor(total / 3600);
  const mm = String(Math.floor((total % 3600) / 60)).padStart(2, "0");
  const ss = String(total % 60).padStart(2, "0");
  return hh ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
};
const megabytes = (b: number) => `${Math.max(1, Math.round(b / 1048576))} MB`;

export const feature: Feature = {
  strings,
  commands: (app) => [
    {
      id: "mix.record",
      group: "mixer",
      label: "cmd.record",
      run: () => recorderOf(app).toggle(),
      state: () => {
        const r = recorderOf(app);
        const last = r.last.value;
        return {
          recording: r.recording.value,
          seconds: +r.seconds.value.toFixed(1),
          lastTake: last && { seconds: +last.seconds.toFixed(1), bytes: last.bytes, name: last.name },
        };
      },
    },
  ],
  indicators: [
    {
      id: "record",
      order: 10,
      mount(root, app) {
        const scope = new Scope();
        const r = recorderOf(app);
        const dot = h("span", { class: "rec-dot", "aria-hidden": "true" });
        const label = h("span", { class: "rec-label" });
        const btn = h("button", { class: "btn rec-btn", type: "button", "data-cmd": "mix.record" }, dot, label);
        const save = h("a", { class: "btn rec-save", hidden: true });
        root.append(btn, save);
        scope.on(btn, "click", () => app.commands.run("mix.record"));
        const paint = () => {
          const on = r.recording.value;
          btn.dataset.on = String(on);
          setText(label, on ? clock(r.seconds.value) : t("rec.idle"));
          setAttr(btn, "aria-label", on ? t("rec.stopAria", { time: clock(r.seconds.value) }) : t("rec.startAria"));
          setAttr(btn, "title", on ? t("rec.stopAria", { time: clock(r.seconds.value) }) : t("rec.startAria"));
          const last = r.last.value;
          save.hidden = on || !last;
          if (last && !on) {
            save.href = last.url;
            save.download = last.name;
            setText(save, t("rec.save", { time: clock(last.seconds), size: megabytes(last.bytes) }));
            setAttr(save, "title", last.name);
          }
        };
        scope.sub(r.recording, paint);
        scope.sub(r.seconds, paint, false);
        scope.sub(r.last, paint, false);
        // closing the page ends a running take without a file: ask first
        scope.on(window, "beforeunload", (e) => {
          if (r.recording.value) e.preventDefault();
        });
        return () => scope.dispose();
      },
    },
  ],
};
