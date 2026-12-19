/**
 * The words Staffroom shows for what `@audiorective/score` names in English: instruments, drum pieces and keys.
 * The package keeps English names keyed by id; this is where the app's Traditional Chinese lives.
 */
import { drumForKey, type InstrumentId, type KeyData, tonicName } from "@audiorective/score";

const INSTRUMENT_NAMES: Record<InstrumentId, string> = {
  flute: "長笛",
  clarinet: "單簧管 B♭",
  trumpet: "小號 B♭",
  violin: "小提琴",
  viola: "中提琴",
  cello: "大提琴",
  piano: "鋼琴",
  soprano: "女高音",
  alto: "女低音",
  tenor: "男高音",
  bass: "男低音",
  guitar: "古典吉他",
  electric: "電吉他",
  drive: "破音吉他",
  bassguitar: "電貝斯",
  drums: "鼓組",
};

/** The name of an instrument in the part list, the menus and the saved zone names. */
export const instrumentName = (id: InstrumentId): string => INSTRUMENT_NAMES[id];

/** The names of the drum pieces of `GM_DRUMS`, by piece id. A piece the app does not name falls back to the package's English name. */
const DRUM_NAMES: Record<string, string> = {
  hhp: "踏板腳踏鈸",
  bd: "大鼓",
  lft: "低落地通通",
  hft: "高落地通通",
  lt: "低音通通",
  sd: "小鼓",
  ss: "邊擊",
  lmt: "中低音通通",
  hmt: "中高音通通",
  tb: "鈴鼓",
  cb: "牛鈴",
  ht: "高音通通",
  rd: "叮叮鈸",
  rb: "叮叮鈸鈴",
  hh: "閉合腳踏鈸",
  hho: "開放腳踏鈸",
  cl: "拍手",
  cr: "碎音鈸",
};

/** The name of a drum piece (`DrumPiece.id` with its English `name`). */
export const drumPieceName = (piece: { id: string; name: string }): string => DRUM_NAMES[piece.id] ?? piece.name;

/** The name of the drum piece that sounds a MIDI key, if the standard map has one. */
export const drumNameOfKey = (key: number): string | undefined => {
  const piece = drumForKey(key);
  return piece && drumPieceName(piece);
};

/** "D♭ 大調" for a person reading the menu. */
export const keyLabel = (key: KeyData): string => `${tonicName(key.fifths, key.mode)} ${key.mode === "minor" ? "小調" : "大調"}`;
