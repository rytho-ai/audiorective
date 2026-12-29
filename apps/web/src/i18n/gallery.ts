type Copy = { en: string; zh: string };
export const categories: Record<string, string> = {
  All: "全部",
  Plugin: "外掛",
  Studio: "編曲與混音",
  Instruments: "樂器",
  "Games & Worlds": "遊戲與互動場景",
  "Sound Art": "聲音藝術",
};
export const appDescriptions: Record<string, Copy> = {
  "daw-studio": {
    en: "Remix a demo song in the arrangement or launch clips on the beat.",
    zh: "打開示範曲，把主歌和副歌換個位置。切到 Session，還能跟著拍子切換整組片段。",
  },
  staffroom: {
    en: "Write, play and download scores in your browser. An AI agent can join through MCP on your own machine.",
    zh: "用滑鼠或鍵盤寫譜，按空白鍵試聽，寫好就能下載。也可以在自己的電腦上用 MCP 接上 AI 助手，一起改譜。",
  },
  "dj-booth": {
    en: "Mix two hip-hop tracks with the ARC-2 jog wheels, EQ and crossfader.",
    zh: "在 ARC-2 上按 Sync 對拍，再把推桿從 A 慢慢推到 B，讓兩首歌接在一起。",
  },
  "guitar-studio": {
    en: "Strum a chord or plug in a guitar and shape its tone with pedals and an amp.",
    zh: "按空白鍵刷個和弦，換顆效果器試試。手邊有吉他的話，也可以直接接進來彈。",
  },
  "slab-sampler": {
    en: "A hand-held performance sampler: pads, patterns, sidechain and skip-back capture.",
    zh: "忘了按錄音也沒關係。按 ROLL 把剛打的那段節奏抓回來，存到取樣器的打擊墊上。",
  },
  "skiff-rack": {
    en: "A modular synth: patch modules with cables while a sequencer plays.",
    zh: "先讓貝斯跑起來，再動手接線。試試把同一條線接到不同的插孔。",
  },
  "auto-pitch": {
    en: "Sing and hear your voice pulled to the nearest note.",
    zh: "對著麥克風唱幾句，把修音速度調快，再切回原聲聽聽看。",
  },
  "glass-piano": {
    en: "Choose a piano tone and hold the sustain pedal to let the strings ring.",
    zh: "挑一種鋼琴音色，用電腦鍵盤彈奏。按住空白鍵踩下延音踏板，讓琴弦繼續共鳴。",
  },
  "music-pinball": {
    en: "Place bells and drums on the board, then launch a ball to play them.",
    zh: "在彈珠台上擺好鈴和鼓。第一顆彈珠敲出的節奏會一直重播，再發一顆就能疊上去。",
  },
  "sound-loom": {
    en: "Scratch a song forward and backward to knit its rhythm into a scarf.",
    zh: "丟一首歌進來，按左右方向鍵來回刷碟。刷出來的節奏會織成圍巾上的花紋。",
  },
  "singing-garden": {
    en: "Move singers around the island to change their distance and direction.",
    zh: "在島上種出一支合唱團。把歌手從左邊拉到右邊，歌聲也會跟著移動。",
  },
  mochi: {
    en: "Play a soft vibraphone or feed the rabbit a sound to scatter into grains.",
    zh: "彈奏溫潤的鐵琴，或餵兔子一段聲音，在牠肚子上拖曳，聽它散成顆粒。",
  },
  "mochi-color": {
    en: "Press a tape rabbit for warmth and slide sideways for wobble.",
    zh: "往下壓兔子讓聲音變暖，左右拖讓音高搖晃。放手後保留音色。",
  },
  "mochi-play": {
    en: "Pull an ear to slow a loop, or hold a pad to freeze, repeat or reverse it.",
    zh: "拉耳朵讓音樂慢下來，按住按鈕凍結、重複或倒放，放開就回到原拍。",
  },
  "draw-synth": {
    en: "Draw one cycle of a wave and hear it played from a step ring.",
    zh: "畫一段波形，按播放。旋律還在跑的時候，拉一拉金色曲線就能改音色。",
  },
  "rhythm-game": {
    en: "Hit notes on a drum line, judged against what you hear.",
    zh: "跟著音樂敲鼓面、打鼓邊，看看有沒有跟上拍子。同一首歌也能切換成旋律模式。",
  },
  "earshot-gallery": {
    en: "Walk a night gallery where each exhibit's sound comes from where it stands.",
    zh: "戴上耳機逛藝廊。把收音機搬到另一張桌子，再轉過身，聽聽聲音從哪裡來。",
  },
  "draw-to-music": {
    en: "Paint and erase a score.",
    zh: "用蠟筆畫一條旋律。拿橡皮擦把線擦掉一小段，音樂就會在那裡停一下。",
  },
  "sound-clay": {
    en: "Shape and fire playable pottery.",
    zh: "一邊拉坏，一邊敲敲看。捏出喜歡的聲音，就把陶器送進窯裡燒。",
  },
  "brass-rain": {
    en: "Conduct a suspended percussion sculpture.",
    zh: "拉開一顆吊球再放手，聽它一路撞出什麼節奏。",
  },
  "light-table": {
    en: "Patch a tabletop instrument.",
    zh: "移動發光桌面上的圓盤來改變聲音。碰一下連接線，聲音就會中斷。",
  },
  "no-input-mixer": {
    en: "Explore a mixer feedback loop.",
    zh: "先把音量轉小。把混音器的輸出接回輸入，光靠回授就能發聲。按 Esc 可以切斷回授。",
  },
  pluck: {
    en: "Pull the glass tube to bend pitch. Drag sideways to scratch.",
    zh: "上下拉動玻璃管改變音高，左右拖曳就能搓碟。",
  },
  "tape-decay": {
    en: "Wear down a tape loop by fading its volume or its high frequencies.",
    zh: "讓同一段錄音帶一遍遍地播。試試讓音量逐漸變小，或讓高頻慢慢消失。",
  },
  "glass-trumpet": {
    en: "Control breath and valve fingering together to change pitch.",
    zh: "按住空白鍵吹小號，用上下鍵控制氣流，再用數字鍵換指法。",
  },
  "glass-singer": {
    en: "Press a glass singer and move to change the note and the vowel, or let the two sing a duet computed from lungs to lips.",
    zh: "按住玻璃歌手移動，換音高和母音；也可以聽兩人對唱，聲音從肺到嘴唇都是算出來的。",
  },
  "glass-drum": {
    en: "Watch a glass drummer play, then hit the drums yourself: where and how hard you strike changes the sound.",
    zh: "看玻璃鼓手打鼓，再自己敲：敲在哪裡、多用力，聲音都不一樣。",
  },
  "glass-bass": {
    en: "Watch a glass bassist play, then pluck, fret and slide on four computed strings.",
    zh: "看玻璃貝斯手彈奏，再自己撥弦、按格、滑音，四條弦都是算出來的。",
  },
  glassblower: {
    en: "Shape glass and tune it with water.",
    zh: "趁玻璃還熱的時候吹出形狀。換到玻璃杯，敲一下、加點水，再敲一次比比音高。",
  },
  "sonic-kaleidoscope": {
    en: "Compose with mirrored sound fragments.",
    zh: "從同一段音樂裡挑幾個聲音，拼成彩色萬花筒。點一片玻璃，聽聽整段音樂怎麼變。",
  },
};
export const examples: Record<string, { title: Copy; blurb: Copy }> = {
  faces: {
    title: { en: "One Engine, Four Faces", zh: "同一個引擎，四種介面" },
    blurb: { en: "Edit a beat in four different interfaces without stopping the music.", zh: "播放中切換四種介面，接著編輯同一段節奏。" },
  },
  "piano-roll": {
    title: {
      en: "MIDI Piano Roll",
      zh: "MIDI 鋼琴卷軸",
    },
    blurb: {
      en: "Play an on-screen or computer keyboard and record into a looping piano roll; sounding notes light up.",
      zh: "用螢幕琴鍵或電腦鍵盤錄一段旋律。循環播放時，彈到哪個音，那個音就會亮起來。",
    },
  },
  waveform: {
    title: {
      en: "Chop Sampler",
      zh: "取樣切片",
    },
    blurb: {
      en: "Chop a drum loop into eight slices and play them from pads or the 1–8 keys.",
      zh: "把一段鼓聲切成八段，用打擊墊或數字鍵 1–8 重新排出節奏。",
    },
  },
  livehouse: {
    title: {
      en: "Livehouse PA Simulator",
      zh: "Live House 現場混音",
    },
    blurb: {
      en: "Move sound sources in a 3D venue. Mix the same engine through PlayCanvas, React, and Three.js interfaces.",
      zh: "在 3D 場地裡移動音源。切換 PlayCanvas、React 和 Three.js 三種介面，操作的都是同一台混音器。",
    },
  },
  sequencer: {
    title: {
      en: "Step Sequencer",
      zh: "步進編輯器",
    },
    blurb: {
      en: "Click steps to build a four-track beat and change the tempo while it plays.",
      zh: "點格子編出四軌鼓點，邊播邊調速度。",
    },
  },
  pixi: {
    title: {
      en: "XY Synth",
      zh: "XY 合成器",
    },
    blurb: {
      en: "An XY synth: each finger plays a note of a scale over a live spectrum drawn with PixiJS.",
      zh: "在 PixiJS 畫出的即時頻譜上滑動手指。每根手指各彈一個音，幾根手指一起按就能彈和弦。",
    },
  },
  "fx-chain": {
    title: {
      en: "FX Pedalboard",
      zh: "效果器串接",
    },
    blurb: {
      en: "Build a pedalboard for a drum loop, reorder the effects, then render four bars to a WAV file.",
      zh: "拖曳踏板換順序，比較同一段鼓聲經過不同效果器的差別。也能把四小節存成 WAV 檔。",
    },
  },
  analysis: {
    title: {
      en: "Music Analysis",
      zh: "音樂分析",
    },
    blurb: {
      en: "Press play and follow the song: chord, beat, melody, loudness and a spectrogram, analysed in your browser.",
      zh: "按下播放，看看和弦在哪裡換、旋律怎麼走。節拍、響度和頻譜也會跟著音樂更新。",
    },
  },
  launcher: {
    title: {
      en: "Clip Launcher",
      zh: "片段播放",
    },
    blurb: {
      en: "Launch drum, bass and chord loops on the next bar, or switch a whole row with a scene.",
      zh: "點一下鼓、貝斯或和弦，片段就會在下一小節進來。也可以切換場景，整排一起換。",
    },
  },
};
