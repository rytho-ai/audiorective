import { instrumentLanguage } from "../../../instrument-language";

const VOWELS: Record<string, string> = { ee: "ee（衣）", eh: "eh（ㄝ）", ah: "ah（啊）", oh: "oh（喔）", oo: "oo（嗚）" };
export const t = instrumentLanguage({
  key: "audiorective.glass-singer.language",
  anchors: "#instructions .intro, :has(> #how)",
  labels: { en: "Language", zh: "語言", name: "繁體中文", short: "繁中" },
  format: (source) => {
    const note = /^(Him|Her) · ([A-G][♯♭]?\d) · (\w+)$/.exec(source);
    if (note) return `${note[1] === "Him" ? "他" : "她"} · ${note[2]} · ${VOWELS[note[3]!] ?? note[3]}`;
    const wait = /^The singers are learning the piece: (\d+) of (\d+)$/.exec(source);
    if (wait) return `歌手正在練這首歌：${wait[1]} / ${wait[2]}`;
    const midi = /^MIDI on · (\d+)$/.exec(source);
    if (midi) return `MIDI 已連接 · ${midi[1]}`;
    return undefined;
  },
  messages: {
    DUET: "二重唱",
    "When the Saints": "聖者進行曲",
    "Amazing Grace": "奇異恩典",
    "The singers could not learn the piece. Press Play to try again.": "歌手沒學成這首歌。按播放再試一次。",
    "Two singers at one microphone. Press a singer and move: higher is a higher note, sideways changes the vowel.":
      "兩位歌手共用一支麥克風。按住一位歌手移動：越高音越高，左右換母音。",
    "Close guide": "關閉說明",
    "Preparing…": "準備中…",
    "How to play": "怎麼玩",
    "▶ Play": "▶ 播放",
    "▶ Resume": "▶ 繼續",
    "Ⅱ Pause": "Ⅱ 暫停",
    "■ Stop": "■ 停止",
    "Explore first": "先自己試試",
    "Got it": "知道了",
    "Play the duet": "播放二重唱",
    Restore: "還原",
    "High picture quality": "高畫質",
    "Clean view": "專注模式",
    Breath: "氣流",
    Camera: "視角",
    Wide: "全景",
    Duet: "兩人",
    Him: "他",
    Her: "她",
    Singer: "歌手",
    Vowel: "母音",
    Keyboard: "琴鍵",
    Piece: "曲目",
    Tempo: "速度",
    Vibrato: "抖音",
    "Connect MIDI": "連接 MIDI",
    "No MIDI device": "沒有 MIDI 裝置",
    "MIDI is not available in this browser.": "這個瀏覽器無法使用 MIDI。",
    Keys: "鍵盤",
    sing: "唱歌",
    vowel: "母音",
    "him, her": "他、她",
    "Voice after": "歌聲方法參考",
    "idea from": "點子來自",
    "Press a singer and move: up is higher, sideways changes the vowel.": "按住一位歌手移動：往上音變高，左右換母音。",
    "Enable WebGL 2 and reload.": "請啟用 WebGL 2 後重新整理。",
    "Two voices with no recordings inside: lungs, vocal folds, throat and lips are computed.":
      "兩個聲音都沒有用錄音：肺、聲帶、喉嚨和嘴唇都是算出來的。",
    Listen: "聽",
    "Play a duet and follow the light: it is the breath, and the shape it takes in the mouth is the one you hear.":
      "播放二重唱，跟著光看：光就是氣，它在嘴裡的形狀，就是你聽到的那個聲音的形狀。",
    Sing: "唱",
    "Press a singer and move: up is a higher note, sideways changes the vowel. Or use the keys.":
      "按住一位歌手移動：往上音變高，左右換母音。也可以用琴鍵。",
    "Thanks to": "感謝",
    License: "授權",
    "by Jameson Hodge: our voice follows its method (MIT).": "作者 Jameson Hodge：我們的歌聲照它的方法寫成（MIT）。",
    "by Nicholas LoCascio: showing the voice inside a glass person in 3D is its idea (MIT).":
      "作者 Nicholas LoCascio：把聲音放進 3D 玻璃人裡看，是它的點子（MIT）。",
    "body shape and skeleton (CC0).": "人體外形與骨架（CC0）。",
    Press: "按",
    "for help": "看說明",
  },
});
