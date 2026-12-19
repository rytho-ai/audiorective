import "./style.css";
import { effect, untracked } from "@audiorective/core";
import { Workspace } from "@audiorective/daw/runtime";
import { selectionFor, selectionsOf } from "@audiorective/daw/selection";
import { ScriptedAgent, TASKS, matchTask, type AgentMode } from "./agent";
import {
  AGENT,
  YOU,
  fretsExt,
  measureMapOf,
  midiClip,
  partsExt,
  readParts,
  spellingExt,
  keyExt,
  marksExt,
  readOperation,
  proposeKeyAndMeterOperation,
  setKey,
  setKeyOperation,
  setDynamicsMode,
  setMark,
  setMarkOperation,
  setTimeSignature,
  setTimeSignatureOperation,
  syncScore,
  writeRangeOperation,
  midiClipsOf,
  lyricOf,
  setLyric,
  repeatsExt,
  setRepeat,
  setRepeatOperation,
  trimRepeatMarks,
  setTempo,
  setTempoOperation,
  createPlayback,
  applyScoreDoc,
  exportScore,
  exportMusicXmlOperation,
  instrumentsOf,
  type PlaybackMirror,
} from "./binding";
import { readMusicXmlFile } from "./mxl";
import { exportFileName, isApproximated, summarizeDropped } from "./import-report";
import { importMusicXml, type ImportResult } from "./score/musicxml";
import { CHORD_MARK, appRegistry } from "./app-marks";
import { LEVELS } from "./score/dynamics";
import { problemText } from "./repeat-text";
import { jumpText, marksAt } from "./score/repeat-edit";
import { MAX_BPM, MIN_BPM, bpmText, clampBpm } from "./score/tempo";
import { writtenAt } from "./score/unroll";
import { playbackOrder, type JumpKind, type MeasureMarks } from "./score/repeats";
import { lineOf, lyricStep, lyricTargets, type LyricKey } from "./score/lyrics";
import { loadZones } from "./samples";
import { INSTRUMENTS, isTab, type InstrumentId } from "./score/instruments";
import {
  TICKS_PER_BEAT,
  beatsOf,
  describeMeter,
  isThroughout,
  locate,
  measureAtBeat,
  measureAtTick,
  measureSpan,
  signatureName,
  toBeats,
  toTicks,
} from "./score/meter";
import { DURATIONS, clearSpan, pitchForLetter, pitchName, spell, type SourceNote, type Spelling } from "./score/notation";
import { MAJOR_KEYS, keyLabel, signatureText, tonicName } from "./score/key";
import type { KeyAndMeterProposal } from "./score/analysis";
import { onStaff, staffMiddle } from "./score/staff";
import { withNoteMark, type DynamicsMode } from "./score/marks";
import { TEMPLATES, createScore } from "./templates";
import { LYRIC_LINE, measuresPerSystem, renderScore, xAt, type Layout, type RenderPart } from "./render";

// ---------------------------------------------------------------- model
const templateId = new URLSearchParams(location.search).get("t") ?? "demo";
const { project, template } = createScore(templateId);
let concert = false;
const spellingCell = project.extension(spellingExt);
const fretsCell = project.extension(fretsExt);
const marksCell = project.extension(marksExt);
const repeatsCell = project.extension(repeatsExt);
const keyCell = project.extension(keyExt);
const registry = appRegistry();
const scoreEnv = () => ({ registry, beatsPerSecond: project.tempoMap.initialBpm / 60 });
/** Keep a part's note expressions and velocities (the sound its marks call for) in step with them; call inside the edit. */
function syncSound(part: number) {
  const p = readParts(project)[part];
  const clip = p ? midiClip(project, p.clipId) : undefined;
  syncScore(project, scoreEnv(), clip ? [clip] : []);
}
project.operations.register(setMarkOperation(midiClipsOf, scoreEnv));
project.operations.register(setRepeatOperation());
project.operations.register(setTempoOperation(scoreEnv));
project.operations.register(readOperation(scoreEnv));
project.operations.register(writeRangeOperation(scoreEnv));
project.operations.register(setTimeSignatureOperation());
project.operations.register(setKeyOperation());
project.operations.register(proposeKeyAndMeterOperation());
project.operations.register(exportMusicXmlOperation());
const partsCell = project.extension(partsExt);
const mine = selectionFor(project, YOU);
const others = selectionsOf(project);
const context = new AudioContext({ latencyHint: "interactive" });
let workspace: Workspace | undefined;
/**
 * What plays is a second Project: the written one with its repeats and jumps unrolled (see binding/playback.ts).
 * The Workspace plays it; the written Project is what the person edits and what is saved.
 */
let playback: PlaybackMirror | undefined;

/** `anchor` is the note a Shift+click range grows from; `ids` then holds every note between the anchor and the clicked note. */
type NoteSel = { kind: "notes"; part: number; staff: number; ids: string[]; anchor?: string };
type RestSel = { kind: "rest"; part: number; staff: number; start: number };
let selection: NoteSel | RestSel | null = null;
let input: { part: number; staff: number; pos: number; string: number } | null = null;
let duration = "q";
let dotted = false;
let mode: AgentMode | null = null;
let showOriginal = false;
const recentAgent = new Map<string, number>();
const lastPitch = new Map<string, number>();
let layout: Layout | undefined;

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const wrap = $("#wrap");
const scoreHost = $("#score");
const overlay = $("#overlay");

const parts = () => readParts(project);
/** Mirror "you"'s note selection into the Project's per-writer selection. */
function syncMine(part: number | null, ids: readonly string[]) {
  const clipId = part === null ? undefined : parts()[part]?.clipId;
  mine.selectClipNotes(clipId ? ids.map((noteId) => ({ clipId, noteId })) : []);
}
/** The piece's measures: the Project's meter laid over the parts' length. */
const map = () => measureMapOf(project, parts());
const measures = () => map().measures.length;
/** Written pitch = sounding + shift for this part, as currently drawn. */
const shiftOf = (part: number) => layout?.shift[part] ?? INSTRUMENTS[parts()[part].instrument].transpose;
const tabOf = (part: number, staff: number) => {
  const spec = INSTRUMENTS[parts()[part].instrument].staves[staff];
  return spec && isTab(spec) ? spec.tab : undefined;
};
/**
 * A triplet being entered: the cursor fills `unit` ticks at a time until `end`, then the value the person had comes back
 * (Ctrl+3 as in MuseScore, or Alt+3). While it runs, `duration` shows the unit's note (an eighth for an eighth triplet).
 */
let tripletRun: { end: number; unit: number; restore: { duration: string; dotted: boolean } } | null = null;
/** Length in beats of the next entry: the triplet's unit while one is being entered, otherwise the palette value. */
const noteLength = () => (tripletRun ? tripletRun.unit / TICKS_PER_BEAT : DURATIONS[duration] * (dotted ? 1.5 : 1));
/** Stop entering a triplet and bring the palette value back. */
function endTriplet() {
  if (!tripletRun) return;
  ({ duration, dotted } = tripletRun.restore);
  tripletRun = null;
}

// ---------------------------------------------------------------- agent
type Message = { who: "you" | "agent"; text: string; actions?: boolean };
const messages: Message[] = [{ who: "agent", text: "我在這。先在上面選我要「直接寫入」還是「先提議」，再告訴我要做什麼，或點下面的建議。" }];
const agent = new ScriptedAgent({
  project,
  parts,
  measures,
  span: (m) => measureSpan(map(), m),
  mode: () => mode ?? "propose",
  say: (text) => {
    messages.push({ who: "agent", text, actions: !!agent.proposal });
    renderChat();
  },
  changed: (info) => {
    const now = performance.now();
    info?.noteIds.forEach((id) => recentAgent.set(id, now));
    if (info?.noteIds.length) setTimeout(scheduleRender, 2600);
    scheduleRender();
    renderPanel();
  },
});

// ---------------------------------------------------------------- render
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    render();
  });
}

function paint() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return { ink: v("--ink"), you: v("--you"), agent: v("--agent"), muted: v("--rest") };
}

function renderParts(): RenderPart[] {
  const proposal = showOriginal ? undefined : agent.proposal;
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
  for (const [id, t] of recentAgent) if (now - t < 2500) agentNotes.add(id);
  for (const p of rp) for (const n of p.notes) if (n.id.startsWith("p:")) agentNotes.add(n.id);
  layout = renderScore(scoreHost, {
    parts: rp,
    map: map(),
    width,
    spelling: spellingCell.value,
    frets: fretsCell.value,
    marks: marksCell.value,
    repeats: repeatsCell.value,
    registry,
    key: keyCell.value.fifths,
    concert,
    selected: new Set(selection?.kind === "notes" ? selection.ids : []),
    agentNotes,
    paint: paint(),
    ...(lyricEntry ? { lyricEdit: { part: lyricEntry.part, verses: lyricEntry.verses, noteId: lyricEntry.noteId, verse: lyricEntry.verse } } : {}),
  });
  wrap.style.height = `${layout.height}px`;
  fitMenus();
  renderOverlay();
  renderStatus();
  placeLyricField();
}

function staffBox(part: number, staff: number, measure: number) {
  return layout?.staves.find((s) => s.part === part && s.staff === staff && s.measure === measure);
}
function partBox(part: number, measure: number) {
  const boxes = layout?.staves.filter((s) => s.part === part && s.measure === measure) ?? [];
  if (!boxes.length) return undefined;
  return { x: boxes[0].x, width: boxes[0].width, top: Math.min(...boxes.map((b) => b.top)), bottom: Math.max(...boxes.map((b) => b.bottom)) };
}

function renderOverlay() {
  if (!layout) return;
  const html: string[] = [];
  for (const label of layout.labels) {
    html.push(`<div class="plabel" style="top:${label.y}px;width:${layout.gutter - 8}px">${label.text}</div>`);
  }
  // rest selection
  if (selection?.kind === "rest") {
    const hit = layout.hits.find(
      (h) => h.part === selection!.part && h.staff === selection!.staff && h.rest && h.start === (selection as RestSel).start,
    );
    const box = hit && staffBox(hit.part, hit.staff, hit.measure);
    if (hit && box)
      html.push(`<div class="selbox" style="left:${hit.x - 12}px;top:${box.top - 6}px;width:24px;height:${box.bottom - box.top + 12}px"></div>`);
  }
  // input cursor
  if (input) {
    const at = xAt(layout, input.pos);
    const box = staffBox(input.part, input.staff, measureAtTick(map(), input.pos)?.index ?? 0);
    if (at && box && box.tab) {
      const lines = tabOf(input.part, input.staff)?.length ?? 6;
      const y = box.top + ((box.bottom - box.top) / (lines - 1)) * (input.string - 1);
      html.push(`<div class="incursor" style="left:${at.x - 10}px;top:${y - 9}px;height:18px;width:20px"></div>`);
    } else if (at && box)
      html.push(`<div class="incursor" style="left:${at.x - 9}px;top:${box.top - 14}px;height:${box.bottom - box.top + 28}px"></div>`);
  }
  // proposals
  const proposal = agent.proposal;
  if (proposal && !showOriginal) {
    // One box and one ✓ ✕ per measure, covering every part the proposal changes there.
    const ps = parts();
    const byMeasure = new Map<number, { x: number; width: number; top: number; bottom: number }>();
    for (const [clipId, ms] of proposal.byClip) {
      const part = ps.findIndex((p) => p.clipId === clipId);
      for (const m of ms.keys()) {
        const b = partBox(part, m);
        if (!b) continue;
        const u = byMeasure.get(m);
        byMeasure.set(m, u ? { ...u, top: Math.min(u.top, b.top), bottom: Math.max(u.bottom, b.bottom) } : { ...b });
      }
    }
    for (const [m, b] of byMeasure) {
      html.push(`<div class="propbox" style="left:${b.x + 2}px;top:${b.top - 22}px;width:${b.width - 4}px;height:${b.bottom - b.top + 36}px"></div>`);
      html.push(
        `<div class="propchip" style="left:${b.x + b.width - 62}px;top:${b.top - 38}px"><button data-accept="${m}" title="接受這一小節">✓</button><button data-drop="${m}" title="拒絕這一小節">✕</button></div>`,
      );
    }
  }
  // agent pointer
  const ap = others.value[AGENT]?.pointer;
  if (ap && agent.busy) {
    const part = parts().findIndex((p) => p.trackId === ap.trackId);
    const b = partBox(part, measureAtBeat(map(), ap.beat)?.index ?? 0);
    if (b)
      html.push(
        `<div class="agentcur" style="left:${b.x + 3}px;top:${b.top - 16}px;width:${b.width - 6}px;height:${b.bottom - b.top + 32}px"><span>Agent</span></div>`,
      );
  }
  html.push(`<div class="playhead" id="playhead"></div>`);
  overlay.innerHTML = html.join("");
}

const DUR_NAME: Record<string, string> = {
  "64": "六十四分音符",
  "32": "三十二分音符",
  "16": "十六分音符",
  "8": "八分音符",
  q: "四分音符",
  h: "二分音符",
  w: "全音符",
};
/** "Flute · bar 3 beat 2" for a tick position; beats count in the meter's own unit (dotted quarters in 6/8). */
function where(part: number, ticks: number) {
  const bar = measureAtTick(map(), ticks) ?? map().measures[0];
  const beat = (ticks - bar.startTick) / bar.beatTicks + 1;
  return `${INSTRUMENTS[parts()[part].instrument].name} · 第 ${bar.index + 1} 小節第 ${Number.isInteger(beat) ? beat : beat.toFixed(2).replace(/0$/, "")} 拍`;
}
/** The key signature a part is drawn in, as the layout shows it. */
const keyOf = (part: number) => layout?.keys[part] ?? keyCell.value.fifths;
const isBlackKey = (pitch: number) => [1, 3, 6, 8, 10].includes(((pitch % 12) + 12) % 12);
function noteName(part: number, pitch: number, id: string) {
  const shift = shiftOf(part);
  const written = pitchName(pitch + shift, spellingCell.value[id], keyOf(part));
  const f = layout?.fingering.get(id);
  return `${written}${shift % 12 !== 0 ? `（實際 ${pitchName(pitch, spellingCell.value[id], keyCell.value.fifths)}）` : ""}${f ? ` · 第 ${f.string} 弦 ${f.fret} 格` : ""}`;
}
function renderStatus() {
  const el = $("#selinfo");
  const valueName = `${dotted ? "附點" : ""}${DUR_NAME[duration]}${tripletRun ? "三連音" : ""}`;
  if (lyricEntry)
    el.textContent = `歌詞輸入 · ${INSTRUMENTS[parts()[lyricEntry.part].instrument].name} · 第 ${lyricEntry.verse + 1} 段 · 空白鍵＝下一個音，連字號＝這個字還沒完，Enter／↓＝下一段，↑＝上一段，Esc＝結束`;
  else if (input && tabOf(input.part, input.staff))
    el.textContent = `輸入模式 · ${where(input.part, input.pos)} · 第 ${input.string} 弦 · ${valueName} · 數字鍵輸入格數，↑↓ 換弦，+ 變短、− 變長`;
  else if (input) el.textContent = `輸入模式 · ${where(input.part, input.pos)} · ${valueName} · 按 A–G 輸入`;
  else if (selection?.kind === "notes") {
    const sel = selection;
    const clip = midiClip(project, parts()[sel.part]?.clipId ?? "");
    const notes = clip?.midi.notes.value.filter((n) => sel.ids.includes(n.id!)) ?? [];
    el.textContent = notes.length
      ? `${where(sel.part, toTicks(notes[0].start))} · ${notes.length > 5 ? `選了 ${notes.length} 個音` : notes.map((n) => noteName(sel.part, n.pitch, n.id)).join("、")} · ${notes[0].duration} 拍${markWords(notes[0].id).length ? ` · ${markWords(notes[0].id).join("、")}` : ""}`
      : "點一顆音符開始編輯";
  } else if (selection?.kind === "rest") el.textContent = `${where(selection.part, selection.start)} · 休止符 · 按 A–G 填入音符`;
  else el.textContent = "點一顆音符或休止符開始編輯，按 N 進入輸入模式";
  document.querySelectorAll<HTMLButtonElement>("[data-dur]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.dur === duration)));
  $("#dotBtn").setAttribute("aria-pressed", String(dotted));
  $("#tripletBtn").setAttribute("aria-pressed", String(!!tripletRun));
  const marks = selection?.kind === "notes" ? marksCell.value.notes[selection.ids[0]] : undefined;
  const guitarSelected = selection?.kind === "notes" && !!INSTRUMENTS[parts()[selection.part].instrument].staves.find(isTab);
  document.querySelectorAll<HTMLButtonElement>("[data-tech]").forEach((b) => {
    const kind = b.dataset.tech as TechKey;
    b.setAttribute("aria-pressed", String(!!marks?.[TECH_MARK[kind]]));
    b.disabled = !guitarSelected;
    if (kind === "bend") {
      const semitones = marks?.["guitar.bend"]?.semitones;
      b.querySelector("span")!.textContent = semitones === 1 ? "推弦 ½" : semitones === 2 ? "推弦 全" : "推弦";
    }
  });
  const chosen = selectedNotes();
  document.querySelectorAll<HTMLButtonElement>("[data-mark]").forEach((b) => {
    b.disabled = !chosen;
    b.setAttribute("aria-pressed", String(!!chosen && chosen.notes.every((n) => !!marksCell.value.notes[n.id]?.[b.dataset.mark!])));
  });
  const range = selectedRange();
  document.querySelectorAll<HTMLButtonElement>("[data-range]").forEach((b) => {
    const kind = b.dataset.range!;
    b.disabled = !range;
    const mark = kind === "slur" ? "slur" : "hairpin";
    b.setAttribute(
      "aria-pressed",
      String(
        !!range &&
          marksCell.value.ranges.some(
            (r) => r.mark === mark && r.from === range.from && r.to === range.to && (kind === "slur" || r.data.direction === kind),
          ),
      ),
    );
  });
  ($("#chordBtn") as HTMLButtonElement).disabled = !chosen;
  ($("#lyricBtn") as HTMLButtonElement).disabled = !chosen;
  $("#lyricBtn").setAttribute("aria-pressed", String(!!lyricEntry));
  $("#dynBtn").toggleAttribute("disabled", !chosen);
  $("#dynBtn").setAttribute("aria-pressed", String(!!chosen && !!marksCell.value.notes[chosen.notes[0].id]?.dynamic));
  renderDynMenu();
  renderMeterMenu();
  renderKeyMenu();
  renderRepeatMenu();
  renderTempo();
  $("#inputBtn").setAttribute("aria-pressed", String(!!input));
}

/** What is written on a note, in the words a player uses. */
function markWords(id: string): string[] {
  const out = Object.entries(marksCell.value.notes[id] ?? {}).map(([mark, data]) => {
    if (mark === "dynamic") return String(data.level);
    if (mark === CHORD_MARK) return String(data.symbol);
    if (mark.startsWith("guitar.")) return TECH_NAMES[mark.slice(7) as TechKey] ?? mark;
    return MARK_NAMES[mark] ?? registry.get(mark)?.describe(data) ?? mark;
  });
  for (const r of marksCell.value.ranges)
    if (r.from === id || r.to === id)
      out.push(
        `${r.mark === "hairpin" ? HAIRPIN_NAMES[r.data.direction as keyof typeof HAIRPIN_NAMES] : (MARK_NAMES[r.mark] ?? r.mark)}${r.from === id ? "（起）" : "（止）"}`,
      );
  return out;
}

// ---------------------------------------------------------------- toast
let toastTimer = 0;
function toast(text: string) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove("on"), 3400);
}

// ---------------------------------------------------------------- edits (author: you)
function partClip(part: number) {
  const p = parts()[part];
  const clip = p && midiClip(project, p.clipId);
  if (!p || !clip) throw new Error("missing part");
  return { p, clip };
}
function afterHumanEdit(part: number, starts: number[]) {
  const p = parts()[part];
  let dropped = false;
  for (const s of starts) dropped = agent.invalidate(p.clipId, measureAtBeat(map(), s)?.index ?? 0) || dropped;
  if (dropped) toast("你改了 Agent 提議中的小節，那一小節的提議作廢了");
  mine.point(input ? { trackId: p.trackId, beat: toBeats(input.pos) } : null);
}
function audition(part: number, pitches: number[]) {
  if (!workspace) return;
  void context.resume();
  const p = parts()[part];
  for (const pitch of pitches) {
    try {
      workspace.playNote(p.trackId, { pitch, velocity: 0.8 }).noteOff(context.currentTime + 0.45);
    } catch {
      /* instrument still loading */
    }
  }
}

function insertAt(part: number, staff: number, pos: number, pitch: number | null, fret?: { string: number; fret: number }) {
  const { p, clip } = partClip(part);
  const start = toBeats(pos);
  const end = map().totalBeats;
  const length = Math.min(noteLength(), end - start);
  if (length <= 0) return;
  project.edit(
    pitch == null
      ? "輸入休止符"
      : fret
        ? `輸入 ${fret.string} 弦 ${fret.fret} 格`
        : `輸入 ${pitchName(pitch + shiftOf(part), undefined, keyOf(part))}`,
    () => {
      clip.midi.edit((draft) => {
        clearSpan(draft, start, length, (n) => onStaff(p.instrument, staff, n.pitch));
        if (pitch != null) draft.push({ pitch, velocity: 0.78, start, duration: length });
      });
      if (pitch != null && fret) {
        const made = clip.midi.notes.value.find((n) => Math.abs(n.start - start) < 1e-9 && n.pitch === pitch);
        if (made) fretsCell.update((d) => void (d[made.id] = fret));
      }
      syncSound(part);
    },
    { author: YOU },
  );
  afterHumanEdit(part, [start]);
  if (pitch != null) {
    lastPitch.set(`${part}:${staff}`, pitch + shiftOf(part));
    const created = clip.midi.notes.value.find((n) => Math.abs(n.start - start) < 1e-9 && n.pitch === pitch);
    selection = created ? { kind: "notes", part, staff, ids: [created.id] } : null;
    syncMine(part, created ? [created.id] : []);
    audition(part, [pitch]);
  }
  if (input) input = { ...input, pos: Math.min(toTicks(end) - 1, pos + toTicks(length)) };
  if (tripletRun && (!input || input.pos >= tripletRun.end)) endTriplet();
  scheduleRender();
}

function changePitch(delta: number | ((pitch: number) => number), spellAs?: Spelling | null, label = "改音高") {
  if (selection?.kind !== "notes") return;
  const sel = selection;
  const { clip } = partClip(sel.part);
  const changed: number[] = [];
  const starts: number[] = [];
  project.edit(
    label,
    () => {
      clip.midi.edit((draft) => {
        for (const n of draft) {
          if (!sel.ids.includes(n.id!)) continue;
          n.pitch = Math.max(21, Math.min(108, typeof delta === "number" ? n.pitch + delta : delta(n.pitch)));
          changed.push(n.pitch);
          starts.push(n.start);
        }
      });
      const tuning = INSTRUMENTS[parts()[sel.part].instrument].staves.find(isTab)?.tab;
      if (tuning)
        fretsCell.update((d) => {
          for (const id of sel.ids) {
            const f = d[id] ?? layout?.fingering.get(id);
            const note = clip.midi.notes.value.find((n) => n.id === id);
            if (!f || !note) continue;
            const fret = note.pitch - tuning[f.string - 1];
            if (fret >= 0 && fret <= 20) d[id] = { string: f.string, fret };
            else delete d[id];
          }
        });
      if (spellAs !== undefined)
        spellingCell.update((d) => {
          for (const id of sel.ids) {
            if (spellAs) d[id] = spellAs;
            else delete d[id];
          }
        });
      syncSound(sel.part);
    },
    { author: YOU },
  );
  afterHumanEdit(sel.part, starts);
  audition(sel.part, changed);
  scheduleRender();
}

function changeDuration() {
  if (selection?.kind !== "notes") return;
  const sel = selection;
  const { p, clip } = partClip(sel.part);
  const notes = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id!));
  if (!notes.length) return;
  const start = notes[0].start;
  const end = map().totalBeats;
  // A member of a triplet keeps its two-thirds scale: an eighth key on a triplet note gives an eighth triplet.
  const inTriplet = !!layout?.hits.some((h) => h.part === sel.part && h.tuplet && h.noteIds.some((id) => sel.ids.includes(id)));
  const length = Math.min(noteLength() * (inTriplet ? 2 / 3 : 1), end - start);
  project.edit(
    "改時值",
    () => {
      clip.midi.edit((draft) => {
        // clear what the longer note now covers, then set every selected note's length
        clearSpan(draft, start + 1e-6, length - 1e-6, (n) => !sel.ids.includes(n.id!) && onStaff(p.instrument, sel.staff, n.pitch));
        for (const n of draft) if (sel.ids.includes(n.id!)) n.duration = length;
      });
      syncSound(sel.part);
    },
    { author: YOU },
  );
  afterHumanEdit(sel.part, [start]);
  scheduleRender();
}

function deleteSelected() {
  if (selection?.kind !== "notes") return;
  const sel = selection;
  const { clip } = partClip(sel.part);
  const starts = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id!)).map((n) => n.start);
  project.edit(
    "刪除音符",
    () => {
      clip.midi.edit((draft) => draft.splice(0, draft.length, ...draft.filter((n) => !sel.ids.includes(n.id!))));
      syncSound(sel.part);
    },
    { author: YOU },
  );
  afterHumanEdit(sel.part, starts);
  selection = starts.length ? { kind: "rest", part: sel.part, staff: sel.staff, start: toTicks(starts[0]) } : null;
  syncMine(null, []);
  scheduleRender();
}

function respell() {
  if (selection?.kind !== "notes") return;
  const sel = selection;
  const { clip } = partClip(sel.part);
  const shift = shiftOf(sel.part);
  const notes = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id!) && isBlackKey(n.pitch + shift));
  if (!notes.length) return toast("自然音沒有別的寫法");
  project.edit(
    "換寫法",
    () =>
      spellingCell.update((d) => {
        for (const n of notes) d[n.id] = spell(n.pitch + shift, d[n.id], keyOf(sel.part)).alter > 0 ? "flat" : "sharp";
      }),
    { author: YOU },
  );
  scheduleRender();
}

function setAccidental(alter: -1 | 0 | 1) {
  if (selection?.kind !== "notes") return;
  const sel = selection;
  const { clip } = partClip(sel.part);
  const spelling = spellingCell.value;
  const LETTER_PC = [0, 2, 4, 5, 7, 9, 11];
  const shift = shiftOf(sel.part);
  changePitch(
    (pitch) => {
      const s = spell(
        pitch + shift,
        spelling[clip.midi.notes.value.find((n) => n.pitch === pitch && sel.ids.includes(n.id!))?.id ?? ""],
        keyOf(sel.part),
      );
      return (s.octave + 1) * 12 + LETTER_PC[s.letter] + alter - shift;
    },
    alter > 0 ? "sharp" : alter < 0 ? "flat" : null,
    alter > 0 ? "加升記號" : alter < 0 ? "加降記號" : "還原記號",
  );
}

function enterLetter(letter: string) {
  if (selection?.kind === "rest" && !input) input = { part: selection.part, staff: selection.staff, pos: selection.start, string: 1 };
  if (input) {
    const p = parts()[input.part];
    const ref = lastPitch.get(`${input.part}:${input.staff}`) ?? staffMiddle(p.instrument, input.staff);
    insertAt(input.part, input.staff, input.pos, pitchForLetter(letter, ref) - shiftOf(input.part));
    return;
  }
  if (selection?.kind === "notes") {
    const shift = shiftOf(selection.part);
    changePitch((pitch) => pitchForLetter(letter, pitch + shift) - shift, null, `改成 ${letter.toUpperCase()}`);
  }
}

// Fret numbers typed on a tab staff: a second digit within 0.7 s makes a two-digit fret on the same note.
let lastFret: { at: number; digit: number; part: number; pos: number } | null = null;
function enterFret(digit: number) {
  if (!input) return;
  const tuning = tabOf(input.part, input.staff);
  if (!tuning) return;
  const now = performance.now();
  let fret = digit;
  let pos = input.pos;
  if (lastFret && now - lastFret.at < 700 && lastFret.part === input.part && lastFret.digit > 0 && lastFret.digit * 10 + digit <= 24) {
    fret = lastFret.digit * 10 + digit;
    pos = lastFret.pos;
    lastFret = null;
    // The first digit was already entered as its own note; take it back so the two digits are one step.
    project.undo({ author: YOU });
  } else lastFret = { at: now, digit, part: input.part, pos };
  input = { ...input, pos };
  insertAt(input.part, input.staff, pos, tuning[input.string - 1] + fret, { string: input.string, fret });
}

/** Move the selected guitar notes to the next string up or down, keeping their pitch. */
function moveString(dir: 1 | -1) {
  if (selection?.kind !== "notes") return;
  const sel = selection;
  const tuning = INSTRUMENTS[parts()[sel.part].instrument].staves.find(isTab)?.tab;
  if (!tuning) return toast("只有吉他和貝斯有弦可以換");
  const { clip } = partClip(sel.part);
  const next: Record<string, { string: number; fret: number }> = {};
  for (const id of sel.ids) {
    const f = fretsCell.value[id] ?? layout?.fingering.get(id);
    const note = clip.midi.notes.value.find((n) => n.id === id);
    if (!f || !note) continue;
    const string = f.string + dir;
    const fret = string >= 1 && string <= tuning.length ? note.pitch - tuning[string - 1] : -1;
    if (fret < 0 || fret > 20) return toast("那條弦彈不到這個音");
    next[id] = { string, fret };
  }
  project.edit("換弦", () => fretsCell.update((d) => Object.assign(d, next)), { author: YOU });
  scheduleRender();
}

function toggleInput() {
  if (input) {
    input = null;
    endTriplet();
  } else if (selection) {
    const sel = selection;
    let pos: number;
    if (sel.kind === "rest") pos = sel.start;
    else {
      const n = partClip(sel.part).clip.midi.notes.value.find((x) => sel.ids.includes(x.id));
      pos = n ? toTicks(n.start) : 0;
    }
    const f = sel.kind === "notes" ? (fretsCell.value[sel.ids[0]] ?? layout?.fingering.get(sel.ids[0])) : undefined;
    input = { part: sel.part, staff: sel.staff, pos, string: f?.string ?? 1 };
  } else input = { part: 0, staff: 0, pos: 0, string: 1 };
  const p = input && parts()[input.part];
  mine.point(input && p ? { trackId: p.trackId, beat: toBeats(input.pos) } : null);
  scheduleRender();
}

const TRIPLET_UNIT: Readonly<Record<number, { unit: number; code: string }>> = {
  12: { unit: 4, code: "32" },
  24: { unit: 8, code: "16" },
  48: { unit: 16, code: "8" },
  96: { unit: 32, code: "q" },
};

/**
 * Ctrl+3: turn a value into a triplet of the next shorter unit filling the same span (an eighth into sixteenth triplets,
 * a quarter into eighth triplets, a half into quarter triplets). A selected note keeps its pitch on the first unit and
 * becomes one undo step; the cursor then waits on the second unit and the next two entries fill the rest. A selected
 * rest, or the input cursor, starts the triplet with the palette value as the span. After the last unit the value the
 * person had comes back.
 */
function makeTriplet() {
  if (tripletRun) return toast("三連音輸入中：再輸入幾個音就會回到原本的音值");
  let where: { part: number; staff: number; pos: number };
  let span: number;
  const notes = selectedNotes();
  if (input) {
    where = input;
    span = toTicks(DURATIONS[duration] * (dotted ? 1.5 : 1));
  } else if (notes) {
    where = { part: notes.sel.part, staff: notes.sel.staff, pos: toTicks(notes.notes[0].start) };
    span = toTicks(notes.notes[0].duration);
  } else if (selection?.kind === "rest") {
    where = { part: selection.part, staff: selection.staff, pos: selection.start };
    span = toTicks(DURATIONS[duration] * (dotted ? 1.5 : 1));
  } else return toast("先選一個音或休止符，或按 N 進入輸入模式，再按 Ctrl 3 或 Alt 3");
  const triplet = TRIPLET_UNIT[span];
  if (!triplet) return toast(span === 6 || span === 3 ? "三十二分音符沒有更短的三連音可以寫" : "三連音從十六分、八分、四分或二分音符開始，不附點");
  const bar = measureAtTick(map(), where.pos);
  if (!bar || bar.compound) return toast("複合拍子（6/8、9/8、12/8）的八分音符本來就是一拍的三分之一，不需要三連音");
  if ((where.pos - bar.startTick) % span !== 0 || where.pos + span > bar.startTick + bar.ticks)
    return toast("三連音要從拍點開始，而且整組要放得進這一小節");
  const restore = { duration, dotted };
  const first = where.pos + (notes && !input ? triplet.unit : 0);
  if (notes && !input) {
    const { clip } = partClip(notes.sel.part);
    const ids = notes.notes.map((n) => n.id);
    project.edit(
      "三連音",
      () => {
        clip.midi.edit((draft) => {
          for (const n of draft) if (ids.includes(n.id!)) n.duration = triplet.unit / TICKS_PER_BEAT;
        });
        syncSound(notes.sel.part);
      },
      { author: YOU },
    );
    afterHumanEdit(notes.sel.part, [notes.notes[0].start]);
    lastPitch.set(`${where.part}:${where.staff}`, notes.notes[0].pitch + shiftOf(where.part));
  }
  tripletRun = { end: where.pos + span, unit: triplet.unit, restore };
  duration = triplet.code;
  dotted = false;
  input = { part: where.part, staff: where.staff, pos: first, string: input?.string ?? 1 };
  const p = parts()[where.part];
  mine.point({ trackId: p.trackId, beat: toBeats(first) });
  scheduleRender();
}

function moveSelection(dir: 1 | -1) {
  if (!layout) return;
  if (input) {
    const step = toTicks(noteLength());
    const max = map().totalTicks - 1;
    input = { ...input, pos: Math.max(0, Math.min(max, input.pos + dir * step)) };
    mine.point({ trackId: parts()[input.part].trackId, beat: toBeats(input.pos) });
    scheduleRender();
    return;
  }
  if (!selection) return;
  const sel = selection;
  const list = layout.hits.filter((h) => h.part === sel.part && h.staff === sel.staff).sort((a, b) => a.start - b.start);
  const at = list.findIndex((h) => (sel.kind === "notes" ? h.noteIds.some((id) => sel.ids.includes(id)) : h.rest && h.start === sel.start));
  const next = list[at + dir];
  if (!next) return;
  selectHit(next);
}

function selectHit(h: Layout["hits"][number], keyIndex?: number) {
  if (h.rest) {
    selection = { kind: "rest", part: h.part, staff: h.staff, start: h.start };
    syncMine(null, []);
    mine.point({ trackId: parts()[h.part].trackId, beat: toBeats(h.start) });
  } else {
    const ids = keyIndex === undefined ? h.noteIds.filter((id) => !id.startsWith("p:")) : [h.noteIds[keyIndex]].filter((id) => !id.startsWith("p:"));
    if (!ids.length) {
      toast("這是 Agent 的提議，還不在譜上：按小節右上角的 ✓ 接受或 ✕ 拒絕，或按 N 直接在這裡輸入蓋過它");
      return;
    }
    selection = { kind: "notes", part: h.part, staff: h.staff, ids, anchor: ids[0] };
    syncMine(h.part, ids);
    const clip = partClip(h.part).clip;
    audition(
      h.part,
      clip.midi.notes.value.filter((n) => ids.includes(n.id)).map((n) => n.pitch),
    );
  }
  scheduleRender();
}

// ---------------------------------------------------------------- guitar techniques
type TechKey = "bend" | "slide" | "legato" | "pm" | "vibrato";
const TECH_MARK: Record<TechKey, string> = {
  bend: "guitar.bend",
  slide: "guitar.slide",
  legato: "guitar.legato",
  pm: "guitar.pm",
  vibrato: "guitar.vibrato",
};
const TECH_NAMES: Record<TechKey, string> = { bend: "推弦", slide: "滑音", legato: "搥勾弦", pm: "悶音", vibrato: "顫音" };
/**
 * The scripted agent marks bar 1 of the first guitar part through the registered operation, the same call
 * an MCP agent makes with run_operation.
 */
function agentTechniques(): string {
  if (mode !== "live") return "技巧記號我目前只會直接寫入；先切到「直接寫入」再叫我。";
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
  [...mutes, bend].forEach((id) => recentAgent.set(id, now));
  setTimeout(scheduleRender, 2600);
  scheduleRender();
  renderPanel();
  return `第 1 小節前 ${mutes.length} 個音加了悶音，最後一個音加了半音推弦和顫音。我是透過 app 註冊的 score.setMark 操作寫的（MCP agent 用 run_operation 呼叫同一個），所以它和音符一樣算「Agent 的一步」，可以單獨撤回。`;
}

/** Toggle a technique on the selected guitar notes; bend cycles ½ → full → off. One undo step by "you". */
function toggleTechnique(kind: TechKey) {
  if (selection?.kind !== "notes") return toast("先選一顆吉他或貝斯的音");
  const sel = selection;
  if (!INSTRUMENTS[parts()[sel.part].instrument].staves.find(isTab)) return toast("技巧記號目前只給吉他和貝斯");
  const current = marksCell.value.notes[sel.ids[0]] ?? {};
  const mark = TECH_MARK[kind];
  project.edit(
    `${TECH_NAMES[kind]}`,
    () => {
      let next = marksCell.value;
      if (kind === "bend") {
        const semitones = current[mark]?.semitones;
        next = withNoteMark(next, sel.ids, mark, semitones === undefined ? { semitones: 1 } : semitones === 1 ? { semitones: 2 } : null);
      } else if (current[mark]) next = withNoteMark(next, sel.ids, mark, null);
      else {
        next = withNoteMark(next, sel.ids, mark, {});
        // A note leads into the next one either by sliding or by hammer-on/pull-off, not both.
        if (kind === "slide") next = withNoteMark(next, sel.ids, TECH_MARK.legato, null);
        if (kind === "legato") next = withNoteMark(next, sel.ids, TECH_MARK.slide, null);
      }
      marksCell.set(next);
      syncSound(sel.part);
    },
    { author: YOU },
  );
  scheduleRender();
}

// ---------------------------------------------------------------- articulations, slurs, dynamics, chord symbols
const MARK_NAMES: Record<string, string> = {
  staccato: "斷奏",
  tenuto: "保持音",
  accent: "重音",
  slur: "圓滑線",
  hairpin: "漸強漸弱",
  dynamic: "力度",
  [CHORD_MARK]: "和弦記號",
};
const HAIRPIN_NAMES = { crescendo: "漸強", diminuendo: "漸弱" } as const;
const MODE_NAMES: Record<string, string> = { default: "預設", velocity: "力度值", gain: "音量曲線", both: "兩者並用" };

/** The selected notes in time order, with the part's clip. */
function selectedNotes() {
  if (selection?.kind !== "notes") return undefined;
  const sel = selection;
  const { clip } = partClip(sel.part);
  const notes = clip.midi.notes.value.filter((n) => sel.ids.includes(n.id)).sort((a, b) => a.start - b.start || b.pitch - a.pitch);
  return notes.length ? { sel, notes } : undefined;
}
/** The first and last note of a selection of two or more notes: what a slur or a hairpin runs between. */
function selectedRange(): { from: string; to: string } | undefined {
  const s = selectedNotes();
  return s && s.notes.length > 1 ? { from: s.notes[0].id, to: s.notes[s.notes.length - 1].id } : undefined;
}
const sameData = (a: Record<string, unknown> | undefined, b: Record<string, unknown>) => !!a && JSON.stringify(a) === JSON.stringify(b);

/** Grow the selection from its anchor note to the clicked note, over every note of the part between them. Shift+click. */
function extendSelection(clickedId: string) {
  if (selection?.kind !== "notes") return;
  const sel = selection;
  const { clip } = partClip(sel.part);
  const notes = clip.midi.notes.value;
  const anchor = notes.find((n) => n.id === (sel.anchor ?? sel.ids[0]));
  const clicked = notes.find((n) => n.id === clickedId);
  if (!anchor || !clicked) return;
  const lo = Math.min(anchor.start, clicked.start);
  const hi = Math.max(anchor.start, clicked.start);
  const ids = notes.filter((n) => n.start >= lo - 1e-9 && n.start <= hi + 1e-9).map((n) => n.id);
  selection = { kind: "notes", part: sel.part, staff: sel.staff, ids, anchor: anchor.id };
  syncMine(sel.part, ids);
  scheduleRender();
}

/** Toggle a note mark on the selected notes (one Undo step by "you"): set it when any note lacks it, clear it when all have it. */
function toggleNoteMark(mark: string, data: Record<string, unknown> = {}, label = MARK_NAMES[mark] ?? mark) {
  const s = selectedNotes();
  if (!s) return toast("先選一顆音符");
  const all = s.notes.every((n) => sameData(marksCell.value.notes[n.id]?.[mark], data));
  project.edit(
    all ? `取消${label}` : label,
    () => void setMark(project, midiClipsOf(project), scoreEnv(), { mark, noteIds: s.notes.map((n) => n.id), data, clear: all }),
    { author: YOU },
  );
  scheduleRender();
}

/** Toggle a range mark (slur, hairpin) over the selected notes; it needs a Shift+click selection of two or more notes. */
function toggleRangeMark(mark: string, data: Record<string, unknown> = {}, label = MARK_NAMES[mark] ?? mark) {
  const range = selectedRange();
  if (!range) return toast("先選一顆音，再按住 Shift 點最後一顆音，選出一段");
  const existing = marksCell.value.ranges.find((r) => r.mark === mark && r.from === range.from && r.to === range.to);
  const all = sameData(existing?.data, data);
  project.edit(all ? `取消${label}` : label, () => void setMark(project, midiClipsOf(project), scoreEnv(), { mark, range, data, clear: all }), {
    author: YOU,
  });
  scheduleRender();
}

/** A dynamic on the first selected note: "from this note on, in this part". `null` clears it. */
function setDynamic(level: string | null) {
  const s = selectedNotes();
  if (!s) return toast("先選一顆音符");
  const first = s.notes[0];
  project.edit(
    level ? `力度 ${level}` : "取消力度",
    () =>
      void setMark(project, midiClipsOf(project), scoreEnv(), { mark: "dynamic", noteIds: [first.id], data: level ? { level } : {}, clear: !level }),
    { author: YOU },
  );
  scheduleRender();
}

/** How dynamics sound in this song: velocity, gain curve, both, or the default (velocity for steps, gain for a swell on one note). */
function setDynamicsSound(mode: DynamicsMode | undefined) {
  if (marksCell.value.settings.dynamicsMode === mode) return;
  project.edit("力度的發聲方式", () => setDynamicsMode(project, scoreEnv(), mode), { author: YOU });
  scheduleRender();
}

// A small text box above the selected note, to type a chord symbol into (Ctrl K).
let chordEditor: HTMLElement | null = null;
function closeChordEditor() {
  chordEditor?.remove();
  chordEditor = null;
}
function openChordEditor() {
  const s = selectedNotes();
  if (!s || !layout) return toast("先選一顆音符，再按 Ctrl K 打和弦");
  closeChordEditor();
  const first = s.notes[0];
  const hit = layout.hits.find((h) => h.part === s.sel.part && h.noteIds.includes(first.id));
  const box = hit && staffBox(hit.part, hit.staff, hit.measure);
  if (!hit || !box) return;
  const el = document.createElement("div");
  el.className = "chordedit";
  el.innerHTML = `<input type="text" maxlength="12" placeholder="和弦，例如 Am7" aria-label="和弦記號" title="Enter 確定 · Esc 取消 · 留空清除" />`;
  const field = el.querySelector("input")!;
  field.value = String(marksCell.value.notes[first.id]?.[CHORD_MARK]?.symbol ?? "");
  field.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      closeChordEditor();
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const symbol = field.value.trim();
      project.edit(
        symbol ? `和弦 ${symbol}` : "取消和弦記號",
        () =>
          void setMark(project, midiClipsOf(project), scoreEnv(), {
            mark: CHORD_MARK,
            noteIds: [first.id],
            data: symbol ? { symbol } : {},
            clear: !symbol,
          }),
        { author: YOU },
      );
      closeChordEditor();
      scheduleRender();
    }
  });
  el.style.visibility = "hidden";
  wrap.appendChild(el);
  chordEditor = el;
  const spot = freeSpot(el.offsetWidth, el.offsetHeight, { x: hit.x, y: (box.top + box.bottom) / 2 });
  el.style.left = `${spot.left}px`;
  el.style.top = `${spot.top}px`;
  el.style.visibility = "";
  field.focus({ preventScroll: true });
  field.select();
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
  toast("和弦：Enter 確定 · Esc 取消 · 留空清除");
}

/**
 * Where a `w`×`h` box goes on the score so that it covers no staff (with room for the notes and stems around it), stays inside
 * the score, and is as near `near` as it can be. When no such place exists, the one that covers least.
 */
function freeSpot(w: number, h: number, near: { x: number; y: number }): { left: number; top: number } {
  const width = wrap.clientWidth;
  const height = Math.max(layout?.height ?? 0, wrap.clientHeight);
  const left = Math.min(Math.max(4, near.x - 44), Math.max(4, width - w - 4));
  // One rectangle for each staff of each system, with the room that notes, stems and ledger lines take around it.
  const rows = new Map<string, { x0: number; x1: number; top: number; bottom: number }>();
  for (const st of layout?.staves ?? []) {
    const key = `${st.system}:${st.part}:${st.staff}`;
    const r = rows.get(key) ?? { x0: st.x, x1: st.x + st.width, top: st.top, bottom: st.bottom };
    r.x0 = Math.min(r.x0, st.x);
    r.x1 = Math.max(r.x1, st.x + st.width);
    rows.set(key, r);
  }
  const PAD = 14;
  const covered = (top: number) =>
    [...rows.values()].reduce((sum, r) => {
      const across = left < r.x1 && left + w > r.x0;
      const overlap = Math.min(top + h, r.bottom + PAD) - Math.max(top, r.top - PAD);
      return across && overlap > 0 ? sum + overlap : sum;
    }, 0);
  const tops = [...rows.values()].flatMap((r) => [r.top - PAD - h - 4, r.bottom + PAD + 14]).filter((t) => t >= 2 && t + h <= height - 2);
  if (!tops.length) return { left, top: Math.max(2, near.y - h / 2) };
  tops.sort((a, b) => covered(a) - covered(b) || Math.abs(a + h / 2 - near.y) - Math.abs(b + h / 2 - near.y));
  return { left, top: tops[0] };
}

// ---------------------------------------------------------------- lyrics (Ctrl L, as in MuseScore)
/** The syllable being typed: which note and verse, and how many verse rows the part keeps free while it is typed. */
let lyricEntry: { part: number; staff: number; noteId: string; verse: number; verses: number; field: HTMLInputElement | null; shown: string } | null =
  null;

const LYRIC_KEYS: Record<string, LyricKey> = {
  " ": "space",
  "-": "hyphen",
  Enter: "enter",
  ArrowDown: "down",
  ArrowUp: "up",
  Escape: "escape",
};

/** The part's notes that can take a syllable, in time order (see `lyricTargets`). */
function lyricPlan(part: number) {
  const clip = partClip(part).clip;
  return lyricTargets(clip.midi.notes.value.map((n) => ({ id: n.id, pitch: n.pitch, start: n.start })));
}

function startLyric() {
  const s = selectedNotes();
  if (!s) return toast("先選一顆音符，再按 Ctrl L 輸入歌詞");
  input = null;
  endTriplet();
  closeChordEditor();
  const { targetOf } = lyricPlan(s.sel.part);
  const noteId = targetOf.get(s.notes[0].id) ?? s.notes[0].id;
  lyricEntry = { part: s.sel.part, staff: s.sel.staff, noteId, verse: 0, verses: 1, field: null, shown: "" };
  selection = { kind: "notes", part: s.sel.part, staff: s.sel.staff, ids: [noteId] };
  syncMine(s.sel.part, [noteId]);
  scheduleRender();
}

function endLyric() {
  const e = lyricEntry;
  if (!e) return;
  lyricEntry = null;
  const field = e.field;
  if (field) {
    field.remove();
  }
  scheduleRender();
}

/** Put the text field under the note being typed, creating it on first use and filling it when the note or verse changes. */
function placeLyricField() {
  const e = lyricEntry;
  if (!e || !layout) return;
  const hit = layout.hits.find((h) => h.part === e.part && !h.tab && h.noteIds.includes(e.noteId));
  const slot =
    hit &&
    layout.lyrics.find((l) => l.part === e.part && l.system === layout!.systems.find((x) => hit.measure >= x.first && hit.measure <= x.last)?.system);
  if (!hit || !slot) return;
  if (!e.field) {
    const field = document.createElement("input");
    field.type = "text";
    field.className = "lyricedit";
    field.maxLength = 40;
    field.setAttribute("aria-label", "歌詞");
    field.autocomplete = "off";
    field.spellcheck = false;
    field.addEventListener("keydown", lyricKeydown);
    field.addEventListener("blur", () => {
      if (lyricEntry?.field === field) applyLyric("escape");
    });
    wrap.appendChild(field);
    e.field = field;
  }
  const width = 84;
  e.field.style.left = `${Math.min(Math.max(2, hit.x - width / 2), Math.max(2, wrap.clientWidth - width - 2))}px`;
  e.field.style.top = `${slot.y + e.verse * LYRIC_LINE - 15}px`;
  e.field.style.width = `${width}px`;
  if (e.shown !== `${e.noteId}:${e.verse}`) fillLyricField();
  e.field.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/** Show the stored syllable of the note and verse being typed. Done as soon as the cursor moves, not on the next frame, so fast typing lands in the right place. */
function fillLyricField() {
  const e = lyricEntry;
  if (!e?.field) return;
  e.shown = `${e.noteId}:${e.verse}`;
  e.field.value = lineOf(lyricOf(project, e.noteId), e.verse)?.text ?? "";
  e.field.focus();
  e.field.select();
}

function lyricKeydown(ev: KeyboardEvent) {
  const field = ev.currentTarget as HTMLInputElement;
  const mod = ev.ctrlKey || ev.metaKey;
  let key: LyricKey | undefined = LYRIC_KEYS[ev.key];
  if (mod && ev.key.toLowerCase() === "z") {
    ev.preventDefault();
    ev.stopPropagation();
    const r = project.undo({ author: YOU });
    if (r.status !== "applied") toast("你沒有可以撤回的步驟");
    fillLyricField();
    scheduleRender();
    return;
  }
  if (mod || ev.altKey) return;
  if (ev.key === "ArrowLeft" && field.selectionStart === 0 && field.selectionEnd === 0) key = "left";
  else if (ev.key === "ArrowRight" && field.selectionStart === field.value.length && field.selectionEnd === field.value.length) key = "right";
  if (!key) return;
  ev.preventDefault();
  ev.stopPropagation();
  applyLyric(key);
}

/** One key of the entry: store the syllable (one undo step by the person) and move on. See `lyricStep`. */
function applyLyric(key: LyricKey) {
  const e = lyricEntry;
  if (!e) return;
  const step = lyricStep(lyricPlan(e.part).order, (id) => lyricOf(project, id), { noteId: e.noteId, verse: e.verse }, e.field?.value ?? "", key);
  if (step.write) {
    const { noteId, verse, line } = step.write;
    project.edit(line ? `歌詞「${line.text}」` : "清除歌詞", () => setLyric(project, midiClipsOf(project), scoreEnv(), { noteId, verse, line }), {
      author: YOU,
    });
  }
  if (!step.next) return endLyric();
  const moved = step.next.noteId !== e.noteId;
  e.noteId = step.next.noteId;
  e.verse = step.next.verse;
  e.verses = Math.max(e.verses, e.verse + 1);
  if (moved) {
    selection = { kind: "notes", part: e.part, staff: e.staff, ids: [e.noteId] };
    syncMine(e.part, [e.noteId]);
  }
  fillLyricField();
  scheduleRender();
}

// ---------------------------------------------------------------- undo
function undoMine() {
  endTriplet();
  const fitBefore = scriptsFit();
  const r = project.undo({ author: YOU });
  noteFitChange(fitBefore);
  if (r.status === "conflict") toast("撤回被擋住了：Agent 之後改過同一顆音，或同一類記號。先撤回 Agent 那一步，或直接改回來。");
  else if (r.status === "rejected") toast("你沒有可以撤回的步驟");
  selection = null;
  syncMine(null, []);
  scheduleRender();
}
function redoMine() {
  const fitBefore = scriptsFit();
  const r = project.redo({ author: YOU });
  noteFitChange(fitBefore);
  if (r.status === "conflict") toast("重做被擋住了：之後有人改過同一顆音，或同一類記號");
  scheduleRender();
}
function undoAgentBatch() {
  const entries = project.cells.historyEntries.value.filter((e) => e.side === "undo" && e.author === AGENT);
  if (!entries.length) return toast("Agent 沒有可以撤回的步驟");
  const label = entries[0].label;
  let undone = 0;
  let blocked = false;
  for (const e of entries) {
    if (e.label !== label) break;
    const r = project.undo({ author: AGENT });
    if (r.status !== "applied") {
      blocked = true;
      break;
    }
    undone++;
  }
  toast(
    blocked
      ? `撤回了 Agent「${label}」的 ${undone} 步；剩下的被擋住了，因為你之後改過同一顆音或同一類記號。`
      : `撤回了 Agent 的「${label}」（${undone} 步）`,
  );
  selection = null;
  syncMine(null, []);
  scheduleRender();
}

// ---------------------------------------------------------------- panels
function renderPanel() {
  document.querySelectorAll<HTMLButtonElement>("#modeSeg button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.mode === mode));
    b.disabled = agent.busy || !!agent.proposal;
  });
  $("#modeHint").textContent = !mode
    ? "兩種都試試看。"
    : mode === "live"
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
    b.disabled = !mode || agent.busy || !!agent.proposal;
  });
}

function renderChat() {
  $("#chat").innerHTML = messages.map((m) => `<div class="msg ${m.who}"><span class="dot ${m.who}"></span><p>${m.text}</p></div>`).join("");
  const chat = $("#chat");
  chat.scrollTop = chat.scrollHeight;
}

function renderHistory() {
  const entries = project.cells.historyEntries.value;
  // Consecutive steps with the same author, label and side read as one line.
  const groups: { label: string; author?: string; side: string; count: number }[] = [];
  for (const e of entries) {
    const g = groups[groups.length - 1];
    if (g && g.label === e.label && g.author === e.author && g.side === e.side) g.count++;
    else groups.push({ label: e.label, author: e.author, side: e.side, count: 1 });
  }
  $("#history").innerHTML = groups.length
    ? groups
        .slice(0, 14)
        .map(
          (g) =>
            `<li class="${g.side}"><span class="dot ${g.author === AGENT ? "agent" : "you"}"></span><span>${g.label}${g.count > 1 ? ` <em>× ${g.count}</em>` : ""}</span><span class="side">${g.side === "redo" ? "已撤回" : ""}</span></li>`,
        )
        .join("")
    : `<li class="empty">還沒有改動</li>`;
  ($("#undoYou") as HTMLButtonElement).disabled = !entries.some((e) => e.side === "undo" && e.author !== AGENT);
  ($("#undoAgent") as HTMLButtonElement).disabled = agent.busy || !entries.some((e) => e.side === "undo" && e.author === AGENT);
}

let openMenu: string | null = null;
function renderMixer() {
  const ps = parts();
  $("#mixer").innerHTML = ps
    .map((p, i) => {
      const track = project.tracks.find((t) => t.id === p.trackId)!;
      const items = (Object.keys(INSTRUMENTS) as InstrumentId[])
        .map((id) => `<button role="menuitem" data-pick="${i}:${id}" aria-checked="${id === p.instrument}">${INSTRUMENTS[id].name}</button>`)
        .join("");
      return `<div class="prow">
        <div class="pick"><button class="picker" data-menu="${i}" aria-expanded="${openMenu === String(i)}">${INSTRUMENTS[p.instrument].name}<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 3.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
          <div class="menu ${openMenu === String(i) ? "on" : ""}" role="menu">${items}</div></div>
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
  if (selection?.part === part) {
    selection = null;
    syncMine(null, []);
  }
  if (input?.part === part) {
    input = null;
    endTriplet();
  }
  toast(`第 ${part + 1} 聲部換成${INSTRUMENTS[id].name}`);
  scheduleRender();
  renderPanel();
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
  if (input && input.pos >= toTicks(end)) input = null;
  scheduleRender();
  renderPanel();
}

// ---------------------------------------------------------------- transport
let loopOn = true;
async function togglePlay() {
  if (!workspace) return toast("音色還在載入");
  await context.resume();
  if (workspace.transport.state.value === "playing") workspace.pause();
  else {
    syncLoop();
    workspace.loop.setEnabled(loopOn);
    await workspace.play();
  }
}
function stopPlay() {
  workspace?.stop();
}
/** The loop covers the whole unrolled piece. */
function syncLoop() {
  if (workspace && playback) workspace.loop.setRegion({ startBeat: 0, endBeat: playback.plan().totalBeats });
}

/** Bring the playback Project in step with the written one (call after any change to it), and the loop with the new length. */
function syncPlayback() {
  if (!playback) return;
  const before = playback.plan().totalBeats;
  const plan = playback.refresh();
  if (plan.totalBeats !== before) syncLoop();
}

/** Where playback is, as a beat of the written score: through the unrolled order, so a repeat sends it back. */
function writtenBeatNow(): number | undefined {
  if (!workspace || !playback) return undefined;
  const plan = playback.plan();
  const beat = playback.project.tempoMap.secondsToBeat(workspace.position);
  const total = plan.totalBeats;
  const played = loopOn ? ((beat % total) + total) % total : Math.min(beat, total);
  return writtenAt(plan, played)?.writtenBeat ?? map().totalBeats;
}

function frame() {
  const ph = document.getElementById("playhead");
  const pos = $("#pos");
  if (workspace && layout) {
    // The Workspace plays the unrolled Project: map its position back to the written measure.
    const written = writtenBeatNow();
    const b = written ?? 0;
    const here = locate(map(), b);
    pos.textContent = here ? `${here.measure.index + 1}.${Math.floor(here.meterBeat + 1e-9) + 1}` : "1.1";
    const playing = workspace.transport.state.value === "playing";
    $("#playBtn").setAttribute("aria-label", playing ? "暫停" : "播放");
    $("#playIcon").innerHTML = playing
      ? '<rect x="2.5" y="2" width="3.4" height="10" rx=".8" fill="currentColor"/><rect x="8.1" y="2" width="3.4" height="10" rx=".8" fill="currentColor"/>'
      : '<path d="M3 1.5v11l9.5-5.5z" fill="currentColor"/>';
    if (ph) {
      const at = playing || b > 0 ? xAt(layout, b * TICKS_PER_BEAT) : undefined;
      if (at) {
        ph.style.display = "block";
        ph.style.transform = `translate(${at.x - 1}px, ${at.system.top + 22}px)`;
        ph.style.height = `${at.system.bottom - at.system.top + 12}px`;
      } else ph.style.display = "none";
    }
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- tempo
/** The tempo in the top bar, unless it is being edited. */
function renderTempo() {
  $("#tempoVal").textContent = bpmText(project.tempoMap.initialBpm);
}

/** Click the tempo to type a new one in place: Enter or leaving the field keeps it, Escape does not. */
function editTempo() {
  const field = $("#tempoEdit") as HTMLInputElement;
  const button = $("#tempoBtn");
  field.value = bpmText(project.tempoMap.initialBpm);
  button.hidden = true;
  field.hidden = false;
  field.focus();
  field.select();
}
function endTempoEdit(keep: boolean) {
  const field = $("#tempoEdit") as HTMLInputElement;
  if (field.hidden) return;
  const typed = Number(field.value.trim().replace(",", "."));
  field.hidden = true;
  $("#tempoBtn").hidden = false;
  if (!keep) return;
  if (!field.value.trim() || !Number.isFinite(typed)) return toast("速度要是一個數字，例如 96");
  const bpm = clampBpm(typed);
  if (bpm !== typed) toast(`速度只能在 ${MIN_BPM} 到 ${MAX_BPM} 之間，改成 ${bpmText(bpm)}`);
  if (bpm === project.tempoMap.initialBpm) return;
  project.edit(`速度 ♩ = ${bpmText(bpm)}`, () => void setTempo(project, scoreEnv(), { bpm }), { author: YOU });
  scheduleRender();
}
$("#tempoEdit").addEventListener("keydown", (ev) => {
  const key = (ev as KeyboardEvent).key;
  const field = ev.target as HTMLInputElement;
  if (key === "Enter") {
    ev.preventDefault();
    endTempoEdit(true);
  } else if (key === "Escape") {
    ev.preventDefault();
    ev.stopPropagation();
    endTempoEdit(false);
  } else if (key === "ArrowUp" || key === "ArrowDown") {
    ev.preventDefault();
    const step = (ev as KeyboardEvent).shiftKey ? 10 : 1;
    field.value = bpmText(clampBpm((Number(field.value) || project.tempoMap.initialBpm) + (key === "ArrowUp" ? step : -step)));
    field.select();
  }
});
$("#tempoEdit").addEventListener("blur", () => endTempoEdit(true));

// ---------------------------------------------------------------- menus
/** The toolbar's drop-down menus: button id, menu id. At most one is open. */
const POPS = [
  ["markBtn", "markMenu"],
  ["dynBtn", "dynMenu"],
  ["meterBtn", "meterMenu"],
  ["keyBtn", "keyMenu"],
  ["repBtn", "repMenu"],
] as const;
/**
 * Keep every open drop-down inside the window: no taller than the room below it (it scrolls inside itself when it
 * has more), and moved left when it would pass the right edge.
 */
function fitMenus() {
  document.querySelectorAll<HTMLElement>(".menu.on").forEach((el) => {
    el.style.maxHeight = "";
    el.style.left = "";
    const r = el.getBoundingClientRect();
    el.style.maxHeight = `${Math.max(140, Math.floor(innerHeight - r.top - 12))}px`;
    const over = r.right - (innerWidth - 8);
    if (over > 0) el.style.left = `${-Math.min(Math.ceil(over), Math.max(0, r.left - 8))}px`;
  });
}
window.addEventListener("resize", fitMenus);
window.addEventListener("scroll", fitMenus, { passive: true });
function closePops(except?: string) {
  for (const [button, menu] of POPS) {
    if (button === except) continue;
    $(`#${menu}`).classList.remove("on");
    $(`#${button}`).setAttribute("aria-expanded", "false");
  }
}
function togglePop(button: string, menu: string) {
  closePops(button);
  const el = $(`#${menu}`);
  el.classList.toggle("on");
  $(`#${button}`).setAttribute("aria-expanded", String(el.classList.contains("on")));
}
const closeDynMenu = () => closePops();
function renderDynMenu() {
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
/** Whether the menu changes the whole piece or only from the selected measure on. */
let meterScope: "all" | "from" = "all";

/** The measure the person is working in: the input cursor, or the selected note or rest. */
function selectedMeasure(): number | undefined {
  if (input) return measureAtTick(map(), input.pos)?.index;
  if (selection?.kind === "rest") return measureAtTick(map(), selection.start)?.index;
  if (selection?.kind === "notes") {
    const first = selectedNotes()?.notes[0];
    return first ? measureAtBeat(map(), first.start)?.index : undefined;
  }
  return undefined;
}

/** The piece's meter in words: "4/4" or "4/4，第 5 小節起 6/8". */
function meterWords(): string {
  const { initial, changes } = describeMeter(map());
  return [signatureName(initial[0], initial[1])]
    .concat(changes.map((c) => `第 ${(measureAtBeat(map(), c.beat)?.index ?? 0) + 1} 小節起 ${signatureName(c.numerator, c.denominator)}`))
    .join("，");
}

function renderMeterMenu() {
  const here = selectedMeasure();
  if (here === undefined && meterScope === "from") meterScope = "all";
  const bar = map().measures[here ?? 0];
  const shown = meterScope === "from" && here !== undefined ? bar : map().measures[0];
  $("#meterLabel").textContent = signatureName(shown.numerator, shown.denominator);
  const inForce = (n: number, d: number) =>
    meterScope === "from" && here !== undefined ? bar.numerator === n && bar.denominator === d : isThroughout(map(), n, d);
  $("#meterMenu").innerHTML =
    ANALYSIS_ITEM +
    `<p class="menuhead">套用範圍</p>` +
    `<button role="menuitemradio" data-meter-scope="all" aria-checked="${meterScope === "all"}">整首</button>` +
    `<button role="menuitemradio" data-meter-scope="from" aria-checked="${meterScope === "from"}"${here === undefined ? " disabled" : ""}>從選取的小節開始<span class="where">${here === undefined ? "先選一個小節" : `第 ${here + 1} 小節`}</span></button>` +
    `<p class="menuhead">拍號 <span>${meterWords()}</span></p>` +
    METERS.map(
      ([n, d]) =>
        `<button class="sigitem" role="menuitemradio" data-meter="${n}/${d}" aria-checked="${inForce(n, d)}"><span class="sig">${n}/${d}</span><em>${d === 8 ? "每拍三個八分音符" : "每拍一個四分音符"}</em></button>`,
    ).join("");
}

/** Whether the scripted agent's tasks apply: they are written for 4/4. */
const scriptsFit = () => isThroughout(map(), 4, 4);

function changeMeter(numerator: number, denominator: number) {
  if (agent.busy || agent.proposal) return toast("先處理 Agent 的提議，再改拍號");
  const here = selectedMeasure();
  const fromMeasure = meterScope === "from" && here !== undefined ? here + 1 : undefined;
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
function afterMeterChange(fitBefore: boolean) {
  selection = null;
  input = null;
  endTriplet();
  syncMine(null, []);
  mine.point(null);
  noteFitChange(fitBefore);
  renderChat();
  renderPanel();
  scheduleRender();
}

/** Tell the person in the chat when the agent's scripts stopped or started fitting the piece. */
function noteFitChange(fitBefore: boolean) {
  if (fitBefore === scriptsFit()) return;
  messages.push({
    who: "agent",
    text: scriptsFit()
      ? "又是 4/4 了，我的劇本回來了。"
      : "拍號不是 4/4 了，我的劇本是照 4/4 寫的，先收起來。你可以自己寫，或請我用 score.setTimeSignature 改拍號。",
  });
  renderChat();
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

function renderRepeatMenu() {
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
function changeRepeat(action: string) {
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
function renderKeyMenu() {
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

function changeKey(fifths: number) {
  const key = keyCell.value;
  if (key.fifths === fifths && key.mode !== "minor") return;
  project.edit(`調號 ${tonicName(fifths)}`, () => void setKey(project, { fifths, mode: "major" }), { author: YOU });
  toast(`調號改成 ${keyLabel({ fifths, mode: "major" })}`);
  scheduleRender();
}

// ---------------------------------------------------------------- proposals from analysis results
const analysisModal = $("#analysisModal");
const analysisText = $("#analysisText") as HTMLTextAreaElement;
let analysisProposal: KeyAndMeterProposal | null = null;

const REFUSALS: Record<string, (d: Record<string, number>) => string> = {
  "low-confidence": (d) => `調性分析不夠有把握（${d.confidence.toFixed(2)}，至少要 ${d.least}），所以不提議。`,
  "unknown-tonic": () => "看不懂主音，需要 C、C#、D … B 其中之一。",
  "few-beats": (d) => `只有 ${d.beats} 拍，至少要 ${d.least} 拍才能判斷拍號和速度。`,
  "not-increasing": () => "拍點的時間不是由小到大。",
  uneven: (d) => `拍點間隔不均：${d.percent}% 的相鄰間隔相差超過 ${d.jump}%（上限 ${d.most}%），數不出拍號。`,
  "bars-disagree": (d) => `各小節的拍數不一致：只有 ${d.percent}% 是 ${d.perBar} 拍（至少要 ${d.least}%）。`,
  "bar-length": (d) => `每小節 ${d.perBar} 拍不是會提議的拍號（2、3、4、5、6、7、9 或 12 拍）。`,
  unreadable: () => "格式看不懂：要有調性 { tonic, mode, confidence }，或節拍 { beats, downbeats }。",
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
  analysisProposal = null;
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
  analysisProposal = result;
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
  const proposal = analysisProposal;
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

// ---------------------------------------------------------------- MusicXML
const importModal = $("#importModal");
const xmlFile = $("#xmlFile") as HTMLInputElement;
let importing = false;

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
  if (importing) return;
  if (agent.busy || agent.proposal) return toast("先處理 Agent 的提議，再匯入樂譜");
  importing = true;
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
    if (lyricEntry) endLyric();
    closeChordEditor();
    showImport({ name: file.name, doc: result.doc, dropped: result.dropped });
  } catch (error) {
    toast(`匯入失敗：${(error as Error).message}`);
  } finally {
    importing = false;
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

// ---------------------------------------------------------------- events
wrap.addEventListener("pointerdown", (ev) => {
  const t = ev.target as HTMLElement;
  const accept = t.closest<HTMLElement>("[data-accept]")?.dataset.accept;
  const drop = t.closest<HTMLElement>("[data-drop]")?.dataset.drop;
  if (accept || drop) {
    const measure = Number(accept ?? drop);
    if (accept) agent.accept({ measure });
    else agent.drop({ measure });
    ev.preventDefault();
    return;
  }
  if (!layout) return;
  void context.resume();
  const r = wrap.getBoundingClientRect();
  const x = ev.clientX - r.left;
  const y = ev.clientY - r.top;
  const box = layout.staves.find((s) => x >= s.x && x <= s.x + s.width && y >= s.top - 28 && y <= s.bottom + 28);
  if (!box) {
    selection = null;
    syncMine(null, []);
    scheduleRender();
    return;
  }
  // A staff can carry two parts (SATB); every voice drawn on the clicked staff is a candidate.
  const rowTop = box.top;
  const sameRow = (h: Layout["hits"][number]) => h.measure === box.measure && staffBox(h.part, h.staff, h.measure)?.top === rowTop;
  const hits = layout.hits.filter(sameRow);
  const rowParts = layout.staves.filter((s) => s.top === rowTop && s.measure === box.measure);
  let best: (typeof hits)[number] | undefined;
  let bestKey = 0;
  let bestD = Infinity;
  for (const h of hits) {
    const dx = Math.abs(h.x - x);
    if (dx > 14) continue;
    if (h.rest) {
      if (dx < bestD) [best, bestD, bestKey] = [h, dx, 0];
      continue;
    }
    h.ys.forEach((yy, k) => {
      const d = dx + Math.abs(yy - y) * 0.6;
      if (Math.abs(yy - y) < 12 && d < bestD) [best, bestD, bestKey] = [h, d, k];
    });
  }
  if (ev.shiftKey && !input && best && !best.rest && selection?.kind === "notes" && selection.part === best.part) {
    extendSelection(best.noteIds[bestKey]);
    return;
  }
  if (input) {
    // In input mode a click moves the cursor to the nearest column at or before the click.
    const cols = layout.columns.get(box.measure) ?? [];
    const col = [...cols].reverse().find((c) => c.x <= x + 8) ?? cols[0];
    // Upper half of a shared staff types into its first voice, lower half into the second.
    const target = rowParts.length > 1 && y > (box.top + box.bottom) / 2 ? rowParts[1] : rowParts[0];
    const tuning = tabOf(target.part, target.staff);
    const string = tuning ? Math.max(1, Math.min(tuning.length, Math.round(((y - box.top) / (box.bottom - box.top)) * (tuning.length - 1)) + 1)) : 1;
    endTriplet();
    input = { part: target.part, staff: target.staff, pos: col ? col.start : map().measures[box.measure].startTick, string };
    mine.point({ trackId: parts()[target.part].trackId, beat: toBeats(input.pos) });
    scheduleRender();
    return;
  }
  if (best) selectHit(best, best.rest ? undefined : bestKey);
  else {
    const rest = hits.filter((h) => h.rest).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
    if (rest && Math.abs(rest.x - x) < 40) selectHit(rest);
    else {
      selection = null;
      syncMine(null, []);
      scheduleRender();
    }
  }
});

/** MuseScore's Shift keys for articulations; the guitar techniques use other Shift letters (see their button titles). */
const SHIFT_KEYS: Record<string, () => void> = {
  S: () => toggleNoteMark("staccato"),
  V: () => toggleNoteMark("accent"),
  N: () => toggleNoteMark("tenuto"),
  B: () => toggleTechnique("bend"),
  H: () => toggleTechnique("legato"),
  P: () => toggleTechnique("pm"),
  L: () => toggleTechnique("slide"),
  W: () => toggleTechnique("vibrato"),
};

document.addEventListener("keydown", (ev) => {
  const target = ev.target as HTMLElement;
  if (target.closest("input[type=text], textarea")) return;
  const k = ev.key;
  const mod = ev.ctrlKey || ev.metaKey;
  if (k === " ") {
    ev.preventDefault();
    void togglePlay();
    return;
  }
  if (mod && k.toLowerCase() === "z") {
    ev.preventDefault();
    if (ev.shiftKey) redoMine();
    else undoMine();
    return;
  }
  if (mod && k.toLowerCase() === "y") {
    ev.preventDefault();
    redoMine();
    return;
  }
  if (k === "ArrowUp" || k === "ArrowDown") {
    ev.preventDefault();
    const up = k === "ArrowUp";
    const tuning = input && tabOf(input.part, input.staff);
    if (input && tuning) {
      // On a tab staff the arrows move the input cursor between strings.
      input = { ...input, string: Math.max(1, Math.min(tuning.length, input.string + (up ? -1 : 1))) };
      scheduleRender();
      return;
    }
    if (ev.altKey) return moveString(up ? -1 : 1);
    if (mod) changePitch(up ? 12 : -12, undefined, up ? "升八度" : "降八度");
    else changePitch(up ? 1 : -1, up ? "sharp" : "flat", up ? "升半音" : "降半音");
    return;
  }
  if (mod && k.toLowerCase() === "k") {
    ev.preventDefault();
    openChordEditor();
    return;
  }
  if (mod && !ev.shiftKey && !ev.altKey && k.toLowerCase() === "l") {
    ev.preventDefault();
    startLyric();
    return;
  }
  // Ctrl 3 as in MuseScore, and Alt 3 for the browsers that keep Ctrl 3 for switching tabs.
  if ((mod && !ev.shiftKey && !ev.altKey && k === "3") || (ev.altKey && !mod && !ev.shiftKey && ev.code === "Digit3")) {
    ev.preventDefault();
    makeTriplet();
    return;
  }
  if (mod || ev.altKey) return;
  if (ev.shiftKey && SHIFT_KEYS[k.toUpperCase()]) {
    ev.preventDefault();
    SHIFT_KEYS[k.toUpperCase()]();
    return;
  }
  if (k === "<" || k === ">") {
    ev.preventDefault();
    toggleRangeMark("hairpin", { direction: k === "<" ? "crescendo" : "diminuendo" }, k === "<" ? "漸強" : "漸弱");
    return;
  }
  if (k === "s" || k === "S") {
    ev.preventDefault();
    toggleRangeMark("slur");
    return;
  }
  if (k === "ArrowLeft" || k === "ArrowRight") {
    ev.preventDefault();
    moveSelection(k === "ArrowRight" ? 1 : -1);
  } else if (k === "n" || k === "N") toggleInput();
  else if (k === "Escape") {
    if (input) input = null;
    else {
      selection = null;
      syncMine(null, []);
    }
    mine.point(null);
    scheduleRender();
  } else if (input && tabOf(input.part, input.staff) && /^[0-9]$/.test(k)) enterFret(Number(k));
  else if (input && tabOf(input.part, input.staff) && (k === "+" || k === "=" || k === "-")) stepDuration(k === "-" ? 1 : -1);
  else if (/^[a-gA-G]$/.test(k)) enterLetter(k);
  else if (k === "0" && input) insertAt(input.part, input.staff, input.pos, null);
  else if (k >= "1" && k <= "7") setDuration({ "1": "64", "2": "32", "3": "16", "4": "8", "5": "q", "6": "h", "7": "w" }[k]!);
  else if (k === ".") toggleDot();
  else if (k === "j" || k === "J") respell();
  else if (k === "Delete" || k === "Backspace") {
    ev.preventDefault();
    deleteSelected();
  } else return;
});

/** A dot makes a value half as long again; the score writes it from the 32nd (a dotted 64th is not a whole tick) to the half note. */
const canDot = (code: string) => code !== "w" && code !== "64";
const ORDER = ["64", "32", "16", "8", "q", "h", "w"];
/** Shorter (-1) or longer (+1) palette value, for tab input where digits are frets. */
function stepDuration(dir: 1 | -1) {
  const i = Math.max(0, Math.min(ORDER.length - 1, ORDER.indexOf(duration) + dir));
  setDuration(ORDER[i]);
}
function setDuration(code: string) {
  endTriplet();
  duration = code;
  if (!canDot(code)) dotted = false;
  if (!input && selection?.kind === "notes") changeDuration();
  renderStatus();
}
function toggleDot() {
  endTriplet();
  if (!canDot(duration)) return;
  dotted = !dotted;
  if (!input && selection?.kind === "notes") changeDuration();
  renderStatus();
}

function closeTplMenu() {
  $("#tplMenu").classList.remove("on");
  $("#newBtn").setAttribute("aria-expanded", "false");
}
document.addEventListener("click", (ev) => {
  requestAnimationFrame(fitMenus);
  const t = ev.target as HTMLElement;
  const btn = t.closest<HTMLElement>("button, [data-pick]");
  if (!t.closest(".tplwrap")) closeTplMenu();
  if (!t.closest(".dynpick")) closePops();
  if (!t.closest(".chordedit") && !t.closest("#chordBtn")) closeChordEditor();
  if (!t.closest(".pick")) {
    if (openMenu !== null) {
      openMenu = null;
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
    concert = !concert;
    btn.setAttribute("aria-pressed", String(concert));
    scheduleRender();
  } else if (btn.id === "inputBtn") toggleInput();
  else if (btn.id === "restBtn") {
    if (input) insertAt(input.part, input.staff, input.pos, null);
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
    meterScope = d.meterScope as "all" | "from";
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
    loopOn = !loopOn;
    btn.setAttribute("aria-pressed", String(loopOn));
    workspace?.loop.setEnabled(loopOn);
  } else if (btn.id === "themeBtn") {
    const root = document.documentElement;
    const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    root.dataset.theme = dark ? "light" : "dark";
    scheduleRender();
  } else if (d.mode && !btn.hasAttribute("disabled")) {
    mode = d.mode as AgentMode;
    messages.push({ who: "you", text: mode === "live" ? "直接寫入吧。" : "先給我提議。" });
    renderChat();
    renderPanel();
  } else if (d.task) runTask(d.task);
  else if (d.ask) {
    ($("#chatInput") as HTMLInputElement).value = d.ask;
    $("#chatForm").dispatchEvent(new Event("submit", { cancelable: true }));
  } else if (btn.id === "acceptAll") agent.accept();
  else if (btn.id === "dropAll") agent.drop();
  else if (d.menu !== undefined) {
    openMenu = openMenu === d.menu ? null : d.menu;
    renderMixer();
  } else if (d.pick) {
    const [i, id] = d.pick.split(":");
    openMenu = null;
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
  if (showOriginal === on) return;
  showOriginal = on;
  scheduleRender();
};
peek.addEventListener("pointerdown", () => setPeek(true));
["pointerup", "pointerleave", "pointercancel"].forEach((e) => peek.addEventListener(e, () => setPeek(false)));

function runTask(id: string) {
  const task = TASKS.find((t) => t.id === id);
  if (!task || !mode || !scriptsFit()) return;
  messages.push({ who: "you", text: task.label === "長笛第 5–6 小節裝飾" ? "幫長笛第 5–6 小節加一點裝飾。" : `幫我寫${task.label}。` });
  renderChat();
  void agent.run(task).then(renderPanel);
  renderPanel();
}

$("#chatForm").addEventListener("submit", (ev) => {
  ev.preventDefault();
  const field = $("#chatInput") as HTMLInputElement;
  const text = field.value.trim();
  if (!text) return;
  field.value = "";
  messages.push({ who: "you", text });
  if (!mode) messages.push({ who: "agent", text: "先在上面選我要「直接寫入」還是「先提議」。" });
  else if (!scriptsFit()) messages.push({ who: "agent", text: "這首不是 4/4，我的劇本是照 4/4 寫的，先不動。你可以改回 4/4，或自己寫。" });
  else {
    if (/推弦|滑音|搥|勾弦|悶音|顫音|技巧|bend|slide|vibrato|palm/i.test(text)) {
      messages.push({ who: "agent", text: agentTechniques() });
      renderChat();
      return;
    }
    const task = matchTask(text);
    if (task && !agent.busy && !agent.proposal) {
      renderChat();
      void agent.run(task).then(renderPanel);
      renderPanel();
      return;
    }
    messages.push({
      who: "agent",
      text: agent.proposal
        ? "先處理上一個提議，再給我新的事。"
        : "我是寫好劇本的模擬 agent，現在會：寫大提琴低音線、小提琴對位、鋼琴和弦，或潤飾長笛第 5–6 小節。",
    });
  }
  renderChat();
});

// ---------------------------------------------------------------- boot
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
$("#tplMenu").innerHTML =
  TEMPLATES.map(
    (t) => `<button role="menuitem" data-tpl="${t.id}" aria-checked="${t.id === template.id}"><b>${t.name}</b><span>${t.hint}</span></button>`,
  ).join("") +
  `<p class="menunote">換範本會開一份新的樂譜，目前的改動不會保留。</p>
  <div class="menusep"></div>
  <button role="menuitem" class="fileitem" data-file="import"><b>匯入 MusicXML…</b><span>.musicxml、.xml 或 .mxl；也可以把檔案拖到譜上。Ctrl Z 可以撤回</span></button>
  <button role="menuitem" class="fileitem" data-file="export"><b>匯出 MusicXML</b><span>下載成「標題.musicxml」，可以用其他記譜軟體開啟</span></button>`;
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
  messages.push({
    who: "agent",
    text: scriptsFit()
      ? "這個範本還沒有寫好的劇本；你可以先自己寫，或回到「小練習曲」看我怎麼一起編。"
      : "這首不是 4/4，我的劇本是照 4/4 寫的，先不提供；你可以自己寫，或回到「小練習曲」看我怎麼一起編。",
  });
renderChat();
renderPanel();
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
    playback = createPlayback(project);
    workspace = await Workspace.create(context, playback.project, { destination: context.destination });
    syncLoop();
    workspace.loop.setEnabled(true);
    // A new set of tracks (an import, or its undo) needs the playing graph rebuilt, which also stops playback.
    const playing = workspace;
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
  renderPanel();
})();

Object.assign(window, {
  __score: {
    project,
    parts,
    agent,
    get layout() {
      return layout;
    },
    get selection() {
      return selection;
    },
    /** The playback Project (the written one unrolled) and its plan. */
    get playback() {
      return playback && { project: playback.project, plan: playback.plan() };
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
