export const downloadCopy = {
  en: {
    label: "Download plugin",
    title: (name: string) => `Take ${name} to your DAW.`,
    synth: "Play the same instrument on a MIDI track.",
    effect: "Use the same effect on an audio track.",
    choose: "Choose your computer’s operating system.",
    download: (os: string) => `Download for ${os}`,
    others: "Other platforms",
    unsigned: "Mac and Windows installers are unsigned.",
    close: "Close",
  },
  zh: {
    label: "下載外掛",
    title: (name: string) => `在 DAW 裡使用 ${name}`,
    synth: "在 MIDI 音軌上演奏同一款樂器。",
    effect: "在音訊軌上使用同一款效果器。",
    choose: "請選擇電腦的作業系統。",
    download: (os: string) => `下載 ${os} 版`,
    others: "其他平台",
    unsigned: "Mac 與 Windows 安裝檔未簽署。",
    close: "關閉",
  },
};
