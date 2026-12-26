// Time-anchored comments: placed with real pointer gestures on a lane and on the ruler (point and range), the thread popover
// (reply, resolve / reopen, jump, delete with a confirmation), the list panel (filters, click-to-reveal), undo / redo, the
// assistant's own comment in the agent colour, track deletion, and save / reopen through a .dawproject.
//  - UI: comment mode (C), composer (Ctrl+Enter / Escape), badges, ruler pins, header count, panel, thread
//  - data: comments live in the song's studio.comments extension, authored by the writer's id (the person / Assistant)
import { readFile } from "node:fs/promises";
import { assert, fileMenu, run, waitToast, zipEntries } from "./lib.mjs";

const SHOTS = process.env.SHOTS_DIR; // optional: where to save comments-*.png screenshots
const shot = async (page, name) => SHOTS && (await page.screenshot({ path: `${SHOTS}/comments-${name}.png` }).catch(() => undefined));

/** The comments of the open song, read through the app's own module instance. */
const comments = (page) =>
  page.evaluate(async () => {
    const m = await import("/src/views/comments/model.ts");
    return JSON.parse(JSON.stringify(m.allComments(window.app.project)));
  });
const trackId = (page, name) => page.evaluate((n) => window.app.project.tracks.find((t) => t.name === n).id, name);

/** Screen x of a beat on a lane / the ruler (scroll-aware: the element's own box moves with the scroller). */
async function beatX(page, el, beat) {
  const box = await el.boundingBox();
  const px = await page.evaluate(() => window.app.ui.pxPerBeat.value);
  return box.x + beat * px;
}

/** Comment mode, a press-drag (or click) on `el` from beat a to beat b, then the composer: type and send with Ctrl+Enter. */
async function place(page, el, a, b, text, { send = true } = {}) {
  await page.keyboard.press("c");
  await page.locator(".arr.cm-mode").waitFor();
  const box = await el.boundingBox();
  const y = box.y + box.height / 2;
  const x1 = await beatX(page, el, a);
  await page.mouse.move(x1, y);
  await page.mouse.down();
  if (b !== a) {
    const x2 = await beatX(page, el, b);
    await page.mouse.move((x1 + x2) / 2, y, { steps: 3 });
    await page.mouse.move(x2, y, { steps: 3 });
    assert.ok(await page.locator('[data-role="comment-draft"]').isVisible(), "the dragged range is drawn while dragging");
  }
  await page.mouse.up();
  const input = page.locator('[data-role="comment-input"]');
  await input.waitFor();
  assert.ok(await input.evaluate((n) => n === document.activeElement), "the composer takes focus");
  await input.fill(text);
  if (send) {
    await page.keyboard.press("Control+Enter");
    await page.locator('[data-role="comment-composer"]').waitFor({ state: "detached" });
  }
}

await run("comments", async ({ newStudio, browser, errors }) => {
  const page = await newStudio();
  await page.locator('[data-view="arrange"]').click();
  const hats = await trackId(page, "Hats");
  const perc = await trackId(page, "Perc");
  const hatsLane = page.locator(`.arr-lane[data-track-id="${hats}"]`).first();
  const percLane = page.locator(`.arr-lane[data-track-id="${perc}"]`).first();
  const ruler = page.locator(".arr-ruler");

  // ---- empty: the list says what to do next
  await page.locator('[data-role="comment-panel-toggle"]').click();
  await page.waitForFunction(() => document.querySelector(".cm-panel").getBoundingClientRect().width > 300);
  assert.match(await page.locator('[data-role="comment-empty"]').innerText(), /按 C，再點音軌留言/);
  await page.locator('[data-role="comment-panel-close"]').click();
  await page.waitForFunction(() => document.querySelector(".cm-panel").getBoundingClientRect().width < 2);

  // ---- comment mode protects clips: a press on a clip comments, it does not move or select the clip
  const clipsBefore = await page.evaluate(() => JSON.stringify(window.app.project.tracks.map((t) => t.clips.map((c) => [c.id, c.time, c.duration]))));
  await place(page, hatsLane, 36, 36, "主歌的 hats 太吵，想降 2 dB");
  assert.equal(
    await page.evaluate(() => JSON.stringify(window.app.project.tracks.map((t) => t.clips.map((c) => [c.id, c.time, c.duration])))),
    clipsBefore,
    "no clip changed",
  );
  let list = await comments(page);
  assert.equal(list.length, 1);
  assert.deepEqual([list[0].author, list[0].start, list[0].end, list[0].trackId, list[0].resolved], ["Paul", 36, undefined, hats, false]);
  assert.equal(await page.locator(".arr.cm-mode").count(), 0, "comment mode ends after one comment");
  // a point comment: badge on the Hats lane, count in the Hats header and in the toolbar
  const badge = hatsLane.locator("[data-comment-pin]");
  assert.equal(await badge.count(), 1);
  assert.equal(await page.locator(`.arr-head[data-track-id="${hats}"] [data-role="comment-count"] .n`).innerText(), "1");
  assert.equal(await page.locator('[data-role="comment-open-count"]').innerText(), "1");
  const hb = await badge.boundingBox();
  const lb = await hatsLane.boundingBox();
  assert.ok(Math.abs(hb.x - lb.x - 36 * 9) <= 2, `badge sits at beat 36 (${hb.x - lb.x} px)`);

  // ---- a range on another lane, then the ruler (point and range)
  await place(page, percLane, 40, 48, "Shaker 在這段太突出");
  list = await comments(page);
  assert.deepEqual([list[1].start, list[1].end, list[1].trackId], [40, 48, perc]);
  const span = await percLane.locator(".cm-span").boundingBox();
  assert.ok(Math.abs(span.width - 8 * 9) <= 2, `range span is 8 beats wide (${span.width})`);
  await place(page, ruler, 16, 16, "前奏進來得太快");
  await place(page, ruler, 56, 64, "副歌前少一個 build-up");
  list = await comments(page);
  assert.equal(list.length, 4);
  assert.deepEqual([list[0].start, list[0].trackId], [16, undefined], "the ruler comment has no track");
  assert.deepEqual([list[3].start, list[3].end, list[3].trackId], [56, 64, undefined]);
  assert.equal(await ruler.locator(".cm-pin").count(), 2);
  assert.equal(await ruler.locator(".cm-rspan").count(), 1);
  assert.equal(
    (await hatsLane.locator("[data-comment-pin]").count()) + (await percLane.locator("[data-comment-pin]").count()),
    2,
    "lane comments stay on their lanes",
  );

  // ---- Escape cancels the composer; leaving comment mode with Escape
  await page.keyboard.press("c");
  await page.mouse.click(await beatX(page, hatsLane, 80), (await hatsLane.boundingBox()).y + 20);
  await page.locator('[data-role="comment-input"]').fill("不會留下");
  await page.keyboard.press("Escape");
  await page.locator('[data-role="comment-composer"]').waitFor({ state: "detached" });
  assert.equal((await comments(page)).length, 4, "Escape cancelled");
  assert.equal(await page.locator(".arr.cm-mode").count(), 1, "still in comment mode after cancelling");
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".arr.cm-mode").count(), 0, "Escape leaves comment mode");
  // snap: a click at 36.4 beats snaps to the grid; Alt keeps it free
  await page.evaluate(() => (window.app.ui.snap.value = 1));
  await place(page, hatsLane, 60.4, 60.4, "吸附到整拍");
  assert.equal((await comments(page)).find((c) => c.text === "吸附到整拍").start, 60);
  await page.keyboard.press("c");
  await page.keyboard.down("Alt");
  const freeY = (await hatsLane.boundingBox()).y + 20;
  await page.mouse.click(await beatX(page, hatsLane, 70.4), freeY);
  await page.keyboard.up("Alt");
  await page.locator('[data-role="comment-input"]').fill("Alt 不吸附");
  await page.keyboard.press("Control+Enter");
  await page.locator('[data-role="comment-composer"]').waitFor({ state: "detached" });
  assert.ok(Math.abs((await comments(page)).find((c) => c.text === "Alt 不吸附").start - 70.4) < 0.15, "Alt = free placement");

  // ---- thread popover: opens at the badge, replies, resolve / reopen, jump
  await badge.first().click();
  const pop = page.locator('[data-role="comment-popover"]');
  await pop.waitFor();
  assert.match(await pop.innerText(), /主歌的 hats 太吵/);
  assert.match(await pop.innerText(), /第 10 小節/);
  const pb = await pop.boundingBox();
  assert.ok(pb.x >= 0 && pb.y >= 0 && pb.x + pb.width <= 1440 && pb.y + pb.height <= 900, "popover is inside the window");
  await shot(page, "thread");
  await pop.locator('[data-role="comment-reply-input"]').fill("可以，先降 hats");
  await pop.locator('[data-role="comment-reply-send"]').click();
  await pop.locator(".cm-msg").waitFor();
  await pop.locator('[data-role="comment-reply-input"]').fill("再看 Perc");
  await page.keyboard.press("Control+Enter");
  await page.waitForFunction(() => document.querySelectorAll('[data-role="comment-popover"] .cm-msg').length === 2);
  list = await comments(page);
  assert.deepEqual(
    list.find((c) => c.trackId === hats && c.start === 36).replies.map((r) => [r.author, r.text]),
    [
      ["Paul", "可以，先降 hats"],
      ["Paul", "再看 Perc"],
    ],
  );
  await pop.locator('[data-role="comment-resolve"]').click();
  await page.waitForFunction(() => document.querySelector('[data-role="comment-popover"] [data-role="comment-resolve"]').textContent === "重新開啟");
  assert.equal((await comments(page)).find((c) => c.start === 36).resolved, true);
  assert.equal(await page.locator('[data-role="comment-open-count"]').innerText(), "5", "resolving lowers the open count (6 comments, 1 resolved)");
  assert.equal(
    await page.locator(`.arr-head[data-track-id="${hats}"] [data-role="comment-count"]`).isVisible(),
    true,
    "Hats still has the later comments",
  );
  await pop.locator('[data-role="comment-resolve"]').click();
  await page.waitForFunction(
    () => document.querySelector('[data-role="comment-popover"] [data-role="comment-resolve"]').textContent === "標為已解決",
  );
  await page.evaluate(() => window.app.ws.seek(0));
  await pop.locator('[data-role="comment-jump"]').click();
  const sec = await page.evaluate(() => window.app.ws.cells.position?.value ?? window.app.ws.transport.position?.value);
  const want = await page.evaluate(() => window.app.project.tempoMap.beatToSeconds(36));
  assert.ok(sec === undefined || Math.abs(sec - want) < 0.05, `jump moved the playhead (${sec} vs ${want})`);
  await page.keyboard.press("Escape");
  await pop.waitFor({ state: "detached" });
  // a press outside closes it too
  await badge.first().click();
  await pop.waitFor();
  await page.locator(".arr-section-row .arr-corner span").first().click();
  await pop.waitFor({ state: "detached" });

  // ---- the assistant leaves a comment (scripted, under its own writer id) in the agent colour
  await page.locator('[data-side="assistant"]').click();
  await page.locator('[data-task="comment"]').waitFor();
  await page.locator('[data-task="comment"]').click();
  await page.waitForFunction(() => window.app.project.extension && document.querySelector(".cm-pin.agent"), null, { timeout: 15_000 });
  list = await comments(page);
  const agent = list.find((c) => c.author === "Assistant");
  assert.ok(agent, "the assistant's comment is saved under its writer id");
  assert.equal(agent.trackId, undefined);
  assert.ok(agent.end > agent.start, "a range over the stretch it talks about");
  assert.match(agent.text, /有 \d+ 軌同時在響/);
  assert.deepEqual(agent.replies, [], "no automatic replies");
  const colours = await page.evaluate(() => {
    const probe = document.createElement("i");
    probe.style.color = "var(--agent)";
    document.body.append(probe);
    const agentRgb = getComputedStyle(probe).color;
    probe.remove();
    const pin = document.querySelector(".cm-pin.agent");
    const mine = document.querySelector(".cm-pin:not(.agent)");
    return { agentRgb, pin: getComputedStyle(pin).backgroundColor, mine: getComputedStyle(mine).backgroundColor };
  });
  assert.equal(colours.pin, colours.agentRgb, "the assistant's pin is --agent (violet)");
  assert.notEqual(colours.mine, colours.agentRgb);
  assert.match(await page.locator('[data-role="agent-log"]').innerText(), /留下評語/);
  // its undo row takes only its own step back
  await page.locator('[data-act="undo-agent"]').click();
  await page.waitForFunction(() => !document.querySelector(".cm-pin.agent"));
  assert.equal(
    (await comments(page)).some((c) => c.author === "Assistant"),
    false,
  );
  assert.equal((await comments(page)).length, 6, "the person's comments stay");
  await page.locator('[data-task="comment"]').click();
  await page.waitForFunction(() => document.querySelector(".cm-pin.agent"));
  await page.locator('[data-task="comment"]').click();
  assert.match(await page.locator(".as-toast").innerText(), /助理已在這一段留過評語/, "a second click does not stack the same remark");
  await page.locator('[data-side="assistant"]').click();

  // ---- the list panel: filters, order, click to reveal
  await page.waitForFunction(() => document.querySelector(".cm-panel").dataset.open === "true", null, { timeout: 5000 }); // the assistant opened it
  const items = () => page.locator("[data-comment-item]");
  const counts = async () =>
    Object.fromEntries(await page.locator(".cm-fchip").evaluateAll((els) => els.map((e) => [e.dataset.cmFilter, e.querySelector(".n").textContent])));
  assert.deepEqual(await counts(), { all: "7", open: "7", agent: "1", me: "6" });
  const starts = await comments(page);
  assert.deepEqual(
    await items().evaluateAll((els) => els.map((e) => e.dataset.commentItem)),
    starts.map((c) => c.id),
    "sorted by time",
  );
  await page.locator('.cm-panel [data-cm-filter="agent"]').click();
  assert.equal(await items().count(), 1);
  assert.equal(await items().first().getAttribute("data-author"), "Assistant");
  await page.locator('.cm-panel [data-cm-filter="me"]').click();
  assert.equal(await items().count(), 6);
  await page.locator('.cm-panel [data-cm-filter="open"]').click();
  assert.equal(await items().count(), 7);
  await page.locator('.cm-panel [data-cm-filter="all"]').click();
  // resolve one from the list thread, then the 未解決 filter drops it
  // far-away comment: place one by API at bar 29 (beat 112), scroll the timeline home, then choose it in the list
  await page.evaluate(async () => {
    const m = await import("/src/views/comments/model.ts");
    m.addComment(window.app, { start: 112, text: "尾奏 fade-out 太快" });
  });
  await page.evaluate(() => (document.querySelector('[data-role="arrange-scroll"]').scrollLeft = 0));
  const far = page.locator("[data-comment-item] .cm-item-text", { hasText: "尾奏 fade-out 太快" });
  await far.click();
  await page.locator("[data-comment-item] [data-comment-thread]").waitFor();
  await page.waitForFunction(() => document.querySelector('[data-role="arrange-scroll"]').scrollLeft > 400, null, { timeout: 5000 });
  const view = await page.evaluate(() => {
    const s = document.querySelector('[data-role="arrange-scroll"]');
    const band = document.querySelector('[data-role="comment-band"]');
    const r = band.getBoundingClientRect();
    const sr = s.getBoundingClientRect();
    return { shown: !band.hidden, inView: r.left >= sr.left + 182 && r.right <= sr.right, left: s.scrollLeft };
  });
  assert.ok(view.shown && view.inView, `the timeline scrolled so the highlighted comment is visible (${JSON.stringify(view)})`);
  assert.equal(await page.locator('[data-comment-item].selected [data-role="comment-text"]').innerText(), "尾奏 fade-out 太快");
  assert.equal(await page.locator("[data-comment-item].selected .cm-chip").first().innerText(), "全曲");
  await shot(page, "panel");
  // reply inside the panel keeps the thread open
  await page.locator('[data-comment-item] [data-role="comment-reply-input"]').fill("改成 8 小節");
  await page.locator('[data-comment-item] [data-role="comment-reply-send"]').click();
  await page.waitForFunction(() => document.querySelectorAll("[data-comment-item] .cm-msg").length === 1);
  assert.ok(await page.locator("[data-comment-item] [data-comment-thread]").isVisible(), "thread stays open after a reply");
  await page.locator('[data-comment-item] [data-role="comment-resolve"]').click();
  await page.locator('.cm-panel [data-cm-filter="open"]').click();
  assert.equal(await items().count(), 7, "未解決 hides the resolved comment");
  await page.locator('.cm-panel [data-cm-filter="all"]').click();

  // ---- delete: the confirmation names the comment and its replies; cancel keeps it, confirm removes it
  await page.locator('[data-comment-item] [data-role="comment-delete"]').click();
  const box = page.locator('[data-comment-item] [data-role="comment-delete-confirm-box"]');
  assert.match(await box.innerText(), /尾奏 fade-out 太快.*1 則回覆.*Ctrl\+Z/);
  await page.locator('[data-role="comment-delete-cancel"]').click();
  assert.equal(await box.isHidden(), true);
  assert.equal((await comments(page)).length, 8);
  await page.locator('[data-comment-item] [data-role="comment-delete"]').click();
  await page.locator('[data-role="comment-delete-confirm"]').click();
  await page.waitForFunction(() => !document.querySelector("[data-comment-thread]"));
  assert.equal((await comments(page)).length, 7);
  // undo / redo bring the comment (with its reply) back and take it away again
  await page.locator('[data-role="undo"]').click();
  let back = (await comments(page)).find((c) => c.text === "尾奏 fade-out 太快");
  assert.ok(back && back.replies.length === 1 && back.resolved, "undo restores the comment with its reply");
  await page.locator('[data-role="redo"]').click();
  assert.equal(
    (await comments(page)).some((c) => c.text === "尾奏 fade-out 太快"),
    false,
  );
  // add + undo through the real composer path
  await place(page, hatsLane, 90, 90, "會被還原");
  assert.equal((await comments(page)).length, 8);
  await page.keyboard.press("Control+z");
  assert.equal((await comments(page)).length, 7, "Ctrl+Z takes the new comment back");
  await page.keyboard.press("Control+Shift+z");
  assert.equal((await comments(page)).length, 8, "Ctrl+Shift+Z puts it back");
  await page.keyboard.press("Control+z");

  // ---- deleting a track: its comments move to the ruler (nothing is lost); undo puts them back on the lane
  await page.evaluate(() => {
    const p = window.app.project;
    p.edit("remove Hats", () => p.removeTrack(p.tracks.find((t) => t.name === "Hats").id), { author: window.app.author });
  });
  await page.waitForFunction((id) => !document.querySelector(`.arr-lane[data-track-id="${id}"]`), hats);
  assert.ok((await comments(page)).filter((c) => c.trackId === hats).length >= 2, "the data keeps the track id");
  assert.ok((await ruler.locator(".cm-pin").count()) >= 5, "the orphaned comments now show on the ruler");
  await page.evaluate(() => window.app.project.undo({ author: window.app.author }));
  await page.waitForFunction((id) => document.querySelector(`.arr-lane[data-track-id="${id}"] [data-comment-pin]`), hats);
  assert.equal(await ruler.locator(".cm-pin").count(), 3, "undo returns them to the lane (3 on the ruler: 2 mine + the assistant's)");

  // ---- the track header chip opens the first open thread of that lane
  await page.locator(`.arr-head[data-track-id="${hats}"] [data-role="comment-count"]`).click();
  await pop.waitFor();
  await page.keyboard.press("Escape");

  // ---- save, reopen in a fresh context: comments, replies, authors and resolved state persist
  const before = await comments(page);
  const saved = page.waitForEvent("download");
  await fileMenu(page, "file.save");
  const bytes = await readFile(await (await saved).path());
  const entries = zipEntries(new Uint8Array(bytes));
  const ext = [...entries.keys()].find((n) => /extensions\/studio\.comments\/data\.json$/.test(n));
  assert.ok(ext, `the archive carries studio.comments (${[...entries.keys()].filter((n) => /extensions/.test(n)).join(", ")})`);
  await page.context().close();
  const reopened = await newStudio();
  await reopened
    .locator('[data-role="file-input"]')
    .setInputFiles({ name: "comments.dawproject", mimeType: "application/octet-stream", buffer: bytes });
  await waitToast(reopened, /已開啟 comments\.dawproject/, 60_000);
  await reopened.waitForFunction(
    (n) => window.app.project.tracks.length > 0 && document.querySelectorAll("[data-comment-pin]").length >= n,
    before.length - 3,
  );
  assert.deepEqual(await comments(reopened), before, "reopened comments equal the saved ones");
  assert.ok(await reopened.locator(".cm-pin.agent").count(), "the assistant's pin is still violet after reopening");

  // ---- every theme: badges, pins and the panel keep their roles
  await reopened.locator('[data-role="comment-panel-toggle"]').click();
  await reopened.waitForFunction(() => document.querySelector(".cm-panel").getBoundingClientRect().width > 300);
  for (const theme of ["midnight", "slate", "canvas", "orchid", "gold"]) {
    await reopened.evaluate((id) => (window.app.settings.theme.value = id), theme);
    await reopened.waitForFunction((id) => document.documentElement.dataset.theme === id, theme);
    await reopened.waitForTimeout(450); // the theme cross-fade (200 ms) must have finished before colours are read
    const look = await reopened.evaluate(() => {
      const probe = (v) => {
        const i = document.createElement("i");
        i.style.color = v;
        document.body.append(i);
        const c = getComputedStyle(i).color;
        i.remove();
        return c;
      };
      const agentPin = getComputedStyle(document.querySelector(".cm-pin.agent")).backgroundColor;
      const item = document.querySelector(".cm-item.agent");
      return { agentPin, agentToken: probe("var(--agent)"), itemBorder: item && getComputedStyle(item).borderTopColor, text: probe("var(--text)") };
    });
    assert.equal(look.agentPin, look.agentToken, `${theme}: the assistant's pin follows --agent`);
    assert.notEqual(look.agentPin, look.text, `${theme}: a person's pin and the assistant's differ`);
    await shot(reopened, `theme-${theme}`);
  }
  await reopened.evaluate(() => (window.app.settings.theme.value = "midnight"));

  // ---- English
  const en = await newStudio({ lang: "en" });
  assert.match((await en.locator('[data-role="comment-tool"]').getAttribute("title")) ?? "", /Comment mode \(C\)/);
  await en.locator('[data-role="comment-panel-toggle"]').click();
  assert.match(await en.locator('[data-role="comment-empty"]').innerText(), /Press C for comment mode/);
  await en.waitForFunction(() => document.querySelector(".cm-panel").getBoundingClientRect().width > 300); // the timeline is rebuilt while the panel opens
  await en.keyboard.press("c");
  const enLane = en.locator(".arr-lane[data-track-id]").first();
  const eb = await enLane.boundingBox();
  await en.mouse.click(eb.x + 100, eb.y + 20);
  assert.match(await en.locator('[data-role="comment-composer"]').innerText(), /Ctrl\+Enter to send/);
  await en.locator('[data-role="comment-input"]').fill("English remark");
  await en.keyboard.press("Control+Enter");
  await en.locator(".cm-item").waitFor();
  assert.match(await en.locator(".cm-item").innerText(), /Bar \d+/);
  assert.match(await en.locator(".cm-item").innerText(), /0 replies/);

  // ---- phone width: the list floats over the timeline and the cards stay inside the screen
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ["microphone"] });
  const phone = await newStudio({ context: phoneCtx });
  await phone.locator('[data-role="comment-panel-toggle"]').click();
  await phone.waitForFunction(() => document.querySelector(".cm-panel").getBoundingClientRect().width > 300);
  const pw = await phone.locator(".cm-panel").boundingBox();
  assert.ok(pw.x >= 0 && pw.x + pw.width <= 390, `panel fits a phone (${JSON.stringify(pw)})`);
  await shot(phone, "phone");
  assert.deepEqual(errors, [], "no console errors");
});
