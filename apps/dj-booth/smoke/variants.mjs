// The library keeps every analysis variant of a track in IndexedDB. This check runs the real db.ts and variants.ts in Chromium (through a
// throwaway Vite server, no model needed): (1) a version 1 database (one `analyses` record per track) upgrades to version 2 with every
// analysis kept as its variant and tracks, files and crates untouched; (2) the variant store keeps each variant, reads the one asked for,
// drops the oldest beyond MAX_VARIANTS_PER_TRACK and removes a track's variants together; (3) the variants survive closing and reopening.
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { createServer } from "vite";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ configFile: false, root, logLevel: "error", server: { host: "127.0.0.1", port: 0, watch: null, hmr: false } });
let browser;
let code = 0;
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
  const page = await (await browser.newContext()).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(`${url}blank`, (route) => route.fulfill({ body: "<!doctype html><title>blank</title>", contentType: "text/html" }));
  await page.goto(`${url}blank`);
  const result = await page.evaluate(async (base) => {
    const { LibraryDb } = await import(`${base}src/features/library/db.ts`);
    const { VariantStore, MAX_VARIANTS_PER_TRACK, variantKey } = await import(`${base}src/features/library/variants.ts`);
    const NAME = "smoke-library";
    await new Promise((ok) => (indexedDB.deleteDatabase(NAME).onsuccess = ok));
    // a version 1 database as the old code wrote it
    await new Promise((ok, fail) => {
      const req = indexedDB.open(NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of ["tracks", "files", "analyses", "crates"]) db.createObjectStore(s, { keyPath: "id" });
        db.createObjectStore("meta", { keyPath: "key" });
        const tx = req.transaction;
        tx.objectStore("tracks").put({ id: "t1", title: "One", hotcues: [1.5, null], fix: { scale: 1 } });
        tx.objectStore("crates").put({ id: "c1", name: "Crate" });
        tx.objectStore("analyses").put({ id: "t1", raw: { beats: [0.5, 1] }, model: "small0+dbn+key1", ms: 900, bytes: 40 });
        tx.objectStore("analyses").put({ id: "t2", raw: { beats: [0.4] }, model: "final0+dbn+key0", ms: 700, bytes: 30 });
      };
      req.onsuccess = () => (req.result.close(), ok());
      req.onerror = () => fail(req.error);
    });
    const out = {};
    let db = await LibraryDb.open(NAME);
    out.stores = [...db.db.objectStoreNames].sort();
    out.migrated = (await db.all("variants")).map((r) => [r.vid, r.id, r.model, r.ms, typeof r.savedAt]).sort();
    out.track = await db.get("tracks", "t1");
    out.crate = await db.get("crates", "c1");
    // the store on top of what was migrated
    const store = new VariantStore();
    for (const r of await db.all("variants")) store.put(r);
    out.readsOld = store.get("t1", "small0+dbn+key1")?.ms;
    const rec = (id, model, savedAt) => ({ vid: variantKey(id, model), id, model, savedAt, bytes: 10, raw: {} });
    out.max = MAX_VARIANTS_PER_TRACK;
    const dropped = [];
    for (let i = 0; i < MAX_VARIANTS_PER_TRACK + 2; i++) {
      const r = rec("t1", `v${i}`, Date.now() + 10 + i);
      dropped.push(...store.put(r).map((d) => d.model));
      await db.write({ put: { variants: [r] }, del: { variants: dropped.splice(0).map((m) => variantKey("t1", m)) } });
    }
    out.kept = store.variantsOf("t1").map((r) => r.model);
    out.bytes = store.bytes;
    db.db.close();
    db = await LibraryDb.open(NAME); // a reload: everything read back from IndexedDB
    const reread = new VariantStore();
    for (const r of await db.all("variants")) reread.put(r);
    out.reloaded = reread.variantsOf("t1").map((r) => r.model);
    out.otherTrack = reread.get("t2", "final0+dbn+key0")?.ms;
    const gone = reread.deleteTrack("t1").map((r) => r.vid);
    await db.write({ del: { variants: gone } });
    out.afterDelete = (await db.all("variants")).map((r) => r.id);
    await db.clearAll();
    out.afterClear = (await db.all("variants")).length;
    db.db.close();
    return out;
  }, url);
  assert.deepEqual(result.stores, ["crates", "files", "meta", "tracks", "variants"], "analyses store replaced by variants");
  assert.deepEqual(
    result.migrated.map((m) => m.slice(1, 4)),
    [
      ["t1", "small0+dbn+key1", 900],
      ["t2", "final0+dbn+key0", 700],
    ],
  );
  assert.ok(result.migrated.every((m) => m[4] === "number"));
  assert.deepEqual(result.track, { id: "t1", title: "One", hotcues: [1.5, null], fix: { scale: 1 } }, "track edits untouched");
  assert.deepEqual(result.crate, { id: "c1", name: "Crate" });
  assert.equal(result.readsOld, 900, "a migrated analysis is served as its variant");
  assert.ok(result.max >= 4);
  assert.equal(result.kept.length, result.max, "bounded per track");
  assert.deepEqual(result.kept, ["v7", "v6", "v5", "v4", "v3", "v2"], "the oldest variants (including the migrated one) went first");
  assert.equal(result.bytes, 10 * result.max + 30, "bytes add up over every variant of every track");
  assert.deepEqual(result.reloaded, result.kept, "a reload reads the same variants back");
  assert.equal(result.otherTrack, 700, "another track's variant is untouched by the bound");
  assert.deepEqual(result.afterDelete, ["t2"], "deleting a track removes all its variants and only those");
  assert.equal(result.afterClear, 0, "clear library removes every variant");
  assert.deepEqual(errors, [], "page errors");
  console.log("PASS variants");
} catch (error) {
  code = 1;
  console.error("FAIL variants:", error?.stack ?? error);
} finally {
  await browser?.close().catch(() => undefined);
  await server.close().catch(() => undefined);
}
process.exit(code);
