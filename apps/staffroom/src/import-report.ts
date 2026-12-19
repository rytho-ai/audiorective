/**
 * What the import dialog says about a file: what the importer dropped, counted by kind with a plain-language label, and
 * the file name Staffroom exports to.
 */
import type { Dropped } from "@audiorective/score/musicxml";

/** Plain labels for the kinds of thing a real file holds that the score does not keep. The raw name shows for any other. */
const LABELS: Record<string, string> = {
  "page and system layout": "頁面與換行配置",
  "page layout, scaling and fonts": "頁面大小與字型",
  "identification (composer, encoding)": "作曲者與編碼資訊",
  "part group (brackets)": "聲部括號",
  "credit text": "版面上的標題文字",
  beaming: "符尾連線方式",
  "stem direction": "符幹方向",
  fermata: "延長記號",
  "grace note": "裝飾音",
  "text direction": "文字指示",
  "mid-piece key change": "中途轉調",
  "mid-piece clef change": "中途換譜號",
  "tempo change": "速度變化",
  "slur without a start": "找不到起點的圓滑線",
  "slur without an end": "找不到終點的圓滑線",
  "slur within one note": "只含一顆音的圓滑線",
  "doubled unison note merged": "重疊的同音（已合併）",
  "mark on a tied continuation note": "掛在連結後半顆音上的記號",
  "lyric on a tied continuation note": "連結後半顆音上的歌詞",
  "lyric verse written twice": "重複寫的歌詞段落",
  "hairpin with no notes under it": "底下沒有音的漸強漸弱",
  "hairpin end without a start": "找不到起點的漸強漸弱",
  "percussion part": "打擊樂聲部",
  "unpitched note": "無音高的音",
  arpeggio: "琶音記號",
  tremolo: "震音",
  "pedal mark": "踏板記號",
  "dashed line": "虛線",
  "cue note": "提示音",
  "octave shift": "八度記號",
  "rehearsal mark": "排練記號",
  "jump mark at the start of measure 1 (kept on measure 1)": "第 1 小節開頭的跳躍記號（保留在第 1 小節）",
  "approximated note: finer than a 64th": "比六十四分音符更短的音（時間照原樣保留，譜面上寫成六十四分音符）",
  "approximated note: triplet in a compound meter": "6/8、9/8、12/8 裡的三連音（時間照原樣保留，譜面上寫成最接近的音值）",
  "approximated note: off the notation grid": "不在譜面格線上的音，例如五連音（時間照原樣保留，譜面上寫成最接近的音值）",
};

/** The kinds that are kept as they are and only drawn approximately, so the dialog lists them apart from what was dropped. */
export const isApproximated = (raw: string): boolean => raw.startsWith("approximated note");

const LABEL_PATTERNS: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^ornament (.+)$/, (m) => `裝飾音記號（${m[1]}）`],
  [/^dynamic (.+) \(kept as (.+)\)$/, (m) => `力度 ${m[1]}（改用 ${m[2]}）`],
  [/^dynamic (.+)$/, (m) => `力度 ${m[1]}`],
  [/^sound attribute (.+)$/, (m) => `播放設定（${m[1]}）`],
  [/^articulation (.+)$/, (m) => `演奏法（${m[1]}）`],
  [/^technical (.+)$/, (m) => `技巧記號（${m[1]}）`],
  [/^unknown element (.+)$/, (m) => `不認得的元素 <${m[1]}>`],
];

export function droppedLabel(what: string): string {
  if (LABELS[what]) return LABELS[what];
  for (const [re, make] of LABEL_PATTERNS) {
    const m = re.exec(what);
    if (m) return make(m);
  }
  return what;
}

export type DroppedRow = { label: string; raw: string; count: number };

/** The dropped list as one row per kind (the same kind in several parts adds up), the most numerous first. */
export function summarizeDropped(dropped: readonly Dropped[]): DroppedRow[] {
  const byKind = new Map<string, number>();
  for (const d of dropped) byKind.set(d.what, (byKind.get(d.what) ?? 0) + d.count);
  return [...byKind]
    .map(([raw, count]) => ({ raw, label: droppedLabel(raw), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, "zh-Hant"));
}

/** A file name for a score title: no path separators or characters a file system refuses, never empty. */
export function exportFileName(title: string): string {
  const clean = [...title]
    .map((c) => (c.charCodeAt(0) < 32 || '\\/:*?"<>|'.includes(c) ? " " : c))
    .join("")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "");
  return `${clean.slice(0, 80).trim() || "score"}.musicxml`;
}
