export const ui = {
  appsDescription: {
    en: "Play every app in your browser. Choose Plugin to find instruments and effects you can download for your DAW.",
    zh: "每款都能直接在瀏覽器試玩。選「外掛」就能找到可下載到 DAW 使用的樂器和效果器。",
  },
  filter: { en: "Filter by activity", zh: "依類別篩選" },
  search: { en: "Find an app or package", zh: "搜尋名稱、玩法或套件" },
  empty: { en: "No apps match your filters.", zh: "找不到符合的作品。" },
  clear: { en: "Clear filters", zh: "清除搜尋和篩選" },
  examplesDescription: {
    en: "Try one technique at a time. Edit MIDI, schedule a beat or route effects, then open the source to see the code.",
    zh: "想知道怎麼錄 MIDI、切鼓聲或串接效果器？每個範例都能直接操作，旁邊也有原始碼。",
  },
  docs: { en: "Docs", zh: "文件" },
  examples: { en: "Examples", zh: "範例" },
  apps: { en: "Apps", zh: "應用程式" },
  menu: { en: "Main navigation", zh: "主選單" },
  footer: { en: "Built on the Web Audio API.", zh: "使用 Web Audio API。" },
  languageLabel: { en: "Language: English", zh: "語言：繁體中文" },
  shortLanguage: { en: "EN", zh: "繁中" },
  language: { en: "Language", zh: "語言" },
  traditional: "繁體中文",
  open: { en: "Open app →", zh: "開啟 →" },
  tryDemo: { en: "Try example →", zh: "試試看 →" },
  source: { en: "Source", zh: "原始碼" },
  appsUnit: "款應用程式",
  examplesUnit: "個範例",
  appsTitle: { en: "Play the collection.", zh: "打開就能玩" },
  examplesTitle: { en: "Explore the parts.", zh: "程式範例" },
  seeExamples: { en: "Explore code examples →", zh: "看程式範例 →" },
  seeApps: { en: "Browse complete apps →", zh: "看全部作品 →" },
  downloadPlugin: { en: "Download", zh: "下載外掛" },
  downloadLabel: (title: string) => ({ en: `Download ${title}`, zh: `下載 ${title}` }),
  unsigned: { en: "Mac and Windows installers are unsigned.", zh: "Mac 與 Windows 安裝檔未簽署。" },
  sourceLabel: (title: string) => `${title} 的原始碼`,
};
export function resultCount(count: number, lang: string) {
  return lang === "zh-Hant" ? `共 ${count} 款應用程式` : count === 1 ? "1 app" : count + " apps";
}
