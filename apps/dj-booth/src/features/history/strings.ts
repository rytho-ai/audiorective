import type { StringTable } from "../../core/i18n";

export const strings: StringTable = {
  en: {
    "cmd.historyCopy": "Copy the set's tracklist",
    "cmd.historyClear": "Clear the play history",
    "history.empty": "Nothing played yet: a track counts after 30 s on air.",
    "history.copied": "Tracklist copied: {n} played.",
    "history.copyFailed": "The browser did not allow copying to the clipboard.",
    "lib.crate.history": "History",
    "lib.played": "Played in this set at {time}",
    "lib.history.copy": "Copy tracklist",
    "lib.history.clear": "Clear history",
    "lib.history.empty": "Tracks you play show here in order, once they have been on air for 30 s.",
  },
  "zh-Hant": {
    "cmd.historyCopy": "複製這場的歌單",
    "cmd.historyClear": "清除播放紀錄",
    "history.empty": "還沒有放過的歌：一首歌在 master 上播滿 30 秒才算。",
    "history.copied": "歌單已複製（{n} 首）。",
    "history.copyFailed": "瀏覽器不允許寫入剪貼簿。",
    "lib.crate.history": "播放紀錄",
    "lib.played": "這場在 {time} 放過",
    "lib.history.copy": "複製歌單",
    "lib.history.clear": "清除紀錄",
    "lib.history.empty": "放過的歌會依順序列在這裡：在 master 上播滿 30 秒才算。",
  },
};
