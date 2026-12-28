import { effect } from "@audiorective/core";

export function loadingStatus(loader) {
  const box = document.querySelector("#loading");
  const hint = document.querySelector("#hint");
  const meter = box.querySelector("progress");
  const phase = box.querySelector("span");
  const amount = box.querySelector("output");
  const retry = box.querySelector("button");

  function report(progress) {
    const { phase: step, loadedBytes, totalBytes } = progress ?? {};
    const transfer = step === "download" || step === "read";
    const label = step === "download" ? "Downloading…" : step === "read" ? "Reading file…" : step === "decode" ? "Decoding…" : "Preparing…";
    if (phase.dataset.step !== label) {
      phase.dataset.step = label;
      phase.textContent = label;
    }
    if (transfer && totalBytes) {
      meter.max = totalBytes;
      meter.value = loadedBytes;
      amount.textContent = Math.floor((100 * loadedBytes) / totalBytes) + "%";
    } else {
      meter.removeAttribute("value");
      amount.textContent = transfer && loadedBytes ? (loadedBytes / 1e6).toFixed(1) + " MB" : "";
    }
  }
  const dispose = effect(() => report(loader.cells.loadProgress.value));
  window.addEventListener("pagehide", (e) => {
    if (!e.persisted) dispose();
  });
  return {
    begin(title) {
      box.querySelector("strong").textContent = title;
      retry.hidden = true;
      retry.onclick = null;
      meter.hidden = false;
      box.hidden = false;
      hint.hidden = true;
      report(null);
    },
    done() {
      box.hidden = true;
      hint.hidden = false;
    },
    failed(again) {
      delete phase.dataset.step;
      phase.textContent = "Could not load audio. Try another track.";
      amount.textContent = "";
      meter.hidden = true;
      retry.hidden = false;
      retry.onclick = again;
    },
  };
}
