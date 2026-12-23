import type { StringTable } from "../../core/i18n";

export const strings: StringTable = {
  en: {
    "cmd.record": "Record the mix (start / stop)",
    "rec.idle": "REC",
    "rec.startAria": "Record the mix: what the master plays, to a WAV file (5)",
    "rec.stopAria": "Recording {time}: stop and keep the file (5)",
    "rec.save": "Save mix · {time} · {size}",
    "rec.failed": "Recording stopped: {reason}",
    "rec.limit": "Recording stopped at the WAV size limit (about 6 hours). Save it and start a new one.",
  },
  "zh-Hant": {
    "cmd.record": "錄下混音（開始／停止）",
    "rec.idle": "REC",
    "rec.startAria": "錄下混音：把 master 的聲音錄成 WAV 檔（5）",
    "rec.stopAria": "錄音中 {time}：停止並保留檔案（5）",
    "rec.save": "存檔 · {time} · {size}",
    "rec.failed": "錄音中斷：{reason}",
    "rec.limit": "錄音已達 WAV 檔案大小上限（約 6 小時），已停止錄音。請先存檔，再錄下一段。",
  },
};
