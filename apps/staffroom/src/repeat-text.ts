/** What is wrong with a repeat structure, in the words a player uses (Traditional Chinese). One line per problem `playbackOrder` reports. */
import type { Problem, ProblemCode } from "@audiorective/score";

/** Written so that each one says what is wrong and what playback does about it. */
const TEXT: Record<ProblemCode, string> = {
  "bad-measure-count": "樂曲的小節數不正確，反覆記號先不處理",
  "bad-measure-key": "有一筆反覆記號指到不存在的小節，已忽略",
  "measure-out-of-range": "這裡的反覆記號超出樂曲的小節數，已忽略",
  "bad-repeat-count": "反覆次數要是 2 以上的整數，先當作 2 次",
  "nested-repeat": "不支援反覆裡再包一層反覆：這個開始反覆已忽略",
  "start-repeat-inside-volta": "開始反覆不能放在結尾括號裡，已忽略",
  "end-repeat-inside-volta": "結尾括號中間不能有結束反覆（只能放在括號的最後一小節），已忽略",
  "volta-bad-passes": "結尾括號需要編號（第 1、第 2 結尾…），這個括號已忽略",
  "volta-out-of-range": "結尾括號超出樂曲的最後一小節，這個括號已忽略",
  "volta-overlap": "這個結尾括號和前一個重疊，已忽略",
  "volta-numbering-gap": "結尾括號的編號有缺（例如只有第 2 結尾、沒有第 1 結尾），這一組反覆照順序播",
  "volta-out-of-order": "結尾括號的編號要由小到大，這一組反覆照順序播",
  "volta-no-end-repeat": "這個結尾括號的最後一小節需要「結束反覆」，這一組反覆照順序播",
  "unknown-jump": "不認得的跳回記號，已忽略",
  "multiple-jumps": "一首只支援一個 D.C. 或 D.S.，所有跳回都已忽略，照順序播",
  "segno-missing": "D.S. 需要一個 Segno 當作跳回的地方，沒有找到，所以不跳回，照順序往下播",
  "segno-duplicate": "只能有一個 Segno，這個多的已忽略，跳回也不執行",
  "segno-after-jump": "Segno 要放在 D.S. 之前，所以不跳回，照順序往下播",
  "coda-missing": "「al Coda」需要一個 Coda 當作目的地，沒有找到，所以不跳回，照順序往下播",
  "coda-duplicate": "只能有一個 Coda，這個多的已忽略，跳回也不執行",
  "to-coda-missing": "「al Coda」需要一個 To Coda 當作離開的地方，沒有找到，所以不跳回，照順序往下播",
  "to-coda-duplicate": "只能有一個 To Coda，這個多的已忽略，跳回也不執行",
  "coda-before-to-coda": "Coda 要放在 To Coda 之後，所以不跳回，照順序往下播",
  "to-coda-before-target": "To Coda 在跳回的位置之前，永遠走不到，所以不跳回，照順序往下播",
  "fine-missing": "「al Fine」需要一個 Fine 當作結束的地方，沒有找到，所以不跳回，照順序往下播",
  "fine-duplicate": "只能有一個 Fine，這個多的已忽略，跳回也不執行",
  "fine-before-target": "Fine 在跳回的位置之前，永遠走不到，所以不跳回，照順序往下播",
  "loop-cap": "反覆次數太多，播放在這裡停止",
};

/** One line for the person: which measure, what is wrong, what playback does. */
export function problemText(problem: Problem): string {
  const where = problem.measure >= 0 ? `第 ${problem.measure + 1} 小節：` : "";
  return `${where}${TEXT[problem.code]}`;
}

export const PROBLEM_CODES = Object.keys(TEXT) as ProblemCode[];
