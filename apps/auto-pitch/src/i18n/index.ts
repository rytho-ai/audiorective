import { instrumentLanguage } from "../../../instrument-language";

export const t = instrumentLanguage({
  key: "audiorective.auto-pitch.language",
  anchors: ".first-play",
  labels: { en: "Language", zh: "語言", name: "繁體中文", short: "繁中" },
  format(source) {
    const root = source.match(/^Root ([A-G]#?)$/);
    if (root) return "主音 " + root[1];
    const scale = source.match(/^Scale · ([A-G]#?) (Major|Minor)$/);
    if (scale) return scale[1] + (scale[2] === "Major" ? " 大調" : " 小調");
    if (/^Target [A-G]/.test(source)) return source.replace("Target ", "目標音 ");
    if (source.startsWith("Cannot open microphone ("))
      return source
        .replace("Cannot open microphone (", "無法開啟麥克風（")
        .replace("). Other sources are still available.", "）。可以先用其他音源。");
    if (source.includes("Output: baseLatency"))
      return source
        .replace("Test voice and Vocal clip have no device input latency.", "測試人聲和人聲片段沒有裝置輸入延遲。")
        .replace("No microphone latency reported (no latency in track settings).", "瀏覽器未提供麥克風延遲資料。")
        .replace("Reported microphone latency ", "麥克風回報延遲 ")
        .replace("Measuring latency…", "正在測量延遲…")
        .replace("Processing: Bypassed, no pitch shift (0 ms).", "已暫停修音，移調延遲為 0 毫秒。")
        .replace(
          /Processing: Pitch shift (\d+) samples \(([\d.]+) ms, measured offline, declared (\d+)\)\./,
          "移調延遲實測 $1 個取樣點（離線測量 $2 毫秒，標示值 $3 個取樣點）。",
        )
        .replace(
          /Detection ([\d.]+) ms \(Detector window ([\d.]+) \+ hop ([\d.]+), worst case. Prediction compensates for this delay\)\./,
          "偵測最多需 $1 毫秒（分析長度 $2 加上間隔 $3 毫秒），會用預測補償延遲。",
        )
        .replace("Output: baseLatency ", "輸出：基本延遲 ")
        .replace(" + outputLatency ", " ＋ 輸出延遲 ")
        .replace("Not reported", "未提供")
        .replace(". Median clock offset (currentTime − heard) ", "。時鐘偏移中位數（目前時間減去聽到的時間）")
        .replace(", including graph latency ", "，包含音訊處理延遲 ");
  },
  messages: {
    "How to play": "怎麼玩",
    "2 / 4 Listen to the original": "2 / 4 聽聽原音",
    "Tap Bypass correction. Listen for the pitch wandering away from the target.": "按「暫停修音」，聽聽音高在哪裡偏離了目標。",
    "3 / 4 Bring it back in tune": "3 / 4 再打開修音",
    "Tap again to hear the voice snap back onto the scale.": "再按一次，聽聽人聲怎麼回到音階上。",
    "4 / 4 End the comparison": "4 / 4 結束試聽",
    "Press Stop when you’re ready to try another source.": "想換個音源試試，先按「停止」。",
    "About {ms} ms": "約 {ms} 毫秒",
    Live: "即時",
    Running: "運作中",
    "Start microphone": "開啟麥克風",
    "Start vocal clip": "播放人聲片段",
    Start: "開始",
    Listening: "聆聽中",
    Bypassed: "已暫停修音",
    "Correction on": "修音開啟",
    Off: "關閉",
    On: "開啟",
    "Enable correction": "開啟修音",
    "Scale ·": "音階 ·",
    "ON AIR": "播放中",
    Ready: "就緒",
    "Live Pitch Correction": "即時修音",
    "Sing with headphones on. Each note moves to the nearest pitch in your scale.": "戴上耳機唱幾個音，聲音會自動靠近音階裡最近的音。",
    "Wear headphones to avoid feedback": "請戴耳機，避免麥克風回授",
    "Use headphones to keep playback out of the mic": "戴上耳機，麥克風才不會收到喇叭的聲音",
    Input: "輸入",
    "Input level": "輸入音量",
    Source: "音源",
    Microphone: "麥克風",
    "Test voice": "測試人聲",
    "Vocal clip": "人聲片段",
    "Pitch trace": "音高曲線",
    "Your pitch": "你的音高",
    "Target pitch": "目標音高",
    Stop: "停止",
    "Choose a source above or start here": "從上方選擇音源，也可以先試聽",
    "Start test voice": "播放測試人聲",
    "A synthesized vocal slightly off pitch": "用合成器模擬稍微走音的人聲",
    Dismiss: "關閉",
    "Current pitch": "目前音高",
    "Current note": "目前音名",
    "Sing a note": "唱一個音試試",
    "−50 Flat": "−50 偏低",
    "In tune": "音準正確",
    "Sharp +50": "偏高 +50",
    Dry: "原音",
    Tuned: "修音後",
    "Retune speed, robotic to natural": "修音速度，從機械感到自然",
    "Retune speed": "修音速度",
    "Robotic ←→ Natural": "機械感 ←→ 自然",
    "Scale · C Major": "音階 · C 大調",
    "Root note (select a key)": "主音（選調）",
    Scale: "音階",
    Chromatic: "半音階",
    Major: "大調",
    Minor: "小調",
    "Bypass correction": "暫停修音",
    "Mix: 0% dry, 100% fully tuned": "0% 是原音，100% 是修音後的聲音",
    Mix: "混音",
    "Dry / wet": "原音／修音",
    "Input error": "修音前偏差",
    cents: "音分",
    "4 s median": "最近 4 秒的中位數",
    "Output error": "修音後偏差",
    "Measured after correction": "修音後量得的音準偏差",
    "Mic to headphones": "麥克風到耳機",
    "Measured on start": "啟動時測量",
    "Measured over the last 4 seconds at input and output.": "比較最近 4 秒內，修音前後的音準偏差。",
    "How we measure": "怎麼測量",
    ": An offline impulse measures pitch shift delay. The browser and device report input and output latency.":
      "：用短促的脈衝測出移調需要的時間，再加上瀏覽器和裝置回報的輸入、輸出延遲。",
    "Measured latency": "延遲時間",
    ": We measure the median distance in cents to the nearest scale note before and after correction.":
      "：比較修音前後的音高，算出離最近音階音的距離，取中位數，單位是音分。",
    "Pitch error": "音準偏差",
    ": Slower correction sounds natural. Faster settings sound robotic. Change scale or root without interrupting playback.":
      "：修得慢，聽起來比較自然。修得快，機械感比較重。播放中也能換音階或主音。",
    "Smooth note changes": "音高轉換",
    "Latency is measured on start.": "啟動時會測量延遲。",
    Skip: "略過",
    "1 / 4 Hear pitch correction": "1 / 4 聽聽修音效果",
    "Start the test voice to hear a drifting note pulled into tune. No microphone needed.":
      "播放測試人聲，聽聽走音的地方怎麼被修回來。不用接麥克風。",
    Root: "主音",
    Instant: "立即",
    "Scale · Chromatic": "音階 · 半音階",
    "Instant (robotic)": "立即（機械感）",
    "Bypassed · Dry signal": "修音暫停 · 原音",
    "No pitch detected": "沒有偵測到音高",
    "On pitch": "音準正確",
    Flat: "偏低",
    Sharp: "偏高",
    "Microphone access denied. Allow access in the address bar or try Test voice or Vocal clip.":
      "瀏覽器未允許使用麥克風。請在網址列開啟權限，或改用測試人聲或人聲片段。",
    "No microphone found. Connect one or try Test voice or Vocal clip.": "找不到麥克風。請先接上麥克風，或改用測試人聲或人聲片段。",
    "Microphone busy. Close other apps using it or choose another source.": "麥克風使用中。請關閉其他使用麥克風的程式，或換個音源。",
    "Microphone disconnected. Reconnect it or try Test voice or Vocal clip.": "麥克風已拔除。請重新接上，或改用測試人聲或人聲片段。",
    "P90 {n} cents": "第 90 百分位 {n} 音分",
    "Input {n} ms": "輸入 {n} 毫秒",
    "Output {n} ms": "輸出 {n} 毫秒",
    "Processing {n} ms": "處理 {n} 毫秒",
    "Flat {n} cents": "低了 {n} 音分",
    "Sharp {n} cents": "高了 {n} 音分",
    "Input — ms": "輸入 — 毫秒",
    "Output — ms": "輸出 — 毫秒",
    "Test voice and Vocal clip have no device input latency": "測試人聲和人聲片段沒有裝置輸入延遲",
    "Measuring latency…": "正在測量延遲…",
    "No microphone latency reported (no latency in track settings)": "瀏覽器未提供麥克風延遲資料",
    "Reported microphone latency {n} ms": "麥克風回報的延遲為 {n} 毫秒",
    "Bypassed, no pitch shift (0 ms)": "暫停修音，沒有移調延遲（0 毫秒）",
  },
});
