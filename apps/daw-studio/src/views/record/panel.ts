import { effect } from "@audiorective/core";
import type { AudioClip } from "@audiorective/daw/project";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { getLiveKeyboard } from "../session/keyboard";
import { settings } from "../../settings";
import { locale, t } from "../../i18n";
import { recordCountIn, recordElapsed, recordLatencyMs, recordLoopTakes, recordNote, recordPhase, recordSource, setRecordLatencyMs } from "./state";
import { checkpointTitle, listCheckpoints, removeCheckpoint } from "./recovery";
import { confirmDialog, openModal, toast as ioToast } from "../../io/toast";
import { getBlobOpener } from "../../io/blob-opener";
import "./record.css";

/** Loop-recorded clips hold several passes back to back in one recording; the clip window is the active take. */
export function takeInfo(clip: AudioClip): { count: number; active: number; passSeconds: number } | null {
  const pass = clip.duration;
  if (!(pass > 0.05) || !(clip.sourceLength > 0)) return null;
  const count = Math.round(clip.sourceLength / pass);
  if (count < 2 || Math.abs(count * pass - clip.sourceLength) > 0.02) return null;
  const active = Math.round(clip.sourceOffset / pass);
  return { count, active, passSeconds: pass };
}

/**
 * A small 錄音設定 button next to the record button with a popover: input source, count-in, loop takes,
 * the on-screen keyboard and the take picker for loop recordings on the selected track.
 */
export function mountRecordSettings(app: App): { button: HTMLElement; dispose(): void } {
  const d = disposer();
  const button = h(
    "button",
    { class: "pill sm rec-settings", "data-role": "record-settings", title: t("record.settings"), "aria-haspopup": "true" },
    t("record.settings"),
  );
  const pop = h("div", { class: "rec-pop", "data-role": "record-popover", hidden: "" });
  document.body.append(pop);
  d.add(() => pop.remove());

  const seg = (name: string, items: Array<[string, string]>, onPick: (v: string) => void) =>
    h(
      "div",
      { class: "seg", "data-seg": name },
      ...items.map(([v, label]) => h("button", { class: "pill sm", "data-value": v, text: label, onclick: () => onPick(v) })),
    );
  const sourceSeg = seg(
    "source",
    [
      ["mic", t("record.source.mic")],
      ["test", t("record.source.test")],
    ],
    (v) => (recordSource.value = v as "mic" | "test"),
  );
  const countBtn = h("button", {
    class: "pill sm",
    "data-role": "count-in",
    text: t("record.countIn"),
    onclick: () => (recordCountIn.value = !recordCountIn.value),
  });
  const loopBtn = h("button", {
    class: "pill sm",
    "data-role": "loop-takes",
    text: t("record.loopTakes"),
    onclick: () => (recordLoopTakes.value = !recordLoopTakes.value),
  });
  const kbdBtn = h("button", {
    class: "pill sm",
    "data-role": "popover-keyboard",
    text: t("record.keyboard"),
    onclick: async () => (await getLiveKeyboard(app)).toggle(),
  });
  const latencyInput = h("input", {
    class: "rec-num",
    type: "number",
    min: "0",
    max: "500",
    step: "1",
    "data-role": "input-latency",
    "aria-label": t("record.latencyAria"),
  }) as HTMLInputElement;
  latencyInput.addEventListener("keydown", (e) => e.stopPropagation());
  latencyInput.addEventListener("change", () => {
    setRecordLatencyMs(Number(latencyInput.value));
    latencyInput.value = String(recordLatencyMs.value);
  });
  const recoverBtn = h("button", { class: "pill sm", "data-role": "recover-take", text: t("record.recover"), onclick: () => void openRecovery() });
  const target = h("div", { class: "rec-target" });
  const status = h("div", { class: "rec-status", "data-role": "record-status" });
  const takes = h("div", { class: "rec-takes", "data-role": "take-list" });
  const row = (label: string, ...kids: Node[]) => h("div", { class: "rec-row" }, h("span", { class: "label-sm" }, label), ...kids);
  pop.append(
    h("div", { class: "rec-title" }, t("record.title")),
    target,
    row(t("record.row.input"), sourceSeg),
    row(t("record.row.options"), countBtn, loopBtn),
    row("MIDI", kbdBtn),
    row(t("record.row.latency"), latencyInput, h("span", { class: "muted" }, t("record.latencyNote"))),
    row(t("record.row.recovery"), recoverBtn),
    status,
    h("div", { class: "rec-title sub" }, t("record.takePick")),
    takes,
  );

  async function openRecovery() {
    pop.hidden = true;
    button.setAttribute("aria-pressed", "false");
    const body = h("div", { class: "rec-recovery", "data-role": "recovery-dialog" });
    const modal = openModal(t("record.recoveryTitle"), body);
    const render = async () => {
      let files: File[] = [];
      try {
        files = await listCheckpoints();
      } catch (err) {
        body.replaceChildren(h("div", { class: "muted" }, t("record.cpReadFailed", { error: err instanceof Error ? err.message : String(err) })));
        return;
      }
      if (!files.length) {
        body.replaceChildren(h("div", { class: "muted" }, t("record.cpNone")));
        return;
      }
      body.replaceChildren(
        h("div", { class: "muted" }, t("record.cpHint")),
        ...files.map((f) =>
          h(
            "div",
            { class: "rec-cp", "data-role": "checkpoint", "data-name": f.name },
            h(
              "div",
              { class: "rec-cp-info" },
              h("span", { class: "rec-cp-title" }, checkpointTitle(f.name)),
              h(
                "span",
                { class: "muted" },
                `${new Date(f.lastModified).toLocaleString(locale(), { hour12: false })} · ${(f.size / 1048576).toFixed(1)} MB`,
              ),
            ),
            h("button", { class: "pill sm primary", "data-role": "cp-open", text: t("record.cpOpen"), onclick: () => void openOne(f) }),
            h("button", {
              class: "pill sm danger",
              "data-role": "cp-delete",
              text: t("record.cpDelete"),
              onclick: async () => {
                if (
                  !(await confirmDialog({
                    title: t("record.cpDeleteTitle"),
                    body: checkpointTitle(f.name),
                    okLabel: t("record.cpDelete"),
                    danger: true,
                  }))
                )
                  return;
                await removeCheckpoint(f.name).catch((e) =>
                  ioToast(t("record.cpDeleteFailed", { error: e instanceof Error ? e.message : String(e) }), "error"),
                );
                void render();
              },
            }),
          ),
        ),
      );
    };
    const openOne = async (f: File) => {
      const opener = getBlobOpener();
      if (!opener) return void ioToast(t("record.fileNotReady"), "error");
      if (opener.dirty()) {
        const ok = await confirmDialog({
          title: t("record.cpOpenTitle"),
          body: t("record.cpOpenBody"),
          okLabel: t("record.cpOpenOk"),
          danger: true,
        });
        if (!ok) return;
      }
      modal.close();
      await opener.openBlob(f, t("record.cpOpenedName", { name: checkpointTitle(f.name) }));
    };
    void render();
  }

  function place() {
    const r = button.getBoundingClientRect();
    pop.style.left = `${Math.max(8, Math.min(window.innerWidth - 328, r.left))}px`;
    pop.style.top = `${r.bottom + 8}px`;
  }
  const outside = (e: MouseEvent) => {
    if (pop.hidden) return;
    if (pop.contains(e.target as Node) || button.contains(e.target as Node)) return;
    pop.hidden = true;
    button.setAttribute("aria-pressed", "false");
  };
  window.addEventListener("mousedown", outside);
  d.add(() => window.removeEventListener("mousedown", outside));
  button.addEventListener("click", () => {
    pop.hidden = !pop.hidden;
    button.setAttribute("aria-pressed", String(!pop.hidden));
    if (!pop.hidden) place();
  });

  d.add(
    effect(() => {
      const src = recordSource.value;
      sourceSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === src)));
      countBtn.setAttribute("aria-pressed", String(recordCountIn.value));
      const bars = settings.countInBars.value;
      countBtn.textContent = bars > 0 ? t("record.countInBars", { bars }) : t("record.countIn");
      loopBtn.setAttribute("aria-pressed", String(recordLoopTakes.value));
    }),
  );
  d.add(effect(() => void (latencyInput.value = String(recordLatencyMs.value))));
  d.add(
    effect(() => {
      const phase = recordPhase.value;
      const el = recordElapsed.value;
      const note = recordNote.value;
      status.textContent =
        phase === "count-in" ? t("record.countingIn") : phase === "recording" ? t("record.recordingFor", { sec: el.toFixed(1), note }) : note;
      status.classList.toggle("on", phase !== "idle");
    }),
  );
  d.add(
    effect(() => {
      const id = app.ui.selectedTrackId.value;
      const track = app.project.tracks.find((t) => t.id === id);
      target.textContent = !track
        ? t("record.target.none")
        : track.kind === "audio"
          ? t("record.target.audio", { name: track.name })
          : track.kind === "midi"
            ? t("record.target.midi", { name: track.name })
            : t("record.target.bus", { name: track.name });
    }),
  );
  // take picker: loop-recorded clips on the selected track
  d.add(
    effect(() => {
      const id = app.ui.selectedTrackId.value;
      const track = app.project.tracks.find((t) => t.id === id);
      const groups: HTMLElement[] = [];
      for (const clip of track?.clips ?? []) {
        if (clip.kind !== "audio") continue;
        const info = takeInfo(clip);
        if (!info) continue;
        const bar = app.project.meterMap.beatToBar(app.project.tempoMap.secondsToBeat(clip.time)).bar;
        groups.push(
          h(
            "div",
            { class: "take-group", "data-clip": clip.id },
            h("span", { class: "label-sm" }, t("record.takeBar", { bar })),
            ...Array.from({ length: info.count }, (_, k) =>
              h("button", {
                class: "pill sm",
                "data-take": String(k),
                "aria-pressed": String(k === info.active),
                text: t("record.takeN", { n: k + 1 }),
                onclick: () => {
                  const pass = info.passSeconds;
                  app.project.edit(
                    t("record.edit.pickTake"),
                    () => {
                      app.project.setClipSourceRange(clip.id, { start: k * pass, end: (k + 1) * pass });
                      app.project.setClipName(clip.id, t("record.takeClipName", { n: k + 1, count: info.count }));
                    },
                    { author: app.author },
                  );
                },
              }),
            ),
          ),
        );
      }
      takes.replaceChildren(...(groups.length ? groups : [h("div", { class: "muted" }, t("record.noTakes"))]));
    }),
  );
  return { button, dispose: () => d.run() };
}
