export const groups: Record<string, string> = {
  Foundation: "基礎功能",
  "Time and notes": "節拍與音符",
  Sound: "音色與效果",
  "Media and analysis": "錄音、播放與分析",
  "App layer": "應用程式開發",
  "Beside core": "框架整合與開發工具",
};

export const packages: Record<string, [string, string]> = {
  core: ["播放與參數控制", "控制播放、串接音訊處理器，讓畫面跟著參數變化。也支援離線輸出。"],
  clock: ["節拍與速度", "設定速度、追蹤小節和拍數，提早排好每個音的播放時間。"],
  sequencer: ["步進編輯器", "用一行文字寫出一軌節奏。"],
  launcher: ["片段播放", "讓片段跟著拍子進來，或一次切換整個場景。"],
  midi: ["MIDI", "讀寫 MIDI 檔、編輯音符，也能錄下 MIDI 鍵盤的演奏。"],
  score: ["記譜", "排五線譜和簡譜、加上演奏記號與反覆記號，或匯出 MusicXML。"],
  effects: ["效果器與混音", "加上濾波、延遲、動態處理或移調，也能設定混音器的各個通道和 Send。"],
  synth: ["合成器模組", "用振盪器、LFO、包絡線、VCA 和雜訊產生器組合音色。"],
  pads: ["打擊墊", "把開鈸和閉鈸設在同一組，打閉鈸就會切掉開鈸的尾音。"],
  rack: ["模組機架", "用 JSON 記錄模組怎麼接線，修改後立即生效。"],
  host: ["WebCLAP 外掛", "在瀏覽器裡載入第三方音訊外掛。"],
  player: ["播放器", "選一段反覆播放，或把聲音拉長、縮短。"],
  recorder: ["錄音", "從麥克風錄音，起點和終點都能精確到取樣點。"],
  samples: ["取樣庫", "匯入、解碼音檔，讓不同樂器共用同一份取樣。"],
  analysis: ["音樂分析", "抓節拍、調性、和弦和音高，量響度，替音樂加標籤。"],
  widgets: ["介面元件", "顯示波形、鋼琴卷軸、混音器和步進編輯器。"],
  daw: ["編曲軟體", "在瀏覽器裡播放專案，用 DAWproject 和其他編曲軟體交換檔案。"],
  mcp: ["MCP", "讓 AI 助手在你開著的頁面裡操作音訊工具。"],
  react: ["React", "用 Hooks 讀取參數，透過 Context 共用音訊引擎。"],
  threejs: ["Three.js", "把音源放進 3D 場景，讓聲音跟著物件移動。"],
  playcanvas: ["PlayCanvas", "把音源接到場景裡的 Entity，讓聲音跟著它移動。"],
  devtools: ["開發工具", "測試時量延遲和訊號強度，檢查有沒有爆音。"],
};

export const packageGroups = [
  ["Foundation", [["core", "Playback and state", "Reactive parameters, processors, players, graph routing, offline rendering.", "/docs/core"]]],
  [
    "Time and notes",
    [
      ["clock", "Transport and tempo", "Look-ahead scheduling, tempo, bars and beats.", "/docs/clock"],
      ["sequencer", "Step sequencer", "Lanes of steps from one-line patterns.", "/docs/sequencer"],
      ["launcher", "Clip launcher", "Scenes and clips launched on the beat.", "/docs/launcher"],
      ["midi", "MIDI", "Note clips, MIDI files, live keyboards and recording.", "/docs/midi"],
      ["score", "Score", "Staff and numbered notation, marks, repeats and MusicXML.", "/docs/score"],
    ],
  ],
  [
    "Sound",
    [
      ["effects", "Effects and mixing", "Filters, delays, dynamics, pitch shift, channel strips, sends.", "/docs/effects"],
      ["synth", "Synth modules", "Oscillator, LFO, envelope, VCA and noise.", "/docs/synth"],
      ["pads", "Pad bank", "One-shot pads with choke groups.", "/docs/pads"],
      ["rack", "Modular rack", "A patch as plain JSON, kept live as a graph.", "/docs/rack"],
      ["host", "WebCLAP host", "Run third-party plug-ins in the browser.", "/docs/host"],
    ],
  ],
  [
    "Media and analysis",
    [
      ["player", "Player", "Range playback, loops and time-stretch.", "/docs/player"],
      ["recorder", "Recorder", "Microphone input and sample-accurate takes.", "/docs/recorder"],
      ["samples", "Sample library", "Import, decode and share user audio.", "/docs/samples"],
      ["analysis", "Analysis", "Beats, key, chords, tags, loudness and pitch.", "/docs/analysis"],
    ],
  ],
  [
    "App layer",
    [
      ["widgets", "Widgets", "Waveform, piano roll, mixer and step-grid views.", "/docs/widgets"],
      ["daw", "DAW", "Projects, the DAWproject format, browser playback.", "/docs/daw"],
      ["mcp", "MCP", "Let an AI agent drive your audio page.", "/docs/mcp"],
    ],
  ],
  [
    "Beside core",
    [
      ["react", "React", "Hooks and an engine context.", "/docs/react"],
      ["threejs", "Three.js", "Spatial sound that follows scene objects.", "/docs/threejs"],
      ["playcanvas", "PlayCanvas", "Spatial sound bound to entities.", "/docs/playcanvas"],
      ["devtools", "Devtools", "Measure latency, levels and clicks in tests.", "/docs/devtools"],
    ],
  ],
];
