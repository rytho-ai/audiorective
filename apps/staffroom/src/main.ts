import "./style.css";

import { type AgentMode, TASKS, matchTask } from "./agent";
import { agent } from "./app/agent-session";
import { $, scoreHost, wrap } from "./app/dom";
import {
  context,
  fretsCell,
  keyCell,
  map,
  marksCell,
  measures,
  others,
  partClip,
  parts,
  partsCell,
  project,
  registry,
  repeatsCell,
  scoreEnv,
  scriptsFit,
  spellingCell,
  syncMine,
  syncSound,
} from "./app/model";
import { endTriplet, state } from "./app/state";
import { AGENT, YOU, applyScoreDoc, createPlayback, exportScore, instrumentsOf, midiClip, readParts, trimRepeatMarks } from "./binding";
import { deleteSelected, insertAt, respell, setAccidental } from "./edit/commands";
import { makeTriplet, setDuration, toggleDot, toggleInput } from "./edit/entry";
import { endLyric, placeLyricField, startLyric } from "./edit/lyrics";
import {
  HAIRPIN_NAMES,
  type TechKey,
  closeChordEditor,
  openChordEditor,
  setDynamic,
  setDynamicsSound,
  toggleNoteMark,
  toggleRangeMark,
  toggleTechnique,
} from "./edit/marks";
import { exportFileName, isApproximated, summarizeDropped } from "./import-report";
import { bindKeyboard } from "./input/keyboard";
import { bindPointer } from "./input/pointer";
import { readMusicXmlFile } from "./mxl";
import { type RenderPart, measuresPerSystem, renderScore } from "./render";
import { loadZones } from "./samples";
import type { KeyAndMeterProposal } from "./score/analysis";
import { INSTRUMENTS, type InstrumentId, isTab } from "./score/instruments";
import { keyLabel, signatureText } from "./score/key";
import type { DynamicsMode } from "./score/marks";
import { beatsOf, locate, measureSpan, signatureName, toTicks } from "./score/meter";
import { type ImportResult, importMusicXml } from "./score/musicxml";
import type { SourceNote } from "./score/notation";
import { MAX_BPM, MIN_BPM, bpmText } from "./score/tempo";
import { redoMine, renderHistory, undoAgentBatch, undoMine } from "./ui/history";
import {
  afterMeterChange,
  bindMenus,
  changeKey,
  changeMeter,
  changeRepeat,
  closeDynMenu,
  closePops,
  closeTplMenu,
  fitMenus,
  meterWords,
  renderDynMenu,
  renderMeterMenu,
  renderTemplateMenu,
  togglePop,
} from "./ui/menus";
import { renderOverlay } from "./ui/overlay";
import { bindRedraw, refreshChat, refreshPanel, scheduleRender } from "./ui/render-loop";
import { renderStatus } from "./ui/status";
import { bindTempo, editTempo } from "./ui/tempo";
import { toast } from "./ui/toast";
import { frame, stopPlay, syncLoop, syncPlayback, togglePlay, writtenBeatNow } from "./ui/transport";
import { effect, untracked } from "@audiorective/core";
import { Workspace } from "@audiorective/daw/runtime";

bindRedraw({ score: render, panel: renderPanel, chat: renderChat });

function paint() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return { ink: v("--ink"), you: v("--you"), agent: v("--agent"), muted: v("--rest") };
}

function renderParts(): RenderPart[] {
  const proposal = state.showOriginal ? undefined : agent.proposal;
  return parts().map((p) => {
    const clip = midiClip(project, p.clipId);
    let notes: SourceNote[] = clip ? clip.midi.notes.value.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start, duration: n.duration })) : [];
    const proposed = proposal?.byClip.get(p.clipId);
    if (proposed) {
      for (const [m, add] of proposed) {
        const [from, to] = measureSpan(map(), m);
        notes = notes.filter((n) => n.start < from - 1e-9 || n.start >= to - 1e-9);
        add.forEach((n, i) => notes.push({ id: `p:${p.clipId}:${m}:${i}`, pitch: n.pitch, start: n.start, duration: n.duration }));
      }
    }
    return { clipId: p.clipId, trackId: p.trackId, instrument: p.instrument, notes };
  });
}

function render() {
  const width = Math.max(320, wrap.clientWidth);
  const rp = renderParts();
  const now = performance.now();
  const agentNotes = new Set<string>();
  for (const [id, t] of state.recentAgent) if (now - t < 2500) agentNotes.add(id);
  for (const p of rp) for (const n of p.notes) if (n.id.startsWith("p:")) agentNotes.add(n.id);
  state.layout = renderScore(scoreHost, {
    parts: rp,
    map: map(),
    width,
    spelling: spellingCell.value,
    frets: fretsCell.value,
    marks: marksCell.value,
    repeats: repeatsCell.value,
    registry,
    key: keyCell.value.fifths,
    concert: state.concert,
    selected: new Set(state.selection?.kind === "notes" ? state.selection.ids : []),
    agentNotes,
    paint: paint(),
    ...(state.lyricEntry
      ? {
          lyricEdit: { part: state.lyricEntry.part, verses: state.lyricEntry.verses, noteId: state.lyricEntry.noteId, verse: state.lyricEntry.verse },
        }
      : {}),
  });
  wrap.style.height = `${state.layout.height}px`;
  fitMenus();
  renderOverlay();
  renderStatus();
  placeLyricField();
}

/**
 * The scripted agent marks bar 1 of the first guitar part through the registered operation, the same call
 * an MCP agent makes with run_operation.
 */
function agentTechniques(): string {
  if (state.mode !== "live") return "技巧記號我目前只會直接寫入；先切到「直接寫入」再叫我。";
  const part = parts().findIndex((p) => INSTRUMENTS[p.instrument].staves.some(isTab));
  if (part < 0) return "譜上沒有吉他或貝斯。";
  const clip = partClip(part).clip;
  const bar = clip.midi.notes.value.filter((n) => n.start < measureSpan(map(), 0)[1]).sort((a, b) => a.start - b.start);
  if (bar.length < 2) return "第 1 小節的音太少，先寫幾個音再叫我。";
  const mutes = bar.slice(0, Math.min(4, bar.length - 1)).map((n) => n.id);
  const bend = bar[bar.length - 1].id;
  project.operations.call("score.setMark", { mark: "guitar.pm", noteIds: mutes }, { author: AGENT });
  project.operations.call("score.setMark", { mark: "guitar.bend", noteIds: [bend], data: { semitones: 1 } }, { author: AGENT });
  project.operations.call("score.setMark", { mark: "guitar.vibrato", noteIds: [bend] }, { author: AGENT });
  const now = performance.now();
  [...mutes, bend].forEach((id) => state.recentAgent.set(id, now));
  setTimeout(scheduleRender, 2600);
  scheduleRender();
  refreshPanel();
  return `第 1 小節前 ${mutes.length} 個音加了悶音，最後一個音加了半音推弦和顫音。我是透過 app 註冊的 score.setMark 操作寫的（MCP agent 用 run_operation 呼叫同一個），所以它和音符一樣算「Agent 的一步」，可以單獨撤回。`;
}

// ---------------------------------------------------------------- lyrics (Ctrl L, as in MuseScore)
/** The syllable being typed: which note and verse, and how many verse rows the part keeps free while it is typed. */

function renderPanel() {
  document.querySelectorAll<HTMLButtonElement>("#modeSeg button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mode === state.mode));
    b.disabled = agent.busy || !!agent.proposal;
  });
  $("#modeHint").textContent = !state.mode
    ? "兩種都試試看。"
    : state.mode === "live"
      ? "Agent 邊寫邊落到譜上。不滿意就撤回它那一批。"
      : "Agent 先畫紫色草稿，你聽過再接受或拒絕，草稿不會動到譜。";
  renderChips();
  ($("#chatInput") as HTMLInputElement).disabled = agent.busy;
  $("#agentSt").textContent = agent.busy ? "正在寫" : agent.proposal ? "等你看提議" : "閒置";
  $("#agentChip").classList.toggle("busy", agent.busy);
  const prop = $("#propCard");
  prop.classList.toggle("on", !!agent.proposal && !agent.busy);
  if (agent.proposal) {
    const count = new Set([...agent.proposal.byClip.values()].flatMap((m) => [...m.keys()])).size;
    $("#propText").textContent = `「${agent.proposal.task.label}」· ${count} 個小節`;
  }
  renderHistory();
  renderMixer();
}

/** The agent's suggestion buttons: the ones that fit this piece's instruments, and none when the piece is not in 4/4. */
function renderChips() {
  const fit = scriptsFit();
  document.querySelectorAll<HTMLButtonElement>(".chips button").forEach((b) => {
    if (b.dataset.ask) b.hidden = !fit || !parts().some((p) => INSTRUMENTS[p.instrument].staves.some(isTab));
    else {
      const task = TASKS.find((t) => t.id === b.dataset.task);
      b.hidden = !fit || !task || !parts().some((p) => p.instrument === task.instrument);
    }
    b.disabled = !state.mode || agent.busy || !!agent.proposal;
  });
}

function renderChat() {
  $("#chat").innerHTML = state.messages.map((m) => `<div class="msg ${m.who}"><span class="dot ${m.who}"></span><p>${m.text}</p></div>`).join("");
  const chat = $("#chat");
  chat.scrollTop = chat.scrollHeight;
}

function renderMixer() {
  const ps = parts();
  $("#mixer").innerHTML = ps
    .map((p, i) => {
      const track = project.tracks.find((t) => t.id === p.trackId)!;
      const items = (Object.keys(INSTRUMENTS) as InstrumentId[])
        .map((id) => `<button role="menuitem" data-pick="${i}:${id}" aria-checked="${id === p.instrument}">${INSTRUMENTS[id].name}</button>`)
        .join("");
      return `<div class="prow">
        <div class="pick"><button class="picker" data-menu="${i}" aria-expanded="${state.openMenu === String(i)}">${INSTRUMENTS[p.instrument].name}<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
          <div class="menu ${state.openMenu === String(i) ? "on" : ""}" role="menu">${items}</div></div>
        <button class="ms" data-mute="${i}" aria-pressed="${track.muted}" title="靜音">M</button>
        <button class="ms" data-solo="${i}" aria-pressed="${track.solo}" title="獨奏">S</button>
        <input class="vol" type="range" min="0" max="1.4" step="0.01" value="${track.volume}" data-vol="${i}" aria-label="${INSTRUMENTS[p.instrument].name} 音量" style="--v:${(track.volume / 1.4) * 100}%">
      </div>`;
    })
    .join("");
  $("#barCount").textContent = `${measures()} 小節 · ${meterWords()}`;
}

async function changeInstrument(part: number, id: InstrumentId) {
  const p = parts()[part];
  if (p.instrument === id) return;
  toast(`載入${INSTRUMENTS[id].name}音色…`);
  const zones = await loadZones(context, id);
  project.edit(
    `換成${INSTRUMENTS[id].name}`,
    () => {
      project.setTrackSampler(p.trackId, { zones });
      partsCell.update((d) => {
        d[p.trackId] = id;
      });
    },
    { author: YOU },
  );
  if (state.selection?.part === part) {
    state.selection = null;
    syncMine(null, []);
  }
  if (state.input?.part === part) {
    state.input = null;
    endTriplet();
  }
  toast(`第 ${part + 1} 聲部換成${INSTRUMENTS[id].name}`);
  scheduleRender();
  refreshPanel();
}

function resizePiece(delta: 1 | -1) {
  const next = measures() + delta;
  if (next < 1 || next > 32) return;
  // A new bar copies the last one's signature; removing a bar drops the last one.
  const last = map().measures[measures() - 1];
  const end = delta > 0 ? last.startBeat + last.beats + beatsOf(last.numerator, last.denominator) : last.startBeat;
  project.edit(
    delta > 0 ? "加一小節" : "刪最後一小節",
    () => {
      parts().forEach((p) => project.resizeClip(p.clipId, { end }));
      trimRepeatMarks(project);
    },
    { author: YOU },
  );
  if (state.input && state.input.pos >= toTicks(end)) state.input = null;
  scheduleRender();
  refreshPanel();
}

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

function openAnalysis() {
  closePops();
  analysisModal.hidden = false;
  renderAnalysis();
  analysisText.focus();
}
function closeAnalysis() {
  analysisModal.hidden = true;
}

/** Write the proposal through score.setKey, score.setTimeSignature and score.setTempo, as one undo step by the person. */
function acceptAnalysis() {
  const proposal = state.analysisProposal;
  if (!proposal?.apply.length) return;
  if (agent.busy || agent.proposal) return toast("先處理 Agent 的提議，再套用分析結果");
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

const importModal = $("#importModal");
const xmlFile = $("#xmlFile") as HTMLInputElement;

/** Download the score as `<title>.musicxml`. */
function exportXml() {
  closeTplMenu();
  const { xml, skipped } = exportScore(project);
  const url = URL.createObjectURL(new Blob([xml], { type: "application/vnd.recordare.musicxml+xml" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = exportFileName(project.title);
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  const moved = skipped.filter((d) => /^note (moved|shortened|lengthened|not written)$/.test(d.what));
  const movedNotes = new Set(moved.map((d) => d.where.replace(/: .*/, ""))).size;
  const left = skipped.reduce((n, d) => n + d.count, 0) - moved.reduce((n, d) => n + d.count, 0);
  const notes = [
    left ? `${left} 項記號檔案放不下，沒有寫進去` : "",
    movedNotes ? `${movedNotes} 個音的位置或長度在檔案裡只能寫成最接近的值` : "",
  ].filter(Boolean);
  toast(notes.length ? `已匯出 ${link.download}（${notes.join("；")}）` : `已匯出 ${link.download}`);
}

type ImportOutcome = { name: string } & ({ error: string } | { doc: ImportResult["doc"]; dropped: ImportResult["dropped"] });

/** The dialog after an import: what was dropped (counts by kind), or why the file was refused. */
function showImport(outcome: ImportOutcome) {
  const card = $("#importBody");
  if ("error" in outcome) {
    card.innerHTML = `<h3 id="importTitle">無法匯入</h3>
      <p class="modalhint">${esc(outcome.name)} 不是 Staffroom 讀得懂的 MusicXML。樂譜沒有任何改動。</p>
      <pre class="errtext">${esc(outcome.error)}</pre>`;
  } else {
    const all = summarizeDropped(outcome.dropped);
    const rows = all.filter((r) => !isApproximated(r.raw));
    const approx = all.filter((r) => isApproximated(r.raw));
    const list = (items: typeof all) =>
      `<ul class="droplist">${items.map((r) => `<li><span title="${esc(r.raw)}">${esc(r.label)}</span><b>${r.count}</b></li>`).join("")}</ul>`;
    const { doc } = outcome;
    const notes = doc.parts.reduce((n, p) => n + p.notes.length, 0);
    card.innerHTML = `<h3 id="importTitle">匯入完成</h3>
      <p class="modalhint">${esc(outcome.name)} · ${doc.parts.length} 個聲部 · ${doc.measureCount} 小節 · ${notes} 個音。按 Ctrl Z 可以一次撤回整個匯入。</p>
      ${approx.length ? `<p class="dropnote" id="approxNote">下列音符的時間照原樣保留（播放不變），只是譜面上寫不出來，畫成最接近的音值；匯出時會再列出來：</p>${list(approx)}` : ""}
      ${
        rows.length
          ? `<p class="dropnote">下列內容 Staffroom 沒有保留：</p>${list(rows)}`
          : approx.length
            ? ""
            : `<p class="dropnote none">檔案裡的東西都留下來了，沒有任何東西被丟掉。</p>`
      }`;
  }
  $("#toast").classList.remove("on");
  importModal.hidden = false;
  ($("#importOk") as HTMLButtonElement).focus();
}
const closeImport = () => {
  importModal.hidden = true;
};
const esc = (text: string) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Read a MusicXML or .mxl file and replace the score with it, as one edit by the person. */
async function importFile(file: File) {
  closeTplMenu();
  if (state.importing) return;
  if (agent.busy || agent.proposal) return toast("先處理 Agent 的提議，再匯入樂譜");
  state.importing = true;
  try {
    let result: ImportResult;
    try {
      result = importMusicXml(readMusicXmlFile(new Uint8Array(await file.arrayBuffer())));
    } catch (error) {
      return showImport({ name: file.name, error: (error as Error).message });
    }
    toast("載入音色…");
    const zones = new Map(await Promise.all(instrumentsOf(result.doc).map(async (id) => [id, await loadZones(context, id)] as const)));
    stopPlay();
    const fitBefore = scriptsFit();
    try {
      applyScoreDoc(
        project,
        { ...result.doc, title: result.doc.title.trim() || file.name.replace(/\.(musicxml|xml|mxl)$/i, "") },
        { env: scoreEnv(), zones },
      );
    } catch (error) {
      return showImport({ name: file.name, error: (error as Error).message });
    }
    afterMeterChange(fitBefore);
    if (state.lyricEntry) endLyric();
    closeChordEditor();
    showImport({ name: file.name, doc: result.doc, dropped: result.dropped });
  } catch (error) {
    toast(`匯入失敗：${(error as Error).message}`);
  } finally {
    state.importing = false;
  }
}

const hasFiles = (ev: DragEvent) => !!ev.dataTransfer && [...ev.dataTransfer.types].includes("Files");
wrap.addEventListener("dragover", (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  wrap.classList.add("dropping");
});
wrap.addEventListener("dragleave", (ev) => {
  if (!wrap.contains(ev.relatedTarget as Node | null)) wrap.classList.remove("dropping");
});
wrap.addEventListener("drop", (ev) => {
  if (!hasFiles(ev)) return;
  ev.preventDefault();
  wrap.classList.remove("dropping");
  const file = ev.dataTransfer?.files[0];
  if (file) void importFile(file);
});
// A file dropped anywhere else must not make the browser leave the page.
for (const type of ["dragover", "drop"] as const)
  document.addEventListener(type, (ev) => {
    if (hasFiles(ev) && !(ev.target as HTMLElement).closest("#analysisText, #wrap")) ev.preventDefault();
  });
xmlFile.addEventListener("change", () => {
  const file = xmlFile.files?.[0];
  xmlFile.value = "";
  if (file) void importFile(file);
});
importModal.addEventListener("pointerdown", (ev) => {
  if (ev.target === importModal) closeImport();
});
document.addEventListener(
  "keydown",
  (ev) => {
    if (importModal.hidden) return;
    ev.stopPropagation();
    if (ev.key === "Escape" || ev.key === "Enter") {
      ev.preventDefault();
      closeImport();
    }
  },
  true,
);

document.addEventListener("click", (ev) => {
  requestAnimationFrame(fitMenus);
  const t = ev.target as HTMLElement;
  const btn = t.closest<HTMLElement>("button, [data-pick]");
  if (!t.closest(".tplwrap")) closeTplMenu();
  if (!t.closest(".dynpick")) closePops();
  if (!t.closest(".chordedit") && !t.closest("#chordBtn")) closeChordEditor();
  if (!t.closest(".pick")) {
    if (state.openMenu !== null) {
      state.openMenu = null;
      renderMixer();
    }
  }
  if (!btn) return;
  const d = btn.dataset;
  if (btn.closest("#markMenu")) closePops();
  if (d.analysis !== undefined) openAnalysis();
  else if (btn.id === "analysisCancel") closeAnalysis();
  else if (btn.id === "analysisAccept") acceptAnalysis();
  else if (btn.id === "importOk") closeImport();
  else if (d.file === "import") xmlFile.click();
  else if (d.file === "export") exportXml();
  else if (d.dur) setDuration(d.dur);
  else if (btn.id === "dotBtn") toggleDot();
  else if (btn.id === "tripletBtn") makeTriplet();
  else if (btn.id === "newBtn") {
    const menu = $("#tplMenu");
    menu.classList.toggle("on");
    btn.setAttribute("aria-expanded", String(menu.classList.contains("on")));
  } else if (d.tpl) location.search = `?t=${d.tpl}`;
  else if (btn.id === "concertBtn") {
    state.concert = !state.concert;
    btn.setAttribute("aria-pressed", String(state.concert));
    scheduleRender();
  } else if (btn.id === "inputBtn") toggleInput();
  else if (btn.id === "restBtn") {
    if (state.input) insertAt(state.input.part, state.input.staff, state.input.pos, null);
    else deleteSelected();
  } else if (d.acc) setAccidental(Number(d.acc) as -1 | 0 | 1);
  else if (btn.id === "respellBtn") respell();
  else if (d.tech) toggleTechnique(d.tech as TechKey);
  else if (d.mark) toggleNoteMark(d.mark);
  else if (d.range) {
    if (d.range === "slur") toggleRangeMark("slur");
    else toggleRangeMark("hairpin", { direction: d.range }, HAIRPIN_NAMES[d.range as keyof typeof HAIRPIN_NAMES]);
  } else if (btn.id === "chordBtn") openChordEditor();
  else if (btn.id === "lyricBtn") startLyric();
  else if (btn.id === "tempoBtn") editTempo();
  else if (btn.id === "markBtn") togglePop("markBtn", "markMenu");
  else if (btn.id === "dynBtn") togglePop("dynBtn", "dynMenu");
  else if (btn.id === "meterBtn") togglePop("meterBtn", "meterMenu");
  else if (btn.id === "keyBtn") togglePop("keyBtn", "keyMenu");
  else if (btn.id === "repBtn") togglePop("repBtn", "repMenu");
  else if (d.rep) {
    closePops();
    changeRepeat(d.rep);
  } else if (d.key !== undefined) {
    closePops();
    changeKey(Number(d.key));
  } else if (d.meterScope) {
    state.meterScope = d.meterScope as "all" | "from";
    renderMeterMenu();
  } else if (d.meter) {
    closePops();
    const [n, den] = d.meter.split("/").map(Number);
    changeMeter(n, den);
  } else if (d.dyn !== undefined) {
    closeDynMenu();
    setDynamic(d.dyn || null);
  } else if (d.dynmode) {
    setDynamicsSound(d.dynmode === "default" ? undefined : (d.dynmode as DynamicsMode));
    renderDynMenu();
  } else if (btn.id === "undoYou" || btn.id === "undoMineTool") undoMine();
  else if (btn.id === "redoMineTool") redoMine();
  else if (btn.id === "undoAgent") undoAgentBatch();
  else if (btn.id === "playBtn") void togglePlay();
  else if (btn.id === "stopBtn") stopPlay();
  else if (btn.id === "loopBtn") {
    state.loopOn = !state.loopOn;
    btn.setAttribute("aria-pressed", String(state.loopOn));
    state.workspace?.loop.setEnabled(state.loopOn);
  } else if (btn.id === "themeBtn") {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    scheduleRender();
  } else if (d.mode && !btn.hasAttribute("disabled")) {
    state.mode = d.mode as AgentMode;
    state.messages.push({ who: "you", text: state.mode === "live" ? "直接寫入吧。" : "先給我提議。" });
    refreshChat();
    refreshPanel();
  } else if (d.task) runTask(d.task);
  else if (d.ask) {
    ($("#chatInput") as HTMLInputElement).value = d.ask;
    $("#chatForm").dispatchEvent(new Event("submit", { cancelable: true }));
  } else if (btn.id === "acceptAll") agent.accept();
  else if (btn.id === "dropAll") agent.drop();
  else if (d.menu !== undefined) {
    state.openMenu = state.openMenu === d.menu ? null : d.menu;
    renderMixer();
  } else if (d.pick) {
    const [i, id] = d.pick.split(":");
    state.openMenu = null;
    void changeInstrument(Number(i), id as InstrumentId);
  } else if (d.mute) {
    const p = parts()[Number(d.mute)];
    project.setTrackMuted(p.trackId, !project.tracks.find((x) => x.id === p.trackId)!.muted);
    renderMixer();
  } else if (d.solo) {
    const p = parts()[Number(d.solo)];
    project.setTrackSolo(p.trackId, !project.tracks.find((x) => x.id === p.trackId)!.solo);
    renderMixer();
  } else if (btn.id === "addBar") resizePiece(1);
  else if (btn.id === "removeBar") resizePiece(-1);
});

document.addEventListener("input", (ev) => {
  const t = ev.target as HTMLInputElement;
  if (t.dataset.vol) {
    const p = parts()[Number(t.dataset.vol)];
    project.setTrackVolume(p.trackId, Number(t.value));
    t.style.setProperty("--v", `${(Number(t.value) / 1.4) * 100}%`);
  }
});

// Hold to hear and see the original instead of the proposal.
const peek = $("#peekBtn");
const setPeek = (on: boolean) => {
  if (state.showOriginal === on) return;
  state.showOriginal = on;
  scheduleRender();
};
peek.addEventListener("pointerdown", () => setPeek(true));
["pointerup", "pointerleave", "pointercancel"].forEach((e) => peek.addEventListener(e, () => setPeek(false)));

function runTask(id: string) {
  const task = TASKS.find((t) => t.id === id);
  if (!task || !state.mode || !scriptsFit()) return;
  state.messages.push({ who: "you", text: task.label === "長笛第 5–6 小節裝飾" ? "幫長笛第 5–6 小節加一點裝飾。" : `幫我寫${task.label}。` });
  refreshChat();
  void agent.run(task).then(renderPanel);
  refreshPanel();
}

$("#chatForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const field = $("#chatInput") as HTMLInputElement;
  const text = field.value.trim();
  if (!text) return;
  field.value = "";
  state.messages.push({ who: "you", text });
  if (!state.mode) state.messages.push({ who: "agent", text: "先在上面選我要「直接寫入」還是「先提議」。" });
  else if (!scriptsFit()) state.messages.push({ who: "agent", text: "這首不是 4/4，我的劇本是照 4/4 寫的，先不動。你可以改回 4/4，或自己寫。" });
  else {
    if (/推弦|滑音|搥|勾弦|悶音|顫音|技巧|bend|slide|vibrato|palm/i.test(text)) {
      state.messages.push({ who: "agent", text: agentTechniques() });
      refreshChat();
      return;
    }
    const task = matchTask(text);
    if (task && !agent.busy && !agent.proposal) {
      refreshChat();
      void agent.run(task).then(renderPanel);
      refreshPanel();
      return;
    }
    state.messages.push({
      who: "agent",
      text: agent.proposal
        ? "先處理上一個提議，再給我新的事。"
        : "我是寫好劇本的模擬 agent，現在會：寫大提琴低音線、小提琴對位、鋼琴和弦，或潤飾長笛第 5–6 小節。",
    });
  }
  refreshChat();
});

effect(() => {
  void project.cells.content.value;
  void spellingCell.value;
  void keyCell.value;
  void marksCell.value;
  void repeatsCell.value;
  void fretsCell.value;
  void partsCell.value;
  void others.value;
  scheduleRender();
});
effect(() => {
  void project.cells.historyEntries.value;
  renderHistory();
});
// Every change of the written Project (notes, marks that change sound, repeats, meter, tempo, mixer) goes on to the playback Project, at once.
effect(() => {
  void project.cells.revision.value;
  void project.cells.content.value;
  void repeatsCell.value;
  untracked(syncPlayback);
});
new ResizeObserver(() => scheduleRender()).observe(wrap);
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", scheduleRender);

// The parts of the top bar that depend on what the score holds, kept in step through an import, an undo and a redo.
effect(() => {
  const title = project.title;
  const ps = readParts(project);
  void partsCell.value;
  untracked(() => {
    $(".title").textContent = title;
    document.title = `${title} · Staffroom`;
    $("#concertBtn").hidden = !ps.some((p) => INSTRUMENTS[p.instrument].transpose % 12 !== 0);
    const hasGuitar = ps.some((p) => INSTRUMENTS[p.instrument].staves.some(isTab));
    document.querySelectorAll<HTMLElement>(".techgroup").forEach((el) => (el.hidden = !hasGuitar));
    renderChips();
  });
});
renderChips();
if (![...document.querySelectorAll<HTMLButtonElement>(".chips button")].some((b) => !b.hidden))
  state.messages.push({
    who: "agent",
    text: scriptsFit()
      ? "這個範本還沒有寫好的劇本；你可以先自己寫，或回到「小練習曲」看我怎麼一起編。"
      : "這首不是 4/4，我的劇本是照 4/4 寫的，先不提供；你可以自己寫，或回到「小練習曲」看我怎麼一起編。",
  });
refreshChat();
refreshPanel();
requestAnimationFrame(frame);

(async () => {
  await document.fonts.ready;
  scheduleRender();
  const status = $("#loadSt");
  try {
    const ps = parts();
    let done = 0;
    const zones = await Promise.all(
      ps.map(async (p) => {
        const z = await loadZones(context, p.instrument);
        done++;
        status.textContent = `載入音色 ${done}/${ps.length}`;
        return z;
      }),
    );
    ps.forEach((p, i) => project.setTrackSampler(p.trackId, { zones: zones[i] }));
    ps.forEach((_, i) => syncSound(i));
    project.clearHistory();
    state.playback = createPlayback(project);
    state.workspace = await Workspace.create(context, state.playback.project, { destination: context.destination });
    syncLoop();
    state.workspace.loop.setEnabled(true);
    // A new set of tracks (an import, or its undo) needs the playing graph rebuilt, which also stops playback.
    const playing = state.workspace;
    effect(() => {
      if (playing.cells.needsSync.value)
        untracked(() => {
          void playing
            .sync()
            .then(syncLoop)
            .catch((error: Error) => toast(`播放設定失敗：${error.message}`));
        });
    });
    status.textContent = "";
    status.hidden = true;
  } catch (error) {
    status.textContent = `音色載入失敗：${(error as Error).message}`;
  }
  refreshPanel();
})();

Object.assign(window, {
  __score: {
    project,
    parts,
    agent,
    get layout() {
      return state.layout;
    },
    get selection() {
      return state.selection;
    },
    /** The playback Project (the written one unrolled) and its plan. */
    get playback() {
      return state.playback && { project: state.playback.project, plan: state.playback.plan() };
    },
    /** Where playback is: the written beat and measure, and the played beat. */
    position() {
      const beat = writtenBeatNow();
      const here = beat === undefined ? undefined : locate(map(), beat);
      return { writtenBeat: beat, measure: here ? here.measure.index + 1 : undefined, shown: document.getElementById("pos")?.textContent };
    },
    measuresPerSystem,
  },
});

bindTempo();
bindMenus();
bindPointer();
bindKeyboard();
renderTemplateMenu();
