export const categories: Record<string, string> = {
  All: "全部",
  Studio: "製作與混音",
  Instruments: "樂器",
  "Games & Worlds": "遊戲與虛擬世界",
  "Sound Art": "聲音藝術",
};

export const appDescriptions: Record<string, string> = {
  "daw-studio": "在編曲區重混示範曲，或跟著節拍觸發音樂片段。",
  staffroom: "在瀏覽器裡寫譜、播放和下載樂譜。也能在自己的電腦上透過 MCP 讓 AI 助手一起編輯。",
  "dj-booth": "用 ARC-2 的轉盤、等化器和交叉推桿混合兩首示範曲。",
  "guitar-studio": "刷個和弦，或接上吉他，用效果器踏板和音箱調出喜歡的音色。",
  "slab-sampler": "用掌上型取樣器打鼓、編節奏、設定側鏈，還能回頭擷取剛才演奏的片段。",
  "skiff-rack": "讓音序器持續播放，一邊用導線串接合成器模組。",
  "auto-pitch": "對著麥克風唱歌，聽聽人聲即時修到最近的音高。",
  "glass-piano": "彈奏取樣鋼琴，踩住延音踏板讓琴聲延續。",
  "music-pinball": "在彈珠台上放好鈴和鼓，發射彈珠，讓它沿路敲出音樂。",
  "sound-loom": "來回刷動唱片，把歌曲的節奏織成一條圍巾。",
  "singing-garden": "移動島上的歌手，聽聽歌聲的遠近和方向怎麼變。",
  "draw-synth": "畫出一個週期的波形，聽環形音序器用它演奏。",
  "rhythm-game": "跟著聽到的鼓點敲擊，看看節奏有多準。",
  "earshot-gallery": "夜遊藝廊，循著聲音找到每件展品。",
  "draw-to-music": "用畫筆和橡皮擦寫譜。",
  "sound-clay": "捏出陶器，燒成可以演奏的樂器。",
  "brass-rain": "指揮懸在空中的打擊樂雕塑。",
  "light-table": "在桌面上接線，組出一件樂器。",
  "no-input-mixer": "把混音器的輸出接回輸入，探索回授產生的聲音。",
  "tape-decay": "逐漸降低音量或削弱高頻，模擬反覆播放的磁帶如何磨損。",
  "glass-trumpet": "配合吹氣和按鍵指法改變音高。",
  glassblower: "吹製玻璃，再加水調音。",
  "sonic-kaleidoscope": "用鏡像排列的聲音片段作曲。",
};

export const examples: Record<string, [string, string]> = {
  "piano-roll": ["MIDI 鋼琴捲軸", "用螢幕琴鍵或電腦鍵盤演奏，錄進循環播放的鋼琴捲軸。發聲的音符會亮起。"],
  waveform: ["切片取樣器", "把鼓組循環切成八段，用打擊墊或數字鍵 1–8 演奏。"],
  livehouse: ["演出場地擴聲模擬器", "在 3D 場地移動音源，用 PlayCanvas、React 和 Three.js 三種介面操作同一套混音引擎。"],
  sequencer: ["步進音序器", "點選格子編出四軌節奏，播放時也能調整速度。"],
  pixi: ["XY 合成器", "在 PixiJS 繪製的即時頻譜上滑動手指，每根手指都能彈出音階中的一個音。"],
  "fx-chain": ["效果器踏板盤", "替鼓聲串接效果器、調整順序，再把四小節匯出成 WAV 檔。"],
  analysis: ["音樂分析", "按下播放，跟著歌曲查看瀏覽器即時呈現的和弦、節拍、旋律、響度和頻譜圖。"],
  launcher: ["片段啟動器", "讓鼓、貝斯與和弦循環從下一小節開始播放，或用場景一次切換一整排片段。"],
};
