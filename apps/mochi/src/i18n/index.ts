import { instrumentLanguage } from "../../../instrument-language";

const FIRST: Record<string, string> = {
  Fuzzy: "毛毛",
  Sleepy: "愛睏",
  Crispy: "酥脆",
  Cosmic: "宇宙",
  Wobbly: "搖晃",
  Salty: "鹹鹹",
  Velvet: "絲絨",
  Lucky: "幸運",
  Toasted: "烤過的",
  Misty: "起霧",
  Giddy: "暈暈",
  Midnight: "半夜的",
  Sticky: "黏黏",
  Paper: "紙做的",
  Lemon: "檸檬",
  Snowy: "下雪的",
};
const LAST: Record<string, string> = {
  Pudding: "布丁",
  Dumpling: "湯圓",
  Biscuit: "餅乾",
  Taiyaki: "鯛魚燒",
  Jelly: "果凍",
  Pancake: "鬆餅",
  Noodle: "麵條",
  Sorbet: "雪酪",
  Truffle: "松露",
  Waffle: "格子鬆餅",
  Custard: "卡士達",
  Popcorn: "爆米花",
  Parfait: "聖代",
  Matcha: "抹茶",
  Macaron: "馬卡龍",
  Tofu: "豆腐",
};
export const MESSAGES: Record<string, string> = {
  "How to play": "怎麼玩",
  Skip: "略過",
  "1 / 3 Make it sing": "1 / 3 讓牠唱歌",
  "Hold a key. Two or three make a chord.": "按住一個琴鍵。同時按兩三個就是和弦。",
  "Hold a key. The row from A to L on your keyboard plays too.": "按住一個琴鍵。電腦鍵盤 A 到 L 那排也能彈。",
  "2 / 3 Find a place in the sound": "2 / 3 在聲音裡找個位置",
  "Drag round its belly. The lit marks are the part it sings; nearer the middle it takes from everywhere.":
    "在牠肚子上繞圈拖曳。亮起來的刻度就是正在唱的那一段；越靠近中間，取的範圍越廣。",
  "3 / 3 Shake out a new flavour": "3 / 3 搖出新口味",
  "Tap Shake, or grab a paw and shake. Then hold a key again.": "按「搖一搖」，或抓住腳掌左右甩。然後再按住琴鍵聽聽看。",
  "Play with a MIDI keyboard": "用 MIDI 鍵盤彈",
  "MIDI keyboard on": "MIDI 鍵盤已接上",
  "MIDI on, no keyboard yet": "MIDI 已開啟，還沒接上鍵盤",
  "The browser keeps MIDI to itself": "瀏覽器不讓我用 MIDI",
  "Your keyboard is in. Play!": "鍵盤接上了，彈吧！",
  "Now plug in a MIDI keyboard": "現在把 MIDI 鍵盤插上",
  Snacks: "點心",
  Choir: "合唱",
  Bells: "鈴鐺",
  Strings: "弦樂",
  Bubbles: "泡泡",
  Yours: "你的",
  "Drop a sound file on Mochi, or click to pick one": "把聲音檔拖到 Mochi 身上，或按一下選檔案",
  "Munch, munch…": "嚼嚼嚼…",
  "Yum! C4 plays it at its own pitch": "好吃！C4 是原本的音高",
  "Big bite: it ate the first 21 seconds": "太大口了，只吃了前 21 秒",
  "Can't chew that. Try a WAV or an MP3": "咬不動，換 WAV 或 MP3 試試",
  "Nothing to taste in there": "裡面沒有聲音",
  Record: "錄音",
  "Stop, and Mochi eats the take": "停止，然後 Mochi 會把它吃掉",
  "Take {n}": "錄音 {n}",
  "It ate its own song": "牠吃了自己唱的歌",
  Grains: "顆粒",
  "Grain size": "顆粒長度",
  Density: "密度",
  Position: "位置",
  Spray: "範圍",
  Tune: "音高",
  Sparkle: "閃亮",
  Spread: "寬度",
  Width: "寬度",
  Shape: "外形",
  Attack: "起音",
  Release: "尾音",
  Space: "空間",
  Volume: "音量",
  Shake: "搖一搖",
  "Shake a new flavour out of it (or grab a paw and shake)": "搖出新口味（也可以抓住腳掌甩）",
  "Back to the flavour before": "回到上一個口味",
  "My own mix": "自己調的",
  "Shake me!": "搖我！",
  Flavour: "口味",
  "Previous flavour": "上一個口味",
  "Next flavour": "下一個口味",
  Knobs: "旋鈕",
  "Mochi the rabbit. Drag its body to pick a place in the sound; pull its ears to change the grains":
    "兔子 Mochi。在牠身上拖曳，選聲音的位置；拉耳朵，改變顆粒",
  "Fresh Mochi": "現做麻糬",
  "Choir Cloud": "合唱雲",
  "Tiny Monks": "小小和尚",
  "Glass Rain": "玻璃雨",
  "Music Box": "音樂盒",
  "Frozen Bell": "結冰的鐘",
  "Warm Bread": "熱麵包",
  "Slow Sunrise": "慢慢日出",
  "Cello Crumbs": "大提琴碎屑",
  "Soda Pop": "汽水",
  "Fish Tank": "魚缸",
  "Arcade Snack": "電玩點心",
};
/** The Chinese for a line, undefined when there is none. A flavour that was shaken out has two words; ` *` says a knob was turned since. */
export function chinese(source: string): string | undefined {
  if (MESSAGES[source]) return MESSAGES[source];
  const [, name, mark] = /^(.+?)( \*|!)$/.exec(source) ?? [];
  const named = name && chinese(name);
  if (named) return named + (mark === "!" ? "！" : mark);
  const feed = /^Feed it: (.+)$/.exec(source);
  if (feed) return `餵牠吃：${MESSAGES[feed[1]!] ?? feed[1]!}`;
  const [first, last, ...rest] = source.split(" ");
  if (!rest.length && FIRST[first!] && LAST[last!]) return FIRST[first!]! + LAST[last!]!;
}
/** Puts the language button on the page and translates it from then on. */
export const language = () =>
  instrumentLanguage({
    key: "audiorective.mochi.language",
    anchors: "#more",
    labels: { en: "Language", zh: "語言", name: "繁體中文", short: "繁中" },
    messages: MESSAGES,
    format: chinese,
  });
