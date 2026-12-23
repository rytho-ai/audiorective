import "./i18n";
const query = new URLSearchParams(location.search);
if (query.has("classic") || query.has("mcp")) {
  document.title = "Classic Rig · Guitar Studio";
  void import("./main");
} else {
  document.querySelector("#root")!.innerHTML =
    '<p style="color:#efce97;background:#100f10;position:fixed;inset:0;margin:0;display:grid;place-content:center;font:16px system-ui">Setting up the studio…</p>';
  import("./studio/index").catch((error) => {
    console.error(error);
    document.querySelector("#root")!.innerHTML = '<p>Studio graphics unavailable. <a href="?classic">Open Classic Rig</a></p>';
  });
}
