/**
 * The words Staffroom shows for what `@audiorective/score` names in English: instruments, drum pieces and keys, in the language in use
 * (messages `inst.*`, `drum.*`, `key.*`). The package keeps English names keyed by id.
 */
import { drumForKey, type InstrumentId, type KeyData, tonicName } from "@audiorective/score";
import { hasMessage, t, type MsgId } from "./i18n";

/** The name of an instrument in the part list, the menus and the saved zone names. */
export const instrumentName = (id: InstrumentId): string => t(`inst.${id}` as MsgId);

/** The name of a drum piece (`DrumPiece.id` with its English `name`). A piece the app does not name shows the package's English name. */
export const drumPieceName = (piece: { id: string; name: string }): string =>
  hasMessage(`drum.${piece.id}`) ? t(`drum.${piece.id}` as MsgId) : piece.name;

/** The name of the drum piece that sounds a MIDI key, if the standard map has one. */
export const drumNameOfKey = (key: number): string | undefined => {
  const piece = drumForKey(key);
  return piece && drumPieceName(piece);
};

/** "D♭ major" for a person reading the menu. */
export const keyLabel = (key: KeyData): string => t(key.mode === "minor" ? "key.minor" : "key.major", { tonic: tonicName(key.fifths, key.mode) });
