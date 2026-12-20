/**
 * The dialog that turns analysis results (key and beats JSON) into a proposal for key, meter and tempo, and applies it as one undo step.
 *
 * Reads: the `score.proposeKeyAndMeter` operation.
 */

import { proposals } from "../app/agent-session";
import { $ } from "../app/dom";
import { project } from "../app/model";
import { state } from "../app/state";
import { YOU } from "../authors";
import { bpmText, type KeyAndMeterProposal, MAX_BPM, MIN_BPM, signatureName, signatureText } from "@audiorective/score";
import { afterMeterChange, closePops } from "./menus";
import { scheduleRender } from "./render-loop";
import { toast } from "./toast";
import { t, type MsgId } from "../i18n";
import { keyLabel } from "../names";

const analysisModal = $("#analysisModal");
const analysisText = $("#analysisText") as HTMLTextAreaElement;

const REFUSALS: Record<string, (d: Record<string, number>) => string> = {
  "low-confidence": (d) => t("analysis.refuse.lowConfidence", { confidence: d.confidence.toFixed(2), least: d.least }),
  "unknown-tonic": () => t("analysis.refuse.unknownTonic"),
  "few-beats": (d) => t("analysis.refuse.fewBeats", { beats: d.beats, least: d.least }),
  "not-increasing": () => t("analysis.refuse.notIncreasing"),
  uneven: (d) => t("analysis.refuse.uneven", { percent: d.percent, jump: d.jump, most: d.most }),
  "bars-disagree": (d) => t("analysis.refuse.barsDisagree", { percent: d.percent, perBar: d.perBar, least: d.least }),
  "bar-length": (d) => t("analysis.refuse.barLength", { perBar: d.perBar }),
  unreadable: () => t("analysis.refuse.unreadable"),
};
const KEY_NOTES: Record<string, MsgId> = {
  "flat-spelling": "analysis.key.flatSpelling",
  "six-accidentals": "analysis.key.sixAccidentals",
  weak: "analysis.key.weak",
};
const METER_NOTES: Record<string, MsgId> = {
  "no-downbeats": "analysis.meter.noDownbeats",
  pulse: "analysis.meter.pulse",
  two: "analysis.meter.two",
  three: "analysis.meter.three",
  four: "analysis.meter.four",
  "six-slow": "analysis.meter.sixSlow",
  irregular: "analysis.meter.irregular",
};

/** The text box's JSON as the arguments of `score.proposeKeyAndMeter`: `{ key, beats }`, or a bare key or beats result. */
function analysisArgs(raw: unknown): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return {};
  const o = raw as Record<string, unknown>;
  if ("key" in o || (o.beats !== undefined && !Array.isArray(o.beats)))
    return { ...("key" in o ? { key: o.key } : {}), ...("beats" in o ? { beats: o.beats } : {}) };
  if ("tonic" in o) return { key: o };
  if (Array.isArray(o.beats)) return { beats: o };
  return {};
}

function renderAnalysis() {
  const out = $("#analysisResult");
  const accept = $("#analysisAccept") as HTMLButtonElement;
  state.analysisProposal = null;
  const row = (label: string, body: string, no = false) => `<div class="row${no ? " no" : ""}"><b>${label}</b><div>${body}</div></div>`;
  const text = analysisText.value.trim();
  if (!text) {
    out.innerHTML = `<p class="empty">${t("analysis.empty")}</p>`;
    accept.disabled = true;
    return;
  }
  let result: KeyAndMeterProposal;
  try {
    const args = analysisArgs(JSON.parse(text));
    if (!Object.keys(args).length) throw new SyntaxError("empty");
    result = project.operations.call("score.proposeKeyAndMeter", args) as KeyAndMeterProposal;
  } catch (error) {
    out.innerHTML = row(
      t("analysis.format"),
      error instanceof SyntaxError ? t("analysis.notJson") : t("analysis.badFields", { why: (error as Error).message }),
      true,
    );
    accept.disabled = true;
    return;
  }
  const rows: string[] = [];
  const refusal = (r: { code: string; detail?: Record<string, number> }) => (REFUSALS[r.code] ?? REFUSALS.unreadable)(r.detail ?? {});
  if (result.key) {
    const k = result.key;
    if (k.ok) {
      const notes = [
        t("analysis.confidence", { percent: Math.round(k.confidence * 100) }),
        ...k.codes
          .map((c) => (c === "runner-up" ? t("analysis.runnerUp", { name: k.runnerUp ?? "" }) : KEY_NOTES[c] && t(KEY_NOTES[c])))
          .filter(Boolean),
      ];
      rows.push(row(t("key.button"), `<p class="big">${keyLabel(k)} (${signatureText(k.fifths)})</p><p class="why">${notes.join(" ")}</p>`));
    } else rows.push(row(t("key.button"), refusal(k), true));
  }
  if (result.meter) {
    const m = result.meter;
    if (m.ok) {
      const notes = m.codes
        .map((c) => (c === "drift" ? t("analysis.drift", { from: m.drift!.from, to: m.drift!.to }) : METER_NOTES[c] && t(METER_NOTES[c])))
        .filter(Boolean);
      rows.push(
        row(
          t("meter.button"),
          `<p class="big">${signatureName(m.numerator, m.denominator)}</p><p class="why">${m.bars ? t("analysis.barsLooked", { bars: m.bars, percent: Math.round(m.confidence * 100) }) : t("analysis.lowConfidence")} ${notes.join(" ")}</p>`,
        ),
        row(
          t("tempo.label"),
          `<p class="big">♩ = ${m.bpm}</p><p class="why">${
            result.apply.some((a) => a.operation === "score.setTempo")
              ? t("analysis.tempoApplies", { bpm: bpmText(project.tempoMap.initialBpm) })
              : t("analysis.tempoOutOfRange", { min: MIN_BPM, max: MAX_BPM })
          }</p>`,
        ),
      );
    } else rows.push(row(t("meter.button"), refusal(m), true));
  }
  out.innerHTML = rows.join("");
  state.analysisProposal = result;
  accept.disabled = !result.apply.length;
}

export function openAnalysis() {
  closePops();
  analysisModal.hidden = false;
  renderAnalysis();
  analysisText.focus();
}
export function closeAnalysis() {
  analysisModal.hidden = true;
}

/** Write the proposal through score.setKey, score.setTimeSignature and score.setTempo, as one undo step by the person. */
export function acceptAnalysis() {
  const proposal = state.analysisProposal;
  if (!proposal?.apply.length) return;
  if (proposals.open) return toast(t("analysis.blocked"));
  const meter = proposal.apply.some((a) => a.operation === "score.setTimeSignature");
  try {
    project.edit(t("analysis.edit"), () => void proposal.apply.forEach((a) => project.operations.call(a.operation, a.args)), { author: YOU });
  } catch (error) {
    return toast((error as Error).message);
  }
  closeAnalysis();
  if (meter) afterMeterChange();
  const WHAT = { "score.setKey": "op.key", "score.setTimeSignature": "op.meter", "score.setTempo": "op.tempo" } as const;
  toast(t("analysis.applied", { what: proposal.apply.map((a) => t(WHAT[a.operation])).join(t("list.sep")) }));
  scheduleRender();
}

/** The analysis dialog's own events. */
export function bindAnalysis() {
  analysisText.addEventListener("input", renderAnalysis);
  analysisText.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      closeAnalysis();
    }
  });
  analysisText.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    analysisText.classList.add("drop");
  });
  analysisText.addEventListener("dragleave", () => analysisText.classList.remove("drop"));
  analysisText.addEventListener("drop", (ev) => {
    ev.preventDefault();
    analysisText.classList.remove("drop");
    const file = ev.dataTransfer?.files[0];
    if (file)
      void file.text().then((t) => {
        analysisText.value = t;
        renderAnalysis();
      });
  });
  analysisModal.addEventListener("pointerdown", (ev) => {
    if (ev.target === analysisModal) closeAnalysis();
  });
}
