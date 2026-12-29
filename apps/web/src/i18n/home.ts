export const home = {
  title: {
    zh: "Audiorective — 在網頁上做音樂",
    en: "Audiorective — Web Audio primitives",
  },
  description: {
    zh: "用 TypeScript 和 Web Audio 寫播放器、鼓機和效果器。先在瀏覽器裡玩，再看原始碼。",
    en: "Web Audio primitives for playback, scheduling, effects, and reactive state. Start with one primitive or compose an engine, with TypeScript APIs and agent skills.",
  },
  skip: {
    zh: "跳到主要內容",
    en: "Skip to content",
  },
  eyebrow: {
    zh: "Web Audio 開發工具",
    en: "A toolkit for Web Audio",
  },
  headline: {
    zh: "在網頁上做音樂",
    en: "Web Audio primitives.",
  },
  lead: {
    zh: "先試試這台鼓機。",
    en: "Use what you need.",
  },
  intro: {
    zh: "用 TypeScript 寫播放器、排鼓點、串接效果器。也可以沿用原本的程式，單獨加上音量控制。",
    en: "Playback, scheduling, effects, and reactive state for audio applications. Add individual primitives to your existing code, or compose them into an engine.",
  },
  getStarted: {
    zh: "開始使用",
    en: "Get started",
  },
  exploreApps: {
    zh: "看作品",
    en: "Explore the apps",
  },
  beatLabel: {
    zh: "點格子就能編節奏",
    en: "THE LANDING PAGE IS AN INSTRUMENT",
  },
  beatLoading: {
    zh: "正在載入鼓機…",
    en: "Loading the rhythm console…",
  },
  beatEngine: {
    zh: "四軌鼓聲共用同一套音訊引擎。",
    en: "Four voices. One shared audio engine.",
  },
  beatHint: {
    zh: "讓鼓機繼續播，往下捲就能替這段節奏加回音、看鼓譜，最後還能下載音檔。",
    en: "Start a beat. Samplers, a clock, and effects keep it playing as you explore.",
  },
  capabilities: {
    zh: "功能",
    en: "Capabilities",
  },
  playback: {
    zh: "播放",
    en: "Playback",
  },
  reactive: {
    zh: "狀態同步",
    en: "Reactive state",
  },
  scheduling: {
    zh: "排程",
    en: "Scheduling",
  },
  effects: {
    zh: "數位音訊效果",
    en: "DSP effects",
  },
  spatial: {
    zh: "空間音訊",
    en: "Spatial audio",
  },
  analysis: {
    zh: "音樂分析",
    en: "Analysis",
  },
  projects: {
    zh: "DAW 專案",
    en: "DAW projects",
  },
  notation: {
    zh: "記譜",
    en: "Notation",
  },
  stateLabel: {
    zh: "01 / 狀態同步",
    en: "01 / Shared state",
  },
  stateTitle: {
    zh: "拉動圓點",
    en: "One source of",
  },
  stateSubtitle: {
    zh: "滑桿也會動",
    en: "audio state.",
  },
  stateBody: {
    zh: "試著左右拉動圓點，再調整 React 的濾波滑桿。圓點和滑桿改的是同一個參數，不用另外寫程式同步。",
    en: "Move the point in the canvas. The React controls follow. Both read and write the same audio parameters, so changes reach both views without a second store or synchronization code.",
  },
  stateLoading: {
    zh: "正在載入控制面板…",
    en: "Loading the shared controls…",
  },
  stateDocs: {
    zh: "兩個介面怎麼共用參數",
    en: "How state is shared",
  },
  timingLabel: {
    zh: "02 / 節拍",
    en: "02 / Timing",
  },
  timingTitle: {
    zh: "邊播邊改",
    en: "Schedule ahead.",
  },
  timingSubtitle: {
    zh: "鼓點照樣準",
    en: "Stay on the beat.",
  },
  timingBody: {
    zh: "播放時加幾個鼓點，再把速度調快。程式依照 Web Audio 的時鐘，提早排好每一拍。格子會跟著你聽到的鼓聲亮起來。",
    en: "Edit the beat you started above. Change tempo while it plays. The clock schedules notes ahead of playback using Web Audio time. The interface follows the time you hear.",
  },
  timingLoading: {
    zh: "正在載入節奏編輯器…",
    en: "Loading the pattern editor…",
  },
  timingHint: {
    zh: "點一下格子加上鼓點，再點一下就取消。點左邊的鼓聲名稱可以靜音。",
    en: "Tap a step to add or remove a hit. Voice labels toggle mute.",
  },
  timingDocs: {
    zh: "節拍怎麼排",
    en: "Explore the clock",
  },
  signalLabel: {
    zh: "03 / 訊號處理",
    en: "03 / Signal processing",
  },
  signalTitle: {
    zh: "調整濾波器",
    en: "Connect your",
  },
  signalSubtitle: {
    zh: "再加點回音",
    en: "signal path.",
  },
  signalBody: {
    zh: "先把上面的濾波滑桿往左拉，再按「關閉濾波器」比較音色。調整延遲時間，聽回音落在哪一拍。",
    en: "Filter the beat, add an echo, or bypass the filter. The graph helper manages connections between processors as routing changes. Reactive parameters control each effect.",
  },
  signalLoading: {
    zh: "正在載入效果器…",
    en: "Loading the effects strip…",
  },
  signalHint: {
    zh: "同一段聲音分兩路處理時，defineGraph 會依各個效果器標示的延遲時間，把兩路聲音對齊。",
    en: "For parallel paths, defineGraph also compensates declared processing latency. This filter and echo demo shows routing and parameter control.",
  },
  signalDocs: {
    zh: "延遲補償怎麼做",
    en: "How delay compensation works",
  },
  meterLabel: {
    zh: "04 / 響度",
    en: "04 / Analysis",
  },
  meterTitle: {
    zh: "把大鼓靜音",
    en: "Measure it.",
  },
  meterSubtitle: {
    zh: "響度差多少？",
    en: "Hear the numbers.",
  },
  meterBody: {
    zh: "播放時把大鼓靜音，再開回來。「瞬間」那條會馬上跟著動，「短期」顯示的是最近幾秒的平均響度。",
    en: "A meter taps the master output and reads loudness while the beat plays. Press play and watch the bars move.",
  },
  meterLoading: {
    zh: "正在載入響度表…",
    en: "Loading the loudness meter…",
  },
  meterHint: {
    zh: "響度表量的是主輸出，不會影響你聽到的聲音。",
    en: "The meter is a pass-through tap. It does not change the sound.",
  },
  meterDocs: {
    zh: "響度怎麼量",
    en: "How loudness metering works",
  },
  renderLabel: {
    zh: "05 / 匯出音檔",
    en: "05 / Rendering",
  },
  renderTitle: {
    zh: "把四小節",
    en: "Bounce it.",
  },
  renderSubtitle: {
    zh: "存成 WAV",
    en: "Faster than real time.",
  },
  renderBody: {
    zh: "不用等整段播完，就能把剛編的節奏轉成音檔。速度、濾波和回音都照目前的設定。確認波形後，按「下載 WAV」存檔。",
    en: "Render four bars of your pattern offline, with your tempo, filter and echo. Then look at the waveform and keep the WAV.",
  },
  renderLoading: {
    zh: "正在載入音檔匯出工具…",
    en: "Loading the bounce console…",
  },
  renderHint: {
    zh: "即時播放和離線輸出可以用同一組類別。",
    en: "The same classes run live and on an offline context.",
  },
  renderDocs: {
    zh: "離線輸出與 WAV 存檔",
    en: "Rendering and WAV export",
  },
  filesLabel: {
    zh: "06 / 專案檔",
    en: "06 / Files",
  },
  filesTitle: {
    zh: "換到 DAW",
    en: "Open it",
  },
  filesSubtitle: {
    zh: "接著編",
    en: "in a DAW.",
  },
  filesBody: {
    zh: "下載專案檔，拖進 Bitwig 或其他支援 DAWproject 的編曲軟體，就能接著改每一軌的鼓點。",
    en: "Turn the pattern into a project file. Drop it into Bitwig or another DAW and keep working there.",
  },
  filesLoading: {
    zh: "正在載入專案匯出工具…",
    en: "Loading the export console…",
  },
  filesHint: {
    zh: "檔案格式是 .dawproject。",
    en: "The file is a standard .dawproject archive.",
  },
  filesDocs: {
    zh: "怎麼在不同的 DAW 之間交換專案",
    en: "Save and exchange DAW files",
  },
  scoreLabel: {
    zh: "07 / 記譜",
    en: "07 / Notation",
  },
  scoreTitle: {
    zh: "把剛才的節奏",
    en: "Read it",
  },
  scoreSubtitle: {
    zh: "寫成鼓譜",
    en: "as a score.",
  },
  scoreBody: {
    zh: "按下播放，打到哪一拍，譜上的音符就會亮起來。回到上面加個鼓點，這裡的譜也會跟著改。",
    en: "The same pattern, written as a drum staff. Press play and the notes light up as they sound; click a step above and the score redraws.",
  },
  scoreLoading: {
    zh: "正在載入鼓譜…",
    en: "Loading the score…",
  },
  scoreHint: {
    zh: "同一份音符資料可以排成五線譜、簡譜，也能匯出 MusicXML。",
    en: "Staff, numbered notation and MusicXML from plain notes.",
  },
  scoreDocs: {
    zh: "看記譜文件",
    en: "Read the score docs",
  },
  staffroom: {
    zh: "開啟 Staffroom",
    en: "Open Staffroom",
  },
  toolkitLabel: {
    zh: "08 / 套件",
    en: "08 / The toolkit",
  },
  toolkitTitle: {
    zh: "先裝 core",
    en: "Pick the pieces",
  },
  toolkitSubtitle: {
    zh: "再挑套件",
    en: "your app needs.",
  },
  toolkitBody: {
    zh: "只想讓畫面跟著音量變化，裝 core 就夠了。要做播放器或上面那台鼓機，再加需要的套件。大部分套件搭配 core 就能用。",
    en: "Wrap one native audio parameter, add a player, or compose an engine like the groovebox above. Start with core and add packages when you need them: most work on their own with core.",
  },
  paramTitle: {
    zh: "在現有的程式裡加上淡出",
    en: "One parameter. Your existing graph.",
  },
  paramBody: {
    zh: "下面這段程式會讓音量在一秒內降到零。用 SchedulableParam 接上原本的 AudioParam，畫面就能讀到淡出過程中的音量。AudioContext 和接好的節點都可以沿用。",
    en: "A standalone SchedulableParam wraps a native AudioParam. Keep your AudioContext and nodes, schedule changes with the Web Audio API, and expose a reactive value to your interface.",
  },
  paramHint: {
    zh: "只要安裝 @audiorective/core，不用另外建引擎、寫處理器子類別或安裝介面框架。",
    en: "This example uses only @audiorective/core and its installed dependencies. It needs no engine, processor subclass, or UI binding.",
  },
  paramDocs: {
    zh: "看 SchedulableParam 的用法 ↗",
    en: "Explore SchedulableParam ↗",
  },
  fadeLabel: {
    zh: "一秒淡出",
    en: "IN YOUR EXISTING BROWSER AUDIO CODE",
  },
  fadeBody: {
    zh: "把 ctx 換成你的 AudioContext，gain 換成已經接好的 GainNode。用 volume.value 讀取音量，不再使用時呼叫 volume.dispose()。",
    en: "Here, ctx is your AudioContext and gain is a connected GainNode. Read volume.value in your UI; call volume.dispose() when you remove the wrapper.",
  },
  playbackTitle: {
    zh: "播放、取樣與離線輸出",
    en: "More than live playback",
  },
  playbackBody: {
    zh: "取樣器支援淡入淡出、倒放，也能同時播放多個音。多條訊號路徑合在一起時，可以用延遲補償把聲音對齊。",
    en: "Render audio offline, align parallel paths with automatic delay compensation, and use sampler fades, reverse playback, and polyphony.",
  },
  playbackDocs: {
    zh: "播放、接線與離線輸出 ↗",
    en: "Playback, routing, and rendering ↗",
  },
  pixiTitle: {
    zh: "用 PixiJS 畫控制面板",
    en: "Use your own renderer",
  },
  pixiBody: {
    zh: "上面那個可以拖曳圓點的面板，就是用 PixiJS 搭配 core 畫的。音訊引擎和畫面分開寫，不用再裝轉接套件。",
    en: "The canvas above uses PixiJS with core directly. No Pixi-specific package is needed. Keep UI code separate from the audio engine.",
  },
  pixiDocs: {
    zh: "看 PixiJS 範例 ↗",
    en: "Read the PixiJS guide ↗",
  },
  analysisLabel: {
    zh: "09 / 音樂分析",
    en: "09 / Listen to the music",
  },
  analysisTitle: {
    zh: "這首歌是什麼調？",
    en: "Beats, key and chords.",
  },
  analysisBody: {
    zh: "除了抓調性，也能找出每拍的位置、起音點、和弦和音高，量響度、替音樂加標籤。同一類分析器回傳的格式都一樣，換成自己的模型或後端服務，畫面也能沿用。",
    en: "Analyze a piece of audio for its onsets, beat grid, key, chords, tags, loudness and pitch. Every analyzer of a kind returns the same shape, so you can swap a built-in model for your own or a server.",
  },
  analysisDemo: {
    zh: "試試音樂分析 ↗",
    en: "Try the analysis demo ↗",
  },
  keyLabel: {
    zh: "找調性，不用下載模型",
    en: "FIND THE KEY, NO MODEL DOWNLOAD",
  },
  analysisDocs: {
    zh: "看音樂分析文件 ↗",
    en: "Read the analysis guide ↗",
  },
  appsLabel: {
    zh: "09 / 作品",
    en: "09 / Built with it",
  },
  appsTitle: {
    zh: "寫譜、編曲",
    en: "From a primitive",
  },
  appsSubtitle: {
    zh: "還能織圍巾",
    en: "to a full app.",
  },
  appsBody: {
    zh: "下面這幾款都用到了 Audiorective。想看聲音怎麼變成圍巾上的花紋，可以先玩 Sound Loom，再看它的原始碼。",
    en: "Arrange a song in a DAW, write a score with an AI agent beside you, or scratch a song to knit a scarf. Open a project to play it, then follow the source to see how it works.",
  },
  appsHint: {
    zh: "每一款都能直接玩，也能看原始碼。Mochi 系列還能下載到 DAW 使用。",
    en: "Play in your browser, explore the source or download the Mochi plugins for your DAW.",
  },
  agentsLabel: {
    zh: "10 / AI 程式助手",
    en: "10 / Build with agents",
  },
  agentsTitle: {
    zh: "請 AI 寫一台鼓機",
    en: "The patterns behind the API.",
  },
  agentsBody: {
    zh: "把這段指令貼給你的程式助手，請它用 React 寫一台 16 步鼓機。Audiorective 的技能檔會告訴它該用哪些套件、怎麼排鼓點，以及怎麼把按鈕接到音訊引擎。",
    en: "Agent skills guide your coding assistant through choosing primitives, scheduling audio, managing processor lifecycles, and connecting UI frameworks.",
  },
  agentsHint: {
    zh: "技能檔裡也有 API 文件連結，方便你對照程式碼，看看每個元件怎麼用。",
    en: "The skills link to the API documentation and explain how the pieces work together. You can read the same guidance and inspect the code your agent produces.",
  },
  mcpIntro: {
    zh: "如果想讓 AI 直接改譜或編曲，",
    en: "An agent can also drive a running app.",
  },
  mcpBody: {
    zh: "能讓助手在你開著的頁面裡讀取、編輯和試聽歌曲。",
    en: "lets it read the song, edit it and listen to the result, in the same page you are using.",
  },
  mcpDocs: {
    zh: "用 MCP 連接 AI 助手 ↗",
    en: "Connect an agent with MCP ↗",
  },
  promptLabel: {
    zh: "複製這段給程式助手",
    en: "PASTE THIS INTO YOUR CODING AGENT",
  },
  skillsTitle: {
    zh: "兩份技能檔怎麼選",
    en: "From a primitive to an application",
  },
  skillsBody: {
    zh: "做播放器或鼓機，先看應用程式開發指南。要自己寫樂器或效果器，處理器開發指南有參數設定、接線和釋放資源的範例。",
    en: "The app-building skill covers playback, timing, and integration. The processor-authoring skill covers parameters, graph wiring, and cleanup for custom instruments and effects.",
  },
  skillsDocs: {
    zh: "看技能檔 ↗",
    en: "Read the skills ↗",
  },
  startLabel: {
    zh: "入門教學",
    en: "Make it yours",
  },
  startTitle: {
    zh: "先讓網頁發出聲音",
    en: "Start with one primitive.",
  },
  startBody: {
    zh: "裝好 core，跟著教學寫出第一個音。想看一整台鼓機怎麼運作，也可以直接讀這一頁的原始碼。",
    en: "Install core, choose a primitive, and add it to your browser audio code. Follow the guide for a first playable tone, or explore the complete groovebox source.",
  },
  firstTone: {
    zh: "播放第一個音 ↗",
    en: "Play your first tone ↗",
  },
  moreExamples: {
    zh: "看其他範例",
    en: "More working examples",
  },
  installLabel: {
    zh: "安裝 core",
    en: "START WITH CORE",
  },
  installHint: {
    zh: "這台鼓機還用到了 clock、effects 和 React 套件。",
    en: "The groovebox also uses clock, effects, and React bindings.",
  },
  source: {
    zh: "看鼓機原始碼 ↗",
    en: "Read the demo source ↗",
  },
};
export const stats = (packages: number, apps: number) => ({
  en: `${packages} packages · ${apps} apps · Agent skills`,
  zh: `${packages} 個套件 · ${apps} 款應用程式 · AI 助手技能`,
});
export const browse = (apps: number) => ({ en: `Browse all ${apps} apps`, zh: `看全部 ${apps} 款應用程式` });
