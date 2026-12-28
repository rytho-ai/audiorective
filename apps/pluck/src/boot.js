import "./i18n";
import { restoreLook } from "./pixel";
import { installGuide } from "../../play-guide";
restoreLook();
installGuide("pluck", "#play", "Play track");
const panel = document.querySelector("#instructions");
const loading = document.querySelector("#loading");
function placeProgress() {
  if (panel.open) panel.querySelector("form").before(loading);
  else document.querySelector("section").append(loading);
}
placeProgress();
panel.addEventListener("toggle", placeProgress);
panel.addEventListener("close", placeProgress);
import("./main.js").catch((error) => {
  console.error(error);
  loading.hidden = false;
  loading.querySelector("progress").hidden = true;
  loading.querySelector("span").textContent = "Audio unavailable. Open over HTTPS or localhost.";
  const retry = loading.querySelector("button");
  retry.hidden = false;
  retry.onclick = () => location.reload();
});
