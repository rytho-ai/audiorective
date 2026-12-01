/**
 * 分享說明: what another DAW receives from this song, in plain words. The facts come from the library's
 * `portabilityReport(project, warnings)` (English sentences); each sentence is matched to a message id here so the dialog
 * reads in the UI language, grouped into 保留 / 部分保留 / 會遺失. A sentence this table does not know is shown as it came.
 */
import { portabilityReport } from "@audiorective/daw/dawproject";
import type { App } from "../app";
import { h } from "../dom";
import { openModal, toast } from "./toast";
import { t, type MsgId } from "../i18n";

export interface ShareItem {
  label: string;
  why?: string;
}
export interface ShareGroups {
  kept: ShareItem[];
  partial: ShareItem[];
  lost: ShareItem[];
  other: string[];
}

type Rule = { match: RegExp; id: MsgId; why?: MsgId };

const KEPT: Rule[] = [
  { match: /^Session scenes/, id: "share.k.session" },
  { match: /step tempo automation/, id: "share.k.tempoMap" },
  { match: /fixed tempo/, id: "share.k.tempoFixed" },
  { match: /^audio clips$/, id: "share.k.audio" },
  { match: /compressed files/, id: "share.k.compressed" },
  { match: /clip fades/, id: "share.k.fades" },
  { match: /gain and gain automation/, id: "share.k.gain" },
  { match: /warp markers/, id: "share.p.stretch", why: "share.p.stretch.why" }, // travels, but as a partial: see below
  { match: /^MIDI notes/, id: "share.k.midi" },
  { match: /^markers$/, id: "share.k.markers" },
  { match: /volume automation/, id: "share.k.volAuto" },
  { match: /controller lanes/, id: "share.k.cc" },
];

type Bucket = "partial" | "lost" | "drop";
const LIMITS: Array<Rule & { to: Bucket }> = [
  { match: /^Other DAWs may not preserve/, id: "share.p.baseline", why: "share.p.baseline.why", to: "partial" },
  { match: /^Gain of a looped audio clip/, id: "share.p.gainMeta", why: "share.p.gainMeta.why", to: "partial" },
  { match: /^Gain automation of a stretched or looped/, id: "share.p.gainAuto", why: "share.p.gainAuto.why", to: "partial" },
  { match: /built-in inserts require/, id: "share.l.inserts", why: "share.l.inserts.why", to: "lost" },
  { match: /^A generated track's notes/, id: "share.l.generator", why: "share.l.generator.why", to: "lost" },
  { match: /^A MIDI track's saved sampler/, id: "share.p.sampler", why: "share.p.sampler.why", to: "partial" },
  { match: /^Tuning tables/, id: "share.p.tuning", why: "share.p.tuning.why", to: "partial" },
  { match: /^Automation of effect, plug-in and mixer parameters/, id: "share.l.paramAuto", why: "share.l.paramAuto.why", to: "lost" },
  { match: /^Time-stretched clips travel/, id: "share.p.stretch", why: "share.p.stretch.why", to: "partial" },
  { match: /^Audio fallback includes a mix only/, id: "share.p.tracks15", why: "share.p.tracks15.why", to: "partial" },
  // the two general reminders are the dialog's own footer lines
  { match: /^Editable import in a specific DAW/, id: "share.untested", to: "drop" },
  { match: /^A separate audio fallback is needed/, id: "share.backupHint", to: "drop" },
];

/** Work out the three groups for the open song. */
export function shareGroups(app: App): ShareGroups {
  const report = portabilityReport(app.project, app.ws.cells.warnings.value);
  const out: ShareGroups = { kept: [], partial: [], lost: [], other: [] };
  const seen = new Set<string>();
  const put = (bucket: "kept" | "partial" | "lost", id: MsgId, why?: MsgId, params?: Record<string, string>) => {
    const key = `${bucket}|${id}|${JSON.stringify(params ?? {})}`;
    if (seen.has(key)) return;
    seen.add(key);
    out[bucket].push({ label: t(id, params), why: why ? t(why, params) : undefined });
  };
  for (const line of report.standardContent) {
    const rule = KEPT.find((r) => r.match.test(line));
    if (!rule) out.other.push(line);
    else if (rule.why)
      put("partial", rule.id, rule.why); // stretched audio: kept as original audio + markers, sounds different elsewhere
    else put("kept", rule.id);
  }
  for (const line of report.pluginDependencies) {
    const m = /^(.*) needs a matching CLAP plug-in/.exec(line);
    put("partial", "share.p.plugin", "share.p.plugin.why", { name: m?.[1] ?? line });
  }
  for (const line of report.limitations) {
    const rule = LIMITS.find((r) => r.match.test(line));
    if (!rule) out.other.push(line);
    else if (rule.to !== "drop") put(rule.to, rule.id, rule.why);
  }
  return out;
}

/** The dialog's text as plain lines, for the clipboard. */
export function shareText(app: App, g: ShareGroups): string {
  const lines = [t("share.text.heading", { title: app.project.title || t("app.untitled") }), ""];
  const section = (title: string, items: ShareItem[]) => {
    lines.push(`${title}`);
    if (!items.length) lines.push(`  ${t("share.none")}`);
    for (const it of items) lines.push(`  - ${it.label}${it.why ? `: ${it.why}` : ""}`);
    lines.push("");
  };
  section(t("share.kept"), g.kept);
  section(t("share.partial"), g.partial);
  section(t("share.lost"), g.lost);
  if (g.other.length) {
    lines.push(t("share.other"));
    for (const o of g.other) lines.push(`  - ${o}`);
    lines.push("");
  }
  lines.push(t("share.backupHint"), t("share.untested"));
  return lines.join("\n");
}

export function openShareNotes(app: App) {
  const g = shareGroups(app);
  const group = (cls: string, title: MsgId, sub: MsgId, items: ShareItem[]) =>
    h(
      "section",
      { class: `share-group ${cls}`, "data-group": cls },
      h(
        "div",
        { class: "share-head" },
        h("span", { class: "share-mark", "aria-hidden": "true" }),
        h("h4", {}, t(title)),
        h("span", { class: "share-count" }, String(items.length)),
      ),
      h("div", { class: "share-sub" }, t(sub)),
      items.length
        ? h(
            "ul",
            { class: "share-list" },
            ...items.map((it) =>
              h(
                "li",
                { "data-share-item": "" },
                h("span", { class: "share-what" }, it.label),
                it.why ? h("span", { class: "share-why" }, it.why) : null,
              ),
            ),
          )
        : h("div", { class: "share-none" }, t("share.none")),
    );
  const copy = h(
    "button",
    {
      class: "pill sm",
      "data-role": "share-copy",
      onclick: async () => {
        try {
          await navigator.clipboard.writeText(shareText(app, g));
          toast(t("share.copied"), "ok");
        } catch {
          toast(t("share.copyFailed"), "warn");
        }
      },
    },
    t("share.copy"),
  );
  const scroller = h(
    "div",
    { class: "share-body" },
    h("p", { class: "share-intro" }, t("share.intro")),
    group("kept", "share.kept", "share.kept.sub", g.kept),
    group("partial", "share.partial", "share.partial.sub", g.partial),
    group("lost", "share.lost", "share.lost.sub", g.lost),
    g.other.length
      ? h(
          "section",
          { class: "share-group other" },
          h("div", { class: "share-head" }, h("h4", {}, t("share.other"))),
          h("ul", { class: "share-list" }, ...g.other.map((o) => h("li", {}, h("span", { class: "share-what" }, o)))),
        )
      : null,
    h("p", { class: "share-foot" }, t("share.backupHint"), " ", t("share.untested")),
  );
  const body = h(
    "div",
    { "data-role": "share-dialog" },
    scroller,
    h(
      "div",
      { class: "modal-actions", style: { marginTop: "12px" } },
      copy,
      h("button", { class: "pill on", "data-role": "share-close", onclick: () => modal.close() }, t("share.close")),
    ),
  );
  const modal = openModal(t("share.title"), body, { wide: true });
  return modal;
}
