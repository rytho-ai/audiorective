// Sidechain between tracks, with the real mouse on the demo song: Drums keys a Ducker on Pad (pre-fader), the Ducker's reduction pulses with the drums, a post-fader tap follows
// the Drums fader, a looping target is refused with the path, deleting the source pauses the key with a warning and Undo brings it back, and the key survives save and reopen.
// Run twice: in Traditional Chinese and in English. SHOTS=<dir> also saves screenshots (v-sc-*).
import { mkdirSync } from "node:fs";
import { assert, run } from "./lib.mjs";

const lang = process.argv[2] === "en" ? "en" : "zh-Hant";
const L =
  lang === "en"
    ? {
        addFx: "+ Effect",
        ducker: "Ducker",
        comp: "Compressor",
        addTarget: "+ Sidechain target",
        post: "Post-fader",
        pre: "Pre-fader",
        goMixer: "Set in mixer",
        loop: "Would make a loop",
      }
    : {
        addFx: "＋ 效果",
        ducker: "閃避器",
        comp: "壓縮器",
        addTarget: "＋ 側鏈目標",
        post: "推子後",
        pre: "推子前",
        goMixer: "到混音設定",
        loop: "會形成迴圈",
      };
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

await run(`sidechain (${lang})`, async ({ newStudio }) => {
  const page = await newStudio({ lang });
  const shot = async (name) => {
    await page.waitForTimeout(450); // a view switch crossfades
    if (shots) await page.screenshot({ path: `${shots}/v-sc-${name}${lang === "en" ? "-en" : ""}.png` });
  };
  const pad = () => page.evaluate(() => window.app.project.tracks.find((x) => x.id === "pad").effects);
  const openDevices = async () => {
    if ((await page.evaluate(() => window.app.ui.dock.value)) !== "devices") await page.locator(`[data-dock-tab="devices"]`).click();
  };
  const strip = (id) => page.locator(`.mx-strip[data-track-id="${id}"]`);
  const toastText = () => page.locator(".toast").last().innerText();

  // ---- the mixer, and a Ducker on Pad from its insert menu
  await page.locator('[data-view="mixer"]').click();
  await strip("pad").waitFor();
  await shot("01-mixer-initial");
  await strip("pad").locator(".mx-add").click();
  await page.locator(".dv-menu-item", { hasText: L.ducker }).first().click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "pad").effects.some((e) => e.type === "custom"));
  const slotId = (await pad()).find((e) => e.type === "custom").id;
  await page.waitForFunction(
    () =>
      window.app.ws.sidechainInputs("pad", window.app.project.tracks.find((x) => x.id === "pad").effects.find((e) => e.type === "custom").id)
        .length === 1,
  );
  // a Compressor on Drums, to give Pad a looping target later
  await strip("drums").locator(".mx-add").click();
  await page.locator(".dv-menu-item", { hasText: L.comp }).first().click();
  await page.waitForFunction(() => window.app.project.tracks.find((x) => x.id === "drums").effects.length === 1);

  // ---- Drums: + sidechain target -> Pad Ducker
  await strip("drums").locator('[data-role="sc-add"]').click();
  await page.locator(".sc-menu").waitFor();
  await shot("02-add-target-menu");
  await page.locator(`.sc-item[data-target="pad:${slotId}:sidechain"]`).click();
  await page.waitForFunction(
    (id) => window.app.project.tracks.find((x) => x.id === "pad").effects.find((e) => e.id === id).sidechain?.sidechain?.trackId === "drums",
    slotId,
  );
  assert.equal((await pad()).find((e) => e.id === slotId).sidechain.sidechain.tap, "pre-fader");
  assert.match(await toastText(), /Drums|鼓/);
  await page.locator(`[data-role="sidechain"][data-sc="drums"] .sct`).waitFor();
  await shot("03-drums-one-target");

  // ---- Undo is one step; Redo brings it back
  await page.locator('[data-role="undo"]').click();
  await page.waitForFunction((id) => !window.app.project.tracks.find((x) => x.id === "pad").effects.find((e) => e.id === id).sidechain, slotId);
  await page.locator('[data-role="redo"]').click();
  await page.waitForFunction((id) => !!window.app.project.tracks.find((x) => x.id === "pad").effects.find((e) => e.id === id).sidechain, slotId);

  // ---- the card is read-only: a trigger chip and a jump to the mixer
  await openDevices();
  await page.evaluate(() => (window.app.ui.selectedTrackId.value = "pad"));
  const card = page.locator(`.dv-fx[data-slot="${slotId}"]`);
  await card.waitFor();
  assert.match(await card.locator(".kx-chip").innerText(), /Drums|鼓/);
  await shot("04-card-ok");

  // ---- play from the verse: the Ducker's reduction (the live effect's cell) pulses with the drums
  const reductions = async (ms) =>
    page.evaluate(async (ms) => {
      const out = [];
      const end = performance.now() + ms;
      while (performance.now() < end) {
        out.push(
          window.app.ws.insertReduction("pad", window.app.project.tracks.find((x) => x.id === "pad").effects.find((e) => e.type === "custom").id),
        );
        await new Promise((r) => requestAnimationFrame(r));
      }
      return out;
    }, ms);
  await page.evaluate(async () => {
    window.app.ws.seek(16); // bar 9, the verse: the drums play
    await window.app.ws.play();
  });
  await page.waitForTimeout(600);
  const pre = await reductions(3000);
  const preMin = Math.min(...pre.filter(Number.isFinite));
  const pulses = pre.filter((v, i) => v < -2 && (pre[i - 1] ?? 0) >= -2).length;
  console.log(`pre-fader: deepest reduction ${preMin.toFixed(1)} dB, ${pulses} pulses in 3 s`);
  assert.ok(preMin < -3, "the drums duck the pad");
  assert.ok(pulses >= 2, "the reduction pulses with the drums");
  await shot("05-card-playing");

  // ---- the tap: pre-fader ignores the Drums fader, post-fader follows it
  await page.evaluate(() => window.app.project.edit("fader", () => window.app.project.setTrackVolume("drums", 0.001)));
  await page.waitForTimeout(500);
  const preLow = Math.min(...(await reductions(2500)).filter(Number.isFinite));
  assert.ok(preLow < -3, `pre-fader keeps ducking with the fader down (${preLow.toFixed(1)} dB)`);
  await strip("drums").locator(`.sct .segt button[data-tap="post-fader"]`).click();
  await page.waitForFunction(
    (id) => window.app.project.tracks.find((x) => x.id === "pad").effects.find((e) => e.id === id).sidechain.sidechain.tap === "post-fader",
    slotId,
  );
  await page.waitForTimeout(500);
  const postLow = Math.min(...(await reductions(2500)).filter(Number.isFinite));
  console.log(`fader down: pre ${preLow.toFixed(1)} dB, post ${postLow.toFixed(1)} dB`);
  assert.ok(postLow > -1, `post-fader follows the fader (${postLow.toFixed(1)} dB)`);
  await page.evaluate(() => window.app.project.edit("fader", () => window.app.project.setTrackVolume("drums", 0.8)));
  await page.waitForTimeout(500);
  const postBack = Math.min(...(await reductions(2500)).filter(Number.isFinite));
  assert.ok(postBack < -3, `post-fader ducks again with the fader up (${postBack.toFixed(1)} dB)`);
  await shot("06-post-fader");
  await page.evaluate(() => window.app.ws.stop());

  // ---- a looping target: Pad cannot key the Compressor on Drums (Drums keys Pad)
  await strip("pad").locator('[data-role="sc-add"]').click();
  const loopItem = page.locator(`.sc-item[aria-disabled="true"]`).first();
  await loopItem.waitFor();
  assert.match(await loopItem.innerText(), new RegExp(L.loop));
  await shot("07-loop-refused-menu");
  await loopItem.click({ force: true });
  assert.match(await toastText(), new RegExp(L.loop));
  await page.keyboard.press("Escape");
  assert.ok(
    !(await page.evaluate(() => window.app.project.tracks.find((x) => x.id === "drums").effects[0].sidechain)),
    "the looping target was not set",
  );

  // ---- rename the source, then delete it: the warning names it as renamed
  await page.evaluate(() => window.app.project.edit("rename", () => window.app.project.setTrackName("drums", "Kick")));
  // ---- delete the source: the key pauses with a warning, the strip's insert shows an amber dot; Undo restores it
  await page.evaluate(async () => {
    window.app.project.edit("delete", () => window.app.project.removeTrack("drums"));
    await window.app.ws.flush();
  });
  await page.waitForFunction(() => window.app.ws.sidechainProblems().length === 1);
  const problem = await page.evaluate(() => window.app.ws.sidechainProblems()[0].reason);
  assert.equal(problem, "source-missing");
  assert.ok(await page.evaluate(() => window.app.ws.cells.warningEntries.value.some((w) => w.code === "sidechain.source-missing")));
  await strip("pad").locator('.kd.warn[data-state="gone"]').waitFor();
  await shot("08-source-deleted-mixer");
  await page.locator('[data-view="arrange"]').click();
  await openDevices();
  await card.locator('[data-role="key-warning"]').waitFor();
  assert.match(await card.locator('[data-role="key-warning"] b').innerText(), /Kick/);
  const status = await page
    .locator(`[data-role="status-line"]`)
    .innerText()
    .catch(() => "");
  assert.match(status, /Kick/, `the status line names the deleted source: ${status}`);
  if (lang !== "en") assert.ok(!/is keyed by a track that is gone/.test(status), "the status line is not the library's English");
  await shot("09-source-deleted-card");
  if (shots && lang !== "en") await page.screenshot({ path: `${shots}/v2-sc-deleted.png` });
  await card.locator('[data-role="key-undo"]').click();
  await page.evaluate(() => window.app.ws.flush());
  await page.waitForFunction(() => window.app.project.tracks.some((x) => x.id === "drums") && window.app.ws.sidechainProblems().length === 0);
  await page.locator('[data-view="mixer"]').click();
  await strip("drums").locator(".sct").waitFor();
  await shot("10-source-restored");

  // ---- the jump from the card to the mixer pulses the source strip
  await page.locator('[data-view="arrange"]').click();
  await page.evaluate(() => (window.app.ui.selectedTrackId.value = "pad"));
  await openDevices();
  await card.locator(".kx-go").click();
  await page.waitForFunction(() => window.app.ui.view.value === "mixer");
  await strip("drums").waitFor();
  await page.waitForFunction(() => document.querySelector('.mx-strip[data-track-id="drums"]')?.classList.contains("pulse"));
  await shot("11-jump-to-mixer");

  // ---- save and reopen keeps the key
  const reopened = await page.evaluate(async () => {
    const archive = await window.dawApi.saveWorkspace(window.app.ws);
    await window.app.ws.open({ kind: "bytes", bytes: archive }).catch(async () => window.app.ws.open(archive));
    return window.app.project.tracks.find((x) => x.id === "pad").effects.find((e) => e.type === "custom")?.sidechain;
  });
  assert.deepEqual(reopened, { sidechain: { trackId: "drums", tap: "post-fader", label: "Kick" } });
});
