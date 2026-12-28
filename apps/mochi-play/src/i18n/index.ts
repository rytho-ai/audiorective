export const labels = {
  knobs: ["Stretch Return Grain Tone Echo Mix Volume", "拉伸 回彈 顆粒 明亮 回聲 混合 音量"],
  groups: ["Motion Shape", "動作 塑形"],
  choices: ["Freeze Repeat Reverse", "凍結 重複 倒放"],
  note: [
    "Pull the ear to slow time. Hold Freeze, Repeat or Reverse with the pads or keys 1, 2 and 3. Release to catch up. Choose a beat length for Repeat and Reverse. Open Curves to draw a looping time or volume pattern.",
    "拉耳朵減速。按住下方按鈕或鍵盤 1、2、3 來凍結、重複或倒放，放開復原。節拍鍵可切換重複和倒放的長度。「曲線」可畫出循環的時間與音量變化。",
  ],
} as const;

export const edit = {
  curves: ["Curves", "曲線"],
  time: ["Time", "時間"],
  level: ["Volume", "音量"],
  presets: {
    time: [
      ["Half speed", "Stutter", "Reverse", "Tape stop"],
      ["半速", "碎拍", "後半倒放", "煞停"],
    ],
    level: [
      ["Pump", "Gate", "Pulse", "Chop"],
      ["抽吸", "切分", "脈動", "切碎"],
    ],
  },
  hint: {
    time: ["Draw down to reach further back in the loop.", "往下畫，讓聲音回到更早的位置。"],
    level: ["Draw down to lower the volume.", "往下畫，讓音量變小。"],
  },
  keys: ["Left and right select a point. Up and down adjust it.", "左右鍵選擇節點，上下鍵調整。"],
  length: ["Loop length in bars", "循環長度（小節）"],
  bars: ["bar", "小節"],
  clear: ["Reset", "重設"],
  on: ["On", "開啟"],
  off: ["Off", "關閉"],
  done: ["Done", "完成"],
  play: ["Play", "播放"],
  stop: ["Stop", "停止"],
  undo: ["Undo", "還原"],
} as const;
