import { useSyncExternalStore } from "react";

function subscribe(update: () => void) {
  document.addEventListener("site-language", update);
  return () => document.removeEventListener("site-language", update);
}

const chinese: Record<string, string> = {
  Kick: "大鼓",
  Snare: "小鼓",
  Hat: "鈸",
  Clap: "拍手",
  "Audio could not start. Please try Play again.": "無法啟動音訊，請再按一次播放。",
  "Loading interactive canvas…": "正在載入互動畫布…",
  "Canvas unavailable. The sliders control the same sound.": "無法載入畫布，仍可用滑桿控制聲音。",
  "The render failed. Please try again.": "算繪失敗，請再試一次。",
  "The export failed. Please try again.": "匯出失敗，請再試一次。",
  "Loading the score…": "正在載入樂譜…",
  "The score is unavailable. The pattern above still plays.": "無法載入樂譜，上方的節奏仍可播放。",
  "The score could not be drawn. The pattern above still plays.": "無法繪製樂譜，上方的節奏仍可播放。",
};
export function useText() {
  const zh = useSyncExternalStore(
    subscribe,
    () => document.documentElement.lang === "zh-Hant",
    () => false,
  );
  return (en: string, translation?: string) => (zh ? (translation ?? chinese[en] ?? en) : en);
}
