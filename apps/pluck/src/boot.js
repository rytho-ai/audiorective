import "./i18n";
import { installGuide } from "../../play-guide";
installGuide("pluck", "#play", "Play track");
import("./main.js").catch((error) => {
  console.error(error);
  document.querySelector("#hint").textContent = "Audio unavailable. Open over HTTPS or localhost.";
});
