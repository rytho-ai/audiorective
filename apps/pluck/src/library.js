export async function library(select, upload) {
  const local = import.meta.env.DEV || import.meta.env.VITE_PLUCK_ALBUM === "1";
  const list = local
    ? (await import("./album")).tracks
    : [{ title: "Stems Groove", artist: "audiorective", file: (await import("../../dj-booth/public/demo/stems-groove.mp3?url")).default }];
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Choose track");
  dialog.innerHTML =
    '<header><strong>THE BEST HIPHOP ALBUM</strong><button aria-label="Close">✕</button></header><p>DJ Booth · First 60 seconds of each track</p><button class="local">＋ Open your own song</button><div class="songs"></div>';
  if (!local) {
    dialog.querySelector("strong").textContent = "Music playground";
    dialog.querySelector("p").textContent = "Local files stay in your browser.";
  }
  document.body.append(dialog);
  const songs = dialog.querySelector(".songs");
  const open = () => {
    dialog.showModal();
    const current = songs.querySelector("[aria-current=true]");
    if (current) {
      current.focus();
      current.scrollIntoView({ block: "nearest" });
    }
  };
  document.querySelector(".file").onclick = open;
  document.querySelector("#track").onclick = open;
  dialog.querySelector("header button").onclick = () => dialog.close();
  dialog.querySelector(".local").onclick = () => {
    dialog.close();
    upload.click();
  };
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close();
  };
  list.forEach(({ title, artist }, i) => {
    const b = document.createElement("button");
    b.innerHTML = "<span></span><div><b></b><small></small></div>";
    b.querySelector("span").textContent = String(i + 1).padStart(2, "0");
    b.querySelector("b").textContent = title;
    b.querySelector("small").textContent = artist;
    b.onclick = () => {
      dialog.close();
      select(list[i]);
    };
    songs.append(b);
  });
  return {
    // Cue the vocal pickup only on first open. Manual selections keep the full intro.
    initial: local && list[0].title === "Sample This" ? { ...list[0], cue: 28 } : list[0],
    mark(file) {
      list.forEach((item, i) => songs.children[i].setAttribute("aria-current", String(item.file === file)));
    },
  };
}
