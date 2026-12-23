import { chinese, type Copy } from "@audiorective/i18n/web/console";
import { useSyncExternalStore } from "react";

function subscribe(update: () => void) {
  document.addEventListener("site-language", update);
  return () => document.removeEventListener("site-language", update);
}

export function useText() {
  const zh = useSyncExternalStore(
    subscribe,
    () => document.documentElement.lang === "zh-Hant",
    () => false,
  );
  return (text: string | Copy) => {
    if (typeof text === "string") return zh ? (chinese[text] ?? text) : text;
    return zh ? text.zh : text.en;
  };
}
