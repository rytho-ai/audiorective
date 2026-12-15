// (g) Projects: the start screen, several projects stored separately in IndexedDB, switching, rename / duplicate / delete,
// importing a .dawproject, closing back to the start screen, autosave off, and the migration of the old single autosave.
import { assert, fileMenu, run, waitToast } from "./lib.mjs";

const noModal = (page) => page.waitForFunction(() => !document.querySelector(".modal-backdrop"));
const row = (page, name) => page.locator(`[data-role="project-row"][data-name="${name}"]`);
const open = (page, title) =>
  page.waitForFunction((t) => !document.body.dataset.start && !document.querySelector(".boot-overlay") && window.app.project.title === t, title, {
    timeout: 60_000,
  });
const tracks = (page) => page.evaluate(() => window.app.project.tracks.length);
const startScreen = (page) =>
  page.waitForFunction(
    () => document.body.dataset.booted && document.body.dataset.start === "open" && !document.querySelector(".boot-overlay"),
    null,
    { timeout: 30_000 },
  );
/** Back to a fresh start screen (a reload without any flag). */
async function reloadToStart(page) {
  await page.goto(new URL(page.url()).origin + "/");
  await startScreen(page);
  await page.waitForFunction(() => document.querySelector('[data-role="empty"]') || document.querySelector('[data-role="project-row"]'));
}
const stored = (page) =>
  page.evaluate(
    () =>
      new Promise((ok, fail) => {
        const req = indexedDB.open("studio-autosave");
        req.onsuccess = () => {
          const db = req.result;
          const all = db.transaction("projects").objectStore("projects").getAll();
          all.onsuccess = () => (db.close(), ok(all.result));
          all.onerror = () => fail(all.error);
        };
        req.onerror = () => fail(req.error);
      }),
  );
async function newProject(page, name, viaMenu = false) {
  if (viaMenu) await fileMenu(page, "file.new");
  else await page.locator('[data-role="start-new"]').click();
  await page.locator('[data-role="name-input"]').fill(name);
  await page.locator('[data-role="prompt-ok"]').click();
  await noModal(page);
  await open(page, name);
}
/** Opens a recent tile's ⋯ menu and picks an item (row-rename / row-duplicate / row-delete). */
async function menuItem(page, name, role) {
  await row(page, name).locator('[data-role="row-menu-button"]').click();
  await row(page, name).locator(`[data-role="${role}"]`).click();
}
const addTrack = async (page, kind, n = 1) => {
  const before = await tracks(page);
  for (let i = 0; i < n; i++) await page.locator(`[data-role="add-${kind}"]`).click();
  await page.waitForFunction((c) => window.app.project.tracks.length === c, before + n);
};
const savedTracks = async (page, name) => (await stored(page)).find((m) => m.name === name)?.tracks;
const waitSaved = (page, name, count) =>
  page
    .waitForFunction(() => true)
    .then(async () => {
      for (let i = 0; i < 100; i++) {
        if ((await savedTracks(page, name)) === count) return;
        await page.waitForTimeout(100);
      }
      throw new Error(`${name} never saved with ${count} tracks`);
    });

await run("projects", async ({ newStudio }) => {
  const page = await newStudio({ project: null });

  // ---- empty start screen
  assert.equal(await page.locator('[data-role="empty"]').count(), 1, "empty state");
  // keys must not reach the hidden editor while the start screen is up
  await page.evaluate(() => document.activeElement?.blur()); // (Space on a focused button would just press it)
  await page.keyboard.press("Space");
  assert.equal(await page.evaluate(() => window.app.ws.transport.state.value), "stopped", "space ignored under the start screen");

  // ---- new project from the 基本 4 軌 recipe -> edit -> rename from the top bar
  await page.locator('[data-id="basic"] [data-role="recipe-open"]').click();
  await open(page, "基本 4 軌");
  assert.equal(await tracks(page), 4, "the basic recipe has four tracks");
  await addTrack(page, "midi");
  await page.locator('[data-role="project-name"]').click();
  await page.locator('[data-role="project-name-input"]').fill("專案甲");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.app.project.title === "專案甲");
  assert.equal(await page.locator('[data-role="project-name"]').innerText(), "專案甲");
  await waitSaved(page, "專案甲", 5);

  // ---- reload -> 繼續上次的工作 restores it
  await reloadToStart(page);
  assert.match(await row(page, "專案甲").innerText(), /5 軌/);
  await row(page, "專案甲").locator('[data-role="row-open"]').click();
  await open(page, "專案甲");
  assert.equal(await tracks(page), 5, "restored with its edit");

  // ---- second project from the 檔案 menu, edited separately
  await newProject(page, "專案乙", true);
  assert.equal(await tracks(page), 0);
  await addTrack(page, "audio", 2);
  await waitSaved(page, "專案乙", 2);

  // ---- switch through the list: each keeps its own edits
  await fileMenu(page, "file.projects");
  await page.locator('[data-role="start-back"]').waitFor();
  await page.waitForFunction(() => getComputedStyle(document.querySelector(".start")).opacity === "1", null, { timeout: 3000 }); // really visible, not a stuck fade-out
  assert.equal(await page.locator('[data-role="project-row"]').count(), 2);
  assert.equal(await row(page, "專案乙").getAttribute("data-current"), "true");
  await row(page, "專案乙").locator('[data-role="row-menu-button"]').click();
  assert.equal(await row(page, "專案乙").locator('[data-role="row-delete"]').count(), 0, "the open project cannot be deleted from the list");
  assert.equal(await row(page, "專案乙").locator('[data-role="row-rename"]').count(), 1, "but it can be renamed");
  await page.keyboard.press("Escape"); // closes the menu only (the screen stays)
  assert.equal(await row(page, "專案乙").locator('[data-role="row-rename"]').count(), 0, "Esc closes the menu");
  await row(page, "專案甲").locator('[data-role="row-open"]').click();
  await open(page, "專案甲");
  assert.equal(await tracks(page), 5);
  await addTrack(page, "audio"); // 6
  await fileMenu(page, "file.projects"); // flushes first
  await page.locator('[data-role="start-back"]').click(); // back to the open project untouched
  await page.waitForFunction(() => !document.body.dataset.start);
  assert.equal(await page.evaluate(() => window.app.project.title), "專案甲");
  await fileMenu(page, "file.projects");
  await row(page, "專案乙").locator('[data-role="row-open"]').click();
  await open(page, "專案乙");
  assert.equal(await tracks(page), 2, "乙 kept its own two tracks");
  assert.equal(await savedTracks(page, "專案甲"), 6, "甲 was saved with its newest edit when it was left");

  // ---- rename (a closed project), duplicate, delete with a naming confirm
  await fileMenu(page, "file.close");
  await startScreen(page);
  // inline rename: Esc cancels, Enter commits
  await menuItem(page, "專案乙", "row-rename");
  await page.locator('[data-role="rename-input"]').fill("不要這個名字");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector('[data-role="rename-input"]'));
  assert.equal(await row(page, "專案乙").count(), 1, "Esc keeps the old name");
  await menuItem(page, "專案乙", "row-rename");
  await page.locator('[data-role="rename-input"]').fill("專案丙");
  await page.keyboard.press("Enter");
  await row(page, "專案丙").waitFor();
  await menuItem(page, "專案丙", "row-duplicate");
  await row(page, "專案丙 複本").waitFor();
  await menuItem(page, "專案丙 複本", "row-delete");
  assert.match(await page.locator(".modal h3").innerText(), /專案丙 複本/, "the confirm names the project");
  await page.locator('[data-role="confirm-cancel"]').click();
  await page.waitForFunction(() => !document.querySelector(".modal-backdrop"));
  assert.equal(await row(page, "專案丙 複本").count(), 1, "cancel keeps it");
  await menuItem(page, "專案丙 複本", "row-delete");
  await page.locator('[data-role="confirm-ok"]').click();
  await noModal(page);
  await page.waitForFunction(() => !document.querySelector('[data-name="專案丙 複本"]'));
  assert.equal(await page.locator('[data-role="project-row"]').count(), 2);
  assert.deepEqual((await stored(page)).map((m) => m.name).sort(), ["專案丙", "專案甲"].sort(), "stored projects match the list");
  // the renamed project opens under its new name with its own content
  await row(page, "專案丙").locator('[data-role="row-open"]').click();
  await open(page, "專案丙");
  assert.equal(await tracks(page), 2);

  // ---- save as a new project: the copy is separate from the original
  await fileMenu(page, "file.saveAsProject");
  await page.locator('[data-role="name-input"]').fill("丙的分支");
  await page.locator('[data-role="prompt-ok"]').click();
  await noModal(page);
  await page.waitForFunction(() => window.app.project.title === "丙的分支");
  await addTrack(page, "midi");
  await waitSaved(page, "丙的分支", 3);
  assert.equal(await savedTracks(page, "專案丙"), 2, "the original did not change");

  // ---- export a .dawproject, then import it from the start screen as a new project
  const bytes = await page.evaluate(async () => Array.from(await window.dawApi.saveWorkspace(window.app.ws)));
  await fileMenu(page, "file.close");
  await startScreen(page);
  await page
    .locator('[data-role="file-input"]')
    .setInputFiles({ name: "匯入的歌.dawproject", mimeType: "application/octet-stream", buffer: Buffer.from(bytes) });
  await waitToast(page, /已開啟 匯入的歌\.dawproject（3 軌）/, 60_000);
  await open(page, "丙的分支");
  assert.equal(await tracks(page), 3);
  assert.equal((await stored(page)).filter((m) => m.name === "丙的分支").length, 2, "the import is a new project next to the original");

  // ---- demo
  await fileMenu(page, "file.close");
  await startScreen(page);
  await page.locator('[data-role="start-demo"]').click();
  await open(page, "Demo song · C minor");
  assert.ok((await tracks(page)) >= 12, "demo has its tracks");
  await waitSaved(page, "Demo song · C minor", await tracks(page));

  // ---- autosave setting: off keeps the stored copy, leaving asks, on saves again
  await page.evaluate(() => (window.app.settings.autosaveOn.value = false));
  const before = (await stored(page)).find((m) => m.name === "Demo song · C minor").modifiedAt;
  await addTrack(page, "midi");
  await page.waitForTimeout(1500);
  assert.equal((await stored(page)).find((m) => m.name === "Demo song · C minor").modifiedAt, before, "autosave off: nothing written");
  await fileMenu(page, "file.close");
  assert.match(await page.locator(".modal h3").innerText(), /關閉專案/);
  assert.match(await page.locator(".modal p").innerText(), /Demo song/, "the unsaved-change confirm names the project");
  await page.locator('[data-role="confirm-cancel"]').click();
  assert.equal(await page.evaluate(() => document.body.dataset.start ?? ""), "", "cancel stays in the project");
  await page.evaluate(() => (window.app.settings.autosaveOn.value = true));
  await page.waitForFunction(async () => true);
  await waitSaved(page, "Demo song · C minor", 17);

  // ---- migration of the old single autosave (kv/current of database version 1)
  const origin = new URL(page.url()).origin;
  const legacy = await page.context().newPage();
  await legacy.goto(`${origin}/`); // creates the version-2 database; then we replace it with a version-1 one
  await startScreen(legacy);
  await legacy.evaluate(
    (data) =>
      new Promise((ok, fail) => {
        const del = indexedDB.deleteDatabase("studio-autosave");
        del.onerror = () => fail(del.error);
        del.onsuccess = () => {
          const req = indexedDB.open("studio-autosave", 1);
          req.onupgradeneeded = () => req.result.createObjectStore("kv");
          req.onsuccess = () => {
            const t = req.result.transaction("kv", "readwrite");
            t.objectStore("kv").put({ bytes: new Uint8Array(data), savedAt: Date.now() - 86_400_000, title: "舊的自動儲存" }, "current");
            t.oncomplete = () => (req.result.close(), ok());
            t.onerror = () => fail(t.error);
          };
        };
      }),
    bytes,
  );
  await legacy.goto(`${origin}/`);
  await startScreen(legacy);
  await row(legacy, "舊的自動儲存").waitFor();
  assert.equal(await legacy.locator('[data-role="project-row"]').count(), 1, "the old autosave is the first project");
  assert.equal(
    await row(legacy, "舊的自動儲存").locator('[data-role="cover"]').getAttribute("data-cover"),
    "pending",
    "an entry saved before covers shows the honest placeholder",
  );
  await row(legacy, "舊的自動儲存").locator('[data-role="row-open"]').click();
  await open(legacy, "舊的自動儲存");
  assert.equal(await tracks(legacy), 3, "migrated song opens intact");
  await legacy.goto(`${origin}/`);
  await startScreen(legacy);
  assert.equal(await legacy.locator('[data-role="project-row"]').count(), 1, "migration ran once");
  await row(legacy, "舊的自動儲存").locator('[data-role="cover"][data-cover="map"]').waitFor({ timeout: 10_000 }); // opening it made its cover
  console.log(
    "projects: new/edit/reload/reopen, 2 projects isolated, switch, rename, duplicate, delete, save-as, import, demo, close, autosave off, migration",
  );
});
