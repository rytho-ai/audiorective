/**
 * The toolbar's drop-down menus (dynamics, time signature, key, repeats and jumps), the template menu, and the edits their items make.
 *
 * Reads: the key, marks and repeats cells, the selection.
 */

import { agent, noteFitChange, proposals } from "../app/agent-session";
import { $ } from "../app/dom";
import { keyCell, map, marksCell, measures, mine, project, repeatsCell, scriptsFit, syncMine, template } from "../app/model";
import { selectedMeasure, selectedNotes } from "../app/selection";
import { endTriplet, state } from "../app/state";
import { YOU, setKey, setRepeat, setTimeSignature, trimRepeatMarks } from "../binding";
import { problemText } from "../repeat-text";
import { LEVELS } from "../score/dynamics";
import { GM_DRUMS, type DrumPiece } from "../score/drums";
import { MAJOR_KEYS, keyLabel, signatureText, tonicName } from "../score/key";
import { describeMeter, isThroughout, measureAtBeat, signatureName } from "../score/meter";
import { jumpText, marksAt } from "../score/repeat-edit";
import { type JumpKind, type MeasureMarks, playbackOrder } from "../score/repeats";
import { TEMPLATES } from "../templates";
import { refreshChat, refreshPanel, scheduleRender } from "./render-loop";
import { toast } from "./toast";

const MODE_NAMES: Record<string, string> = { default: "預設", velocity: "力度值", gain: "音量曲線", both: "兩者並用" };

/** The toolbar's drop-down menus: button id, menu id. At most one is open. */
const POPS = [
  ["markBtn", "markMenu"],
  ["kitBtn", "kitMenu"],
  ["dynBtn", "dynMenu"],
  ["meterBtn", "meterMenu"],
  ["keyBtn", "keyMenu"],
  ["repBtn", "repMenu"],
] as const;
/**
 * Keep every open drop-down inside the window: no taller than the room below it (it scrolls inside itself when it
 * has more), and moved left when it would pass the right edge.
 */
export function fitMenus() {
  document.querySelectorAll<HTMLElement>(".menu.on").forEach((el) => {
    el.style.maxHeight = "";
    el.style.left = "";
    const r = el.getBoundingClientRect();
    el.style.maxHeight = `${Math.max(140, Math.floor(innerHeight - r.top - 12))}px`;
    const over = r.right - (innerWidth - 8);
    if (over > 0) el.style.left = `${-Math.min(Math.ceil(over), Math.max(0, r.left - 8))}px`;
  });
}

export function closePops(except?: string) {
  for (const [button, menu] of POPS) {
    if (button === except) continue;
    $(`#${menu}`).classList.remove("on");
    $(`#${button}`).setAttribute("aria-expanded", "false");
  }
}
export function togglePop(button: string, menu: string) {
  closePops(button);
  const el = $(`#${menu}`);
  el.classList.toggle("on");
  $(`#${button}`).setAttribute("aria-expanded", String(el.classList.contains("on")));
}
export const closeDynMenu = () => closePops();

/** A small drawing of a piece's notehead (and the circle of an open hi-hat), the way the staff shows it. */
function headSvg(piece: DrumPiece): string {
  const head = {
    normal: `<ellipse cx="9" cy="9" rx="4.6" ry="3.3" transform="rotate(-20 9 9)" fill="currentColor"/>`,
    x: `<path d="M5.2 5.2l7.6 7.6M12.8 5.2l-7.6 7.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
    diamond: `<path d="M9 4.2l4.6 4.8L9 13.8 4.4 9z" fill="currentColor"/>`,
    triangle: `<path d="M9 4.4l5 8.8H4z" fill="currentColor"/>`,
  }[piece.notehead];
  const open = piece.articulation === "open" ? `<circle cx="9" cy="2.4" r="1.7" fill="none" stroke="currentColor" stroke-width="1.2"/>` : "";
  return `<svg width="22" height="18" viewBox="0 0 18 18" aria-hidden="true">${head}${open}</svg>`;
}

/** The 鼓件 menu: every piece of the kit, the highest on the staff first as on the page, with its notehead and its letter. */
export function renderKitMenu() {
  $("#kitMenu").innerHTML =
    `<p class="menuhead"><b>鼓件</b><span>放在游標處或換掉選取的音</span></p>` +
    [...GM_DRUMS]
      .reverse()
      .map(
        (p) =>
          `<button class="tool row" role="menuitem" data-kit="${p.keys[0]}" title="${p.name.en}（${p.shortcut}）">${headSvg(p)}${p.name.zh}<kbd>${p.shortcut}</kbd></button>`,
      )
      .join("");
}
export function renderDynMenu() {
  const current = marksCell.value.settings.dynamicsMode ?? "default";
  const here = (() => {
    const first = selectedNotes()?.notes[0];
    return first ? String(marksCell.value.notes[first.id]?.dynamic?.level ?? "") : "";
  })();
  $("#dynMenu").innerHTML =
    `<p class="menuhead">力度記號 <span>從選取的音開始</span></p>` +
    LEVELS.map((l) => `<button role="menuitem" data-dyn="${l}" aria-checked="${l === here}"><i class="dyn">${l}</i></button>`).join("") +
    `<button role="menuitem" data-dyn="">清除力度</button>` +
    `<p class="menuhead">發聲方式 <span>整首歌一起</span></p>` +
    Object.entries(MODE_NAMES)
      .map(([id, name]) => `<button role="menuitemradio" data-dynmode="${id}" aria-checked="${id === current}">${name}</button>`)
      .join("") +
    `<p class="menunote">預設：跨音符的力度走力度值，單一長音上的漸強走音量曲線。</p>`;
}

// ---------------------------------------------------------------- time signature
const ANALYSIS_ITEM = `<button class="analysisitem" role="menuitem" data-analysis>從分析結果提議…</button>`;
const METERS: readonly [number, number][] = [
  [2, 4],
  [3, 4],
  [4, 4],
  [6, 8],
  [12, 8],
];

/** The piece's meter in words: "4/4" or "4/4，第 5 小節起 6/8". */
export function meterWords(): string {
  const { initial, changes } = describeMeter(map());
  return [signatureName(initial[0], initial[1])]
    .concat(changes.map((c) => `第 ${(measureAtBeat(map(), c.beat)?.index ?? 0) + 1} 小節起 ${signatureName(c.numerator, c.denominator)}`))
    .join("，");
}

export function renderMeterMenu() {
  const here = selectedMeasure();
  if (here === undefined && state.meterScope === "from") state.meterScope = "all";
  const bar = map().measures[here ?? 0];
  const shown = state.meterScope === "from" && here !== undefined ? bar : map().measures[0];
  $("#meterLabel").textContent = signatureName(shown.numerator, shown.denominator);
  const inForce = (n: number, d: number) =>
    state.meterScope === "from" && here !== undefined ? bar.numerator === n && bar.denominator === d : isThroughout(map(), n, d);
  $("#meterMenu").innerHTML =
    ANALYSIS_ITEM +
    `<p class="menuhead">套用範圍</p>` +
    `<button role="menuitemradio" data-meter-scope="all" aria-checked="${state.meterScope === "all"}">整首</button>` +
    `<button role="menuitemradio" data-meter-scope="from" aria-checked="${state.meterScope === "from"}"${here === undefined ? " disabled" : ""}>從選取的小節開始<span class="where">${here === undefined ? "先選一個小節" : `第 ${here + 1} 小節`}</span></button>` +
    `<p class="menuhead">拍號 <span>${meterWords()}</span></p>` +
    METERS.map(
      ([n, d]) =>
        `<button class="sigitem" role="menuitemradio" data-meter="${n}/${d}" aria-checked="${inForce(n, d)}"><span class="sig">${n}/${d}</span><em>${d === 8 ? "每拍三個八分音符" : "每拍一個四分音符"}</em></button>`,
    ).join("");
}

export function changeMeter(numerator: number, denominator: number) {
  if (agent.busy || proposals.open) return toast("先處理 Agent 的提議，再改拍號");
  const here = selectedMeasure();
  const fromMeasure = state.meterScope === "from" && here !== undefined ? here + 1 : undefined;
  const fitBefore = scriptsFit();
  try {
    project.edit(
      `拍號 ${signatureName(numerator, denominator)}`,
      () => {
        setTimeSignature(project, { numerator, denominator, ...(fromMeasure ? { fromMeasure } : {}) });
        trimRepeatMarks(project);
      },
      { author: YOU },
    );
  } catch (error) {
    return toast((error as Error).message);
  }
  afterMeterChange(fitBefore);
  toast(
    fromMeasure ? `從第 ${fromMeasure} 小節起改成 ${signatureName(numerator, denominator)}` : `整首改成 ${signatureName(numerator, denominator)}`,
  );
}

/** What follows any change of meter: the loop, the person's selection and the agent's scripts, which are written for 4/4. */
export function afterMeterChange(fitBefore: boolean) {
  state.selection = null;
  state.input = null;
  endTriplet();
  syncMine(null, []);
  mine.point(null);
  noteFitChange(fitBefore);
  refreshChat();
  refreshPanel();
  scheduleRender();
}

// ---------------------------------------------------------------- repeats and jumps
/** The measures the 反覆 menu acts on: those the selected notes start in, or the one the cursor or selected rest is in. */
function repeatTarget(): { from: number; to: number } | undefined {
  const chosen = selectedNotes();
  if (chosen) {
    const bars = chosen.notes.map((n) => measureAtBeat(map(), n.start)?.index ?? 0);
    return { from: Math.min(...bars), to: Math.max(...bars) };
  }
  const one = selectedMeasure();
  return one === undefined ? undefined : { from: one, to: one };
}

/** How the repeat marks play, and what is wrong with them. */
const repeatPlan = () => playbackOrder(measures(), repeatsCell.value);

const JUMPS: readonly JumpKind[] = ["dc", "dcAlFine", "dcAlCoda", "ds", "dsAlFine", "dsAlCoda"];
const barsText = (r: { from: number; to: number }) => (r.from === r.to ? `第 ${r.from + 1} 小節` : `第 ${r.from + 1}–${r.to + 1} 小節`);

export function renderRepeatMenu() {
  const target = repeatTarget();
  const { problems } = repeatPlan();
  const first = target ? marksAt(repeatsCell.value, target.from) : {};
  const last = target ? marksAt(repeatsCell.value, target.to) : {};
  const off = target ? "" : " disabled";
  const item = (action: string, label: string, on: boolean, note = "") =>
    `<button class="repitem" role="menuitemcheckbox" data-rep="${action}" aria-checked="${on}"${off}><span>${label}</span>${note ? `<em>${note}</em>` : ""}</button>`;
  const times = last.endRepeat ? (last.endRepeat.times ?? 2) : 0;
  const endingOf = (n: number) => !!first.volta && first.volta.passes.length === 1 && first.volta.passes[0] === n;
  $("#repMenu").innerHTML =
    `<p class="menuhead">反覆 <span>${target ? barsText(target) : "先選一個小節"}</span></p>` +
    (problems.length ? `<p class="repwarn">${problems.length} 個問題，看譜上方的提示</p>` : "") +
    item("start", "開始反覆", !!first.startRepeat, "|:") +
    [2, 3, 4].map((n) => item(`end:${n}`, `結束反覆，共 ${n} 次`, times === n, ":|")).join("") +
    `<p class="menuhead">結尾括號 <span>蓋住所選的小節</span></p>` +
    item("volta:1", "第 1 結尾", endingOf(1), "1.") +
    item("volta:2", "第 2 結尾", endingOf(2), "2.") +
    item("volta:0", "清除結尾括號", false) +
    `<p class="menuhead">記號</p>` +
    item("segno", "Segno", !!first.segno, "所選第一小節") +
    item("coda", "Coda", !!first.coda, "所選第一小節") +
    item("fine", "Fine", !!last.fine, "所選最後小節") +
    item("toCoda", "To Coda", !!last.toCoda, "所選最後小節") +
    `<p class="menuhead">跳回 <span>在所選最後小節的結尾</span></p>` +
    JUMPS.map((kind) => item(`jump:${kind}`, jumpText(kind), last.jump === kind)).join("") +
    `<p class="menuhead">清除</p>` +
    `<button class="repitem" role="menuitem" data-rep="clear"${off}><span>清除所選小節的反覆記號</span></button>`;
  const banner = $("#repBanner");
  banner.hidden = !problems.length;
  banner.innerHTML = problems.length
    ? `<b>反覆記號有問題，播放先照譜面順序、忽略有問題的部分</b><ul>${problems.map((p) => `<li>${problemText(p)}</li>`).join("")}</ul>`
    : "";
}

/** One 反覆 menu choice, written as one undo step by the person. See the menu for what each action means. */
export function changeRepeat(action: string) {
  const range = repeatTarget();
  if (!range) return toast("先選一個小節：點一顆音或休止符");
  const { from, to } = range;
  const marks = repeatsCell.value;
  const next = new Map<number, MeasureMarks>();
  const get = (m: number) => next.get(m) ?? { ...marksAt(marks, m) };
  const put = (m: number, patch: (cur: MeasureMarks) => MeasureMarks) => next.set(m, patch(get(m)));
  const without = <K extends keyof MeasureMarks>(cur: MeasureMarks, key: K): MeasureMarks => {
    const copy = { ...cur };
    delete copy[key];
    return copy;
  };
  const [kind, arg] = action.split(":");
  let label = "反覆記號";
  const flag = (key: "startRepeat" | "segno" | "coda" | "fine" | "toCoda", at: number, name: string) => {
    const on = !!marksAt(marks, at)[key];
    label = on ? `取消${name}` : name;
    put(at, (cur) => (on ? without(cur, key) : { ...cur, [key]: true }));
  };
  if (kind === "start") flag("startRepeat", from, "開始反覆");
  else if (kind === "segno") flag("segno", from, "Segno");
  else if (kind === "coda") flag("coda", from, "Coda");
  else if (kind === "fine") flag("fine", to, "Fine");
  else if (kind === "toCoda") flag("toCoda", to, "To Coda");
  else if (kind === "end") {
    const times = Number(arg);
    const same = marksAt(marks, to).endRepeat?.times === times;
    label = same ? "取消結束反覆" : `結束反覆 ${times} 次`;
    put(to, (cur) => (same ? without(cur, "endRepeat") : { ...cur, endRepeat: { times } }));
  } else if (kind === "volta") {
    // Any ending that touches the chosen measures goes first; then the new one covers exactly them.
    for (let m = 0; m < measures(); m++) {
      const v = marksAt(marks, m).volta;
      if (v && m <= to && m + (v.measures ?? 1) - 1 >= from) put(m, (cur) => without(cur, "volta"));
    }
    const pass = Number(arg);
    const same = pass > 0 && marksAt(marks, from).volta?.passes.length === 1 && marksAt(marks, from).volta?.passes[0] === pass;
    if (pass > 0 && !same) {
      put(from, (cur) => ({ ...cur, volta: { passes: [pass], measures: to - from + 1 } }));
      // A first ending closes with the repeat bar, so give it one unless the last measure already has it.
      if (pass === 1 && !marksAt(marks, to).endRepeat) put(to, (cur) => ({ ...cur, endRepeat: { times: 2 } }));
    }
    label = pass === 0 || same ? "清除結尾括號" : `第 ${pass} 結尾`;
  } else if (kind === "jump") {
    const same = marksAt(marks, to).jump === arg;
    label = same ? "取消跳回" : jumpText(arg as JumpKind);
    put(to, (cur) => (same ? without(cur, "jump") : { ...cur, jump: arg as JumpKind }));
  } else if (kind === "clear") {
    label = "清除反覆記號";
    for (let m = from; m <= to; m++) next.set(m, {});
  }
  project.edit(
    label,
    () => {
      for (const [m, value] of next) setRepeat(project, { measure: m + 1, marks: value, clear: !Object.keys(value).length });
    },
    { author: YOU },
  );
  scheduleRender();
}

// ---------------------------------------------------------------- key signature
export function renderKeyMenu() {
  const key = keyCell.value;
  $("#keyLabel").textContent = tonicName(key.fifths, key.mode) + (key.mode === "minor" ? "m" : "");
  $("#keyMenu").innerHTML =
    ANALYSIS_ITEM +
    `<p class="menuhead">調號 <span>整首，${keyLabel(key)}</span></p>` +
    MAJOR_KEYS.map(
      (f) =>
        `<button class="sigitem" role="menuitemradio" data-key="${f}" aria-checked="${f === key.fifths && key.mode !== "minor"}"><span class="sig">${tonicName(f)}</span><em>${signatureText(f)}</em></button>`,
    ).join("") +
    `<p class="menunote">移調樂器（單簧管、小號）會畫出自己的調號。</p>`;
}

export function changeKey(fifths: number) {
  const key = keyCell.value;
  if (key.fifths === fifths && key.mode !== "minor") return;
  project.edit(`調號 ${tonicName(fifths)}`, () => void setKey(project, { fifths, mode: "major" }), { author: YOU });
  toast(`調號改成 ${keyLabel({ fifths, mode: "major" })}`);
  scheduleRender();
}

export function closeTplMenu() {
  $("#tplMenu").classList.remove("on");
  $("#newBtn").setAttribute("aria-expanded", "false");
}

/** Fill the template menu: the templates, then import and export. */
export function renderTemplateMenu() {
  $("#tplMenu").innerHTML =
    TEMPLATES.map(
      (t) => `<button role="menuitem" data-tpl="${t.id}" aria-checked="${t.id === template.id}"><b>${t.name}</b><span>${t.hint}</span></button>`,
    ).join("") +
    `<p class="menunote">換範本會開一份新的樂譜，目前的改動不會保留。</p>
  <div class="menusep"></div>
  <button role="menuitem" class="fileitem" data-file="import"><b>匯入 MusicXML…</b><span>.musicxml、.xml 或 .mxl；也可以把檔案拖到譜上。Ctrl Z 可以撤回</span></button>
  <button role="menuitem" class="fileitem" data-file="export"><b>匯出 MusicXML</b><span>下載成「標題.musicxml」，可以用其他記譜軟體開啟</span></button>`;
}

/** Keep open menus inside the window as it resizes or scrolls. */
export function bindMenus() {
  window.addEventListener("resize", fitMenus);
  window.addEventListener("scroll", fitMenus, { passive: true });
}
