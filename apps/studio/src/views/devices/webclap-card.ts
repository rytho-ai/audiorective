// WebCLAP devices in the device panel: one card per plug-in (parameters, own editor), and the 「加入 WebCLAP」 picker.
import { WebClapHost } from "@audiorective/host/webclap";
import { cell } from "@audiorective/core";
import type { App } from "../../app";
import { h, disposer } from "../../dom";
import { toast } from "../../io/toast";
import { t } from "../../i18n";
import { mountControl } from "./controls";
import { OXO_SYNTH, trustBundle, webclapOptions } from "./webclap";

/** The 「加入 WebCLAP」 form is open (page state, not saved). */
export const pickerOpen = cell(false);

const CLAP_STEPPED = 1 << 0;
const CLAP_HIDDEN = 1 << 2;
const CLAP_READONLY = 1 << 3;

/** Load the bundle once and throw when it cannot be used: a bad URL, an unreachable bundle or a wrong CLAP ID. Shared by the device panel and 設定 > 外掛. */
export async function validateBundle(app: App, bundleUrl: string, pluginId?: string): Promise<void> {
  const url = URL.parse(bundleUrl, location.href);
  if (!url || !["http:", "https:"].includes(url.protocol)) throw new Error(t("devices.plugin.badUrl"));
  const probe = await WebClapHost.load(app.ctx, { url: bundleUrl, pluginId, workletUrl: webclapOptions.workletUrl });
  probe.dispose();
}

/** Add a plug-in to a track: the bundle is loaded and checked first, so a bad URL or CLAP ID never touches the project. One Undo step. */
/** The first line of an error's message without the "Error: " prefix (a worklet failure carries its whole stack in the message). */
const firstLine = (err: unknown): string =>
  String(err instanceof Error ? err.message : err)
    .split("\n")[0]!
    .replace(/^Error:\s*/, "");

export async function addPlugin(app: App, trackId: string, bundleUrl: string, pluginId?: string): Promise<void> {
  await validateBundle(app, bundleUrl, pluginId); // before the project changes
  trustBundle(bundleUrl);
  await app.ws.addWebClapDevice(trackId, bundleUrl, pluginId ? { pluginId } : undefined);
}

export function removePlugin(app: App, deviceId: string, name: string): void {
  app.project.edit(t("devices.plugin.undoRemove", { name }), () => app.project.removeDevice(deviceId), { author: app.author });
}

/** A card for one loaded plug-in: parameter knobs bound to the host values, and the plug-in's own editor when it has one. */
const loadTries = new Map<string, number>();

export function pluginCard(
  app: App,
  trackId: string,
  deviceId: string,
  color: string,
  notReady: () => void,
): { el: HTMLElement; dispose: () => void } {
  const d = disposer();
  const device = app.project.tracks.find((t) => t.id === trackId)?.devices.find((x) => x.id === deviceId)!;
  const host = app.ws.host(deviceId);
  const card = h("section", { class: "dv-card dv-plugin", "data-device": deviceId, style: `--tc:${color}` });
  card.append(
    h(
      "header",
      {},
      h("strong", { text: device.name }),
      h("span", { class: "dv-sub", text: [device.vendor, device.version].filter(Boolean).join(" · ") }),
      h("span", { class: "spacer" }),
      h("button", {
        class: "mx-mini del",
        text: "×",
        title: t("devices.fx.remove"),
        "aria-label": t("devices.plugin.removeAria", { name: device.name }),
        "data-role": "plugin-remove",
        onclick: () => removePlugin(app, deviceId, device.name),
      }),
    ),
  );
  if (!host) {
    // the Workspace loads a plug-in a moment after the project edit: look again a few times before giving up
    const tries = loadTries.get(deviceId) ?? 0;
    if (tries < 24) {
      loadTries.set(deviceId, tries + 1);
      const timer = window.setTimeout(notReady, 250);
      d.add(() => clearTimeout(timer));
      card.append(h("div", { class: "dv-empty", text: t("devices.plugin.loading") }));
    } else card.append(h("div", { class: "dv-empty", text: t("devices.plugin.notLoaded") }));
    return { el: card, dispose: d.run };
  }
  loadTries.delete(deviceId);

  let rows: ReturnType<App["ws"]["deviceParameters"]> = [];
  try {
    rows = app.ws.deviceParameters(deviceId);
  } catch {
    /* not ready: the card shows no knobs until the next rebuild */
  }
  const hidden = new Set(host.parameterInfo.filter((i) => (i.flags ?? 0) & (CLAP_HIDDEN | CLAP_READONLY)).map((i) => String(i.id)));
  const shown = rows.filter((r) => !hidden.has(r.id) && Number.isFinite(r.min) && Number.isFinite(r.max) && r.min < r.max);

  const tabs = h("div", { class: "dv-seg" });
  const params = h("div", { class: "dv-params dv-pparams", "data-role": "plugin-params" });
  const frame = h("iframe", { class: "dv-editor", title: t("devices.plugin.editorTitle", { name: device.name }), "data-role": "plugin-editor" });
  const body = h("div", { class: "dv-pbody" }, params);
  let detach: (() => void) | undefined;
  const showParams = () => {
    detach?.();
    detach = undefined;
    frame.remove();
    body.replaceChildren(params);
    paramBtn.setAttribute("aria-pressed", "true");
    editorBtn?.setAttribute("aria-pressed", "false");
  };
  const paramBtn = h("button", { class: "pill sm", text: t("devices.plugin.params"), "aria-pressed": "true", onclick: showParams });
  let editorBtn: HTMLButtonElement | undefined;
  tabs.append(paramBtn);
  if (host.hasEditor) {
    editorBtn = h("button", {
      class: "pill sm",
      text: t("devices.plugin.editor"),
      "aria-pressed": "false",
      "data-role": "plugin-editor-open",
      onclick: async () => {
        if (detach) return;
        body.replaceChildren(frame);
        paramBtn.setAttribute("aria-pressed", "false");
        editorBtn!.setAttribute("aria-pressed", "true");
        try {
          const mounted = await host.mountEditor(frame);
          if (!frame.isConnected) mounted();
          else detach = mounted;
        } catch (err) {
          toast(t("devices.plugin.editorFailed", { error: err instanceof Error ? err.message : String(err) }), "error");
          showParams();
        }
      },
    }) as HTMLButtonElement;
    tabs.append(editorBtn);
  }
  card.append(tabs, body);

  if (!shown.length) params.append(h("div", { class: "dv-empty", text: t("devices.plugin.noParams") }));
  for (const row of shown) {
    const knob = h("div", { class: "dv-knob", "data-param": row.id });
    params.append(h("div", { class: "dv-pwrap" }, knob, h("span", { class: "dv-plabel", title: row.name, text: row.name })));
    const stepped = row.step === 1 || host.parameterInfo.some((i) => String(i.id) === row.id && (i.flags ?? 0) & CLAP_STEPPED);
    const read = () => app.ws.deviceParameters(deviceId).find((r) => r.id === row.id)?.value ?? row.value;
    d.add(
      mountControl(knob, app, {
        label: row.name,
        orientation: "rotary",
        min: row.min,
        max: row.max,
        step: stepped ? 1 : (row.max - row.min) / 200,
        get: read,
        set: (v) => void app.project.setDeviceParameter(deviceId, row.id, v),
        format: (v) => (stepped || Number.isInteger(v) ? String(Math.round(v)) : v.toFixed(2)),
        undoLabel: t("devices.plugin.undoAdjust", { name: device.name, param: row.name }),
        reset: row.default,
        midi: { key: `device:${deviceId}:${row.id}`, label: `${device.name} ${row.name}` },
      }),
    );
  }
  d.add(() => {
    detach?.();
  });
  return { el: card, dispose: d.run };
}

/** 「加入 WebCLAP」: the bundled Oxo Synth2 in one click, or any served bundle by URL and CLAP ID. */
export function pluginPicker(app: App, trackId: string, onDone: () => void): HTMLElement {
  const bundle = h("input", {
    class: "dv-text",
    placeholder: "/plugins/example.wclap",
    spellcheck: "false",
    "aria-label": "Bundle URL",
  }) as HTMLInputElement;
  const clap = h("input", { class: "dv-text", placeholder: "org.example.effect", spellcheck: "false", "aria-label": "CLAP ID" }) as HTMLInputElement;
  const status = h("div", { class: "dv-sub", role: "status" });
  const go = h("button", { class: "pill sm primary", text: t("devices.plugin.addDevice"), "data-role": "plugin-add" }) as HTMLButtonElement;
  const oxo = h("button", { class: "pill sm", text: t("devices.plugin.oxo"), "data-role": "plugin-add-oxo" }) as HTMLButtonElement;
  const run = async (url: string, id: string) => {
    go.disabled = oxo.disabled = true;
    status.textContent = t("devices.plugin.loading");
    try {
      await addPlugin(app, trackId, url, id || undefined);
      status.textContent = "";
      onDone();
    } catch (err) {
      status.textContent = "";
      toast(t("devices.plugin.addFailed", { error: firstLine(err) }), "error", 6000);
    } finally {
      go.disabled = oxo.disabled = false;
    }
  };
  go.addEventListener("click", () => {
    if (!bundle.value.trim()) return void (status.textContent = t("devices.plugin.needUrl"));
    void run(bundle.value.trim(), clap.value.trim());
  });
  oxo.addEventListener("click", () => void run(OXO_SYNTH.bundleUrl, OXO_SYNTH.pluginId));
  return h(
    "section",
    { class: "dv-card dv-picker", "data-role": "plugin-picker" },
    h("header", {}, h("strong", { text: t("devices.plugin.pickerTitle") })),
    h("label", { class: "dv-field" }, h("span", { text: "Bundle URL" }), bundle),
    h("label", { class: "dv-field" }, h("span", { text: t("devices.plugin.clapIdLabel") }), clap),
    h("div", { class: "dv-row" }, go, oxo),
    status,
  );
}
