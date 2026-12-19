/**
 * The dialog that turns analysis results (key and beats JSON) into a proposal for key, meter and tempo, and applies it as one undo step.
 *
 * Reads: the `score.proposeKeyAndMeter` operation.
 */

import { agent, proposals } from "../app/agent-session";
import { $ } from "../app/dom";
import { project, scriptsFit } from "../app/model";
import { state } from "../app/state";
import { YOU } from "../binding";
import type { KeyAndMeterProposal } from "../score/analysis";
import { keyLabel, signatureText } from "../score/key";
import { signatureName } from "../score/meter";
import { MAX_BPM, MIN_BPM, bpmText } from "../score/tempo";
import { afterMeterChange, closePops } from "./menus";
import { scheduleRender } from "./render-loop";
import { toast } from "./toast";

const analysisModal = $("#analysisModal");
const analysisText = $("#analysisText") as HTMLTextAreaElement;

const REFUSALS: Record<string, (d: Record<string, number>) => string> = {
  "low-confidence": (d) => `調性分析不夠有把握（${d.confidence.toFixed(2)}，至少要 ${d.least}），所以不提議。`,
  "unknown-tonic": () => "看不懂主音，需要 C、C#、D … B 其中之一。",
  "few-beats": (d) => `只有 ${d.beats} 拍，至少要 ${d.least} 拍才能判斷拍號和速度。`,
  "not-increasing": () => "拍點的時間不是由小到大。",
  uneven: (d) => `拍點間隔不均：${d.percent}% 的相鄰間隔相差超過 ${d.jump}%（上限 ${d.most}%），數不出拍號。`,
  "bars-disagree": (d) => `各小節的拍數不一致：只有 ${d.percent}% 是 ${d.perBar} 拍（至少要 ${d.least}%）。`,
  "bar-length": (d) => `每小節 ${d.perBar} 拍不是會提議的拍號（2、3、4、5、6、7、9 或 12 拍）。`,
  unreadable: () => "格式看不懂：要有調性 { tonic, state.mode, confidence }，或節拍 { beats, downbeats }。",
};
const KEY_NOTES: Record<string, string> = {
  "flat-spelling": "分析結果用升記號命名主音，這裡改用降記號的簡單調號。",
  "six-accidentals": "六個升記號和六個降記號聽起來一樣；依分析結果用升記號。",
  weak: "把握度偏低，請對照音符確認。",
};
const METER_NOTES: Record<string, string> = {
  "no-downbeats": "結果裡沒有小節起點，先假設最常見的 4/4。",
  pulse: "每小節有多個快速脈衝、三個一組：判讀為複合拍子，速度以四分音符計。",
  two: "每小節兩拍：2/4。也可能是以附點四分音符數的 6/8，結果裡沒有細分拍可以分辨。",
  three: "每小節三拍：3/4。也可能是以附點四分音符數的 9/8，結果裡沒有細分拍可以分辨。",
  four: "每小節四拍：4/4。",
  "six-slow": "每小節六個慢拍：6/4。也可能是 3/4 或 6/8，結果裡沒有細分拍可以分辨。",
  irregular: "不規則拍號，請確認小節怎麼分組。",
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
    out.innerHTML = `<p class="empty">還沒有內容。</p>`;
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
      "格式",
      error instanceof SyntaxError ? "這不是看得懂的 JSON，或裡面沒有 key / beats。" : `分析結果的欄位不對：${(error as Error).message}`,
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
        `把握度 ${Math.round(k.confidence * 100)}%`,
        ...k.codes.map((c) => (c === "runner-up" ? `第二可能是 ${k.runnerUp}。` : KEY_NOTES[c])).filter(Boolean),
      ];
      rows.push(row("調號", `<p class="big">${keyLabel(k)}（${signatureText(k.fifths)}）</p><p class="why">${notes.join(" ")}</p>`));
    } else rows.push(row("調號", refusal(k), true));
  }
  if (result.meter) {
    const m = result.meter;
    if (m.ok) {
      const notes = m.codes
        .map((c) => (c === "drift" ? `速度有漂移（${m.drift!.from} 到 ${m.drift!.to}），取中位數。` : METER_NOTES[c]))
        .filter(Boolean);
      rows.push(
        row(
          "拍號",
          `<p class="big">${signatureName(m.numerator, m.denominator)}</p><p class="why">${m.bars ? `看了 ${m.bars} 個小節，${Math.round(m.confidence * 100)}% 的小節一致。` : "把握度低。"} ${notes.join(" ")}</p>`,
        ),
        row(
          "速度",
          `<p class="big">♩ = ${m.bpm}</p><p class="why">${
            result.apply.some((a) => a.operation === "score.setTempo")
              ? `按「接受」會把速度改成這個（現在是 ♩ = ${bpmText(project.tempoMap.initialBpm)}）。`
              : `超出譜上能設的 ${MIN_BPM}–${MAX_BPM}，只列出來參考，不會改動速度。`
          }</p>`,
        ),
      );
    } else rows.push(row("拍號", refusal(m), true));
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
  if (agent.busy || proposals.open) return toast("先處理 Agent 的提議，再套用分析結果");
  const fitBefore = scriptsFit();
  const meter = proposal.apply.some((a) => a.operation === "score.setTimeSignature");
  try {
    project.edit("套用分析結果", () => void proposal.apply.forEach((a) => project.operations.call(a.operation, a.args)), { author: YOU });
  } catch (error) {
    return toast((error as Error).message);
  }
  closeAnalysis();
  if (meter) afterMeterChange(fitBefore);
  const WHAT = { "score.setKey": "調號", "score.setTimeSignature": "拍號", "score.setTempo": "速度" } as const;
  toast(`已套用：${proposal.apply.map((a) => WHAT[a.operation]).join("、")}`);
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
