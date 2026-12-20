#!/usr/bin/env node
/* Qualifier JSON validation, publish payload, archive list badge, and season-standings exclusion. */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.resolve(__dirname, "..");
const FIX = path.join(__dirname, "fixtures", "qualifier-synth.json");
const PORT = 8765;

let failed = 0;
function ok(msg) { console.log("ok:", msg); }
function fail(msg) { console.error("FAIL:", msg); failed++; }
function assert(cond, msg) { if (!cond) fail(msg); else ok(msg); }

function serve() {
  const mime = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".pdf": "application/pdf" };
  const srv = http.createServer((req, res) => {
    let u = decodeURIComponent((req.url || "/").split("?")[0]);
    if (u === "/") u = "/index.html";
    const fp = path.join(ROOT, u.replace(/^\/+/, ""));
    if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end("no"); return; }
    res.writeHead(200, { "content-type": mime[path.extname(fp)] || "application/octet-stream" });
    fs.createReadStream(fp).pipe(res);
  });
  return new Promise((resolve) => srv.listen(PORT, "127.0.0.1", () => resolve(srv)));
}

async function launch() {
  const puppeteer = require("puppeteer-core");
  return puppeteer.launch({
    executablePath: process.env.CHROME || "/usr/local/bin/google-chrome",
    headless: "new",
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"]
  });
}

(async () => {
  const synth = JSON.parse(fs.readFileSync(FIX, "utf8"));
  const rules = fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf8");
  const archRules = rules.split("match /archive/{aid}")[1].split("match /verify")[0];
  assert(/hasOnly\(\['v','matchName','date','venue','publishedAt','hidden','createdBy','shooters','stages'\]\)/.test(archRules), "main firestore.rules archive idx keys omit kind");

  const srv = await serve();
  const browser = await launch();
  try {
    /* ----- validation + sanitise + idx shape ----- */
    {
      const page = await browser.newPage();
      await page.evaluateOnNewDocument(() => {
        window.SS_SYNC_TRANSPORT = {
          signIn: async () => "pub-uid-1",
          isPublisher: async () => true,
          getArchive: async () => null,
          putArchive: async () => {},
          putArchiveData: async () => {}
        };
      });
      await page.goto("http://127.0.0.1:" + PORT + "/index.html", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForFunction(() => window.SSS && SSS.archive && SSS.archive.qual, { timeout: 15000 });
      const parsed = await page.evaluate((raw) => {
        const Q = SSS.archive.qual;
        const out = { errors: [] };
        try { Q.parse(raw); out.good = true; } catch (e) { out.errors.push("good parse: " + e.message); }
        const badApp = JSON.parse(raw); badApp.app = "other";
        try { Q.parse(JSON.stringify(badApp)); out.errors.push("accepted wrong app"); } catch (e) { out.badApp = e.message; }
        const badKind = JSON.parse(raw); badKind.kind = "results";
        try { Q.parse(JSON.stringify(badKind)); out.errors.push("accepted wrong kind"); } catch (e) { out.badKind = e.message; }
        const badId = JSON.parse(raw); badId.id = "short";
        try { Q.parse(JSON.stringify(badId)); out.errors.push("accepted bad id"); } catch (e) { out.badId = e.message; }
        const p = Q.parse(raw);
        const docs = Q.build(p, "pub-uid-1", "2026-12-20T10:00:00.000Z");
        out.parsed = { id: p.id, shooters: p.shooters, pass: p.pass, fail: p.fail, matchName: p.matchName };
        out.idx = docs.idx;
        out.data = docs.data;
        out.json = docs.json;
        const dumped = JSON.stringify(docs);
        out.leaks = ["alex@example.test", "0821234567", "8001015009087"].filter((s) => dumped.indexOf(s) >= 0);
        return out;
      }, JSON.stringify(synth));
      await page.close();

      assert(parsed.good, "valid qualifier export parses");
      assert(!!parsed.badApp, "rejects wrong app");
      assert(!!parsed.badKind, "rejects wrong kind");
      assert(!!parsed.badId, "rejects invalid id");
      assert(parsed.parsed.id === "Q20261219TEST01" && parsed.parsed.shooters === 3 && parsed.parsed.pass === 1 && parsed.parsed.fail === 2, "summary counts");
      assert(parsed.idx.createdBy === "pub-uid-1" && parsed.idx.hidden === false, "idx createdBy/hidden");
      assert(!("kind" in parsed.idx), "idx omits kind for current live rules");
      assert(parsed.data.kind === "qualifier", "data.kind is qualifier");
      assert(parsed.leaks.length === 0, "strips email, cell and ID number");
      assert(parsed.json.length < 900000, "payload within ARCH_MAX");
    }

    /* ----- publish create + publisher gate ----- */
    {
      const page = await browser.newPage();
      await page.evaluateOnNewDocument(() => {
        window.__ARCH = {};
        window.SS_SYNC_TRANSPORT = {
          signIn: async () => "pub-uid-1",
          isPublisher: async (uid) => uid === "pub-uid-1",
          getArchive: async (id) => window.__ARCH[id] ? window.__ARCH[id].idx : null,
          putArchive: async (id, idx) => { window.__ARCH[id] = window.__ARCH[id] || {}; window.__ARCH[id].idx = idx; },
          putArchiveData: async (id, data) => { window.__ARCH[id] = window.__ARCH[id] || {}; window.__ARCH[id].data = data; }
        };
      });
      await page.goto("http://127.0.0.1:" + PORT + "/index.html", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForFunction(() => window.SSS && SSS.archive && SSS.archive.qual, { timeout: 15000 });
      const published = await page.evaluate(async (raw) => {
        const Q = SSS.archive.qual;
        const pending = await Q.read(new File([raw], "synth.json", { type: "application/json" }));
        const id = await Q.publish();
        return { pending: { update: pending.update, id: pending.id, pass: pending.pass, fail: pending.fail }, id, store: window.__ARCH[id] };
      }, JSON.stringify(synth));
      await page.close();
      assert(published.pending.update === false, "first publish is a create");
      assert(published.id === "Q20261219TEST01", "publish uses export id");
      assert(published.store.idx.createdBy === "pub-uid-1" && published.store.idx.hidden === false, "published idx auth fields");
      assert(!("kind" in published.store.idx), "published idx has no kind");
      const body = JSON.parse(published.store.data.data);
      assert(body.kind === "qualifier" && body.results.length === 3, "published data is qualifier results");
    }

    {
      const page = await browser.newPage();
      await page.evaluateOnNewDocument(() => {
        window.SS_SYNC_TRANSPORT = {
          signIn: async () => "not-a-publisher",
          isPublisher: async () => false,
          getArchive: async () => null,
          putArchive: async () => { throw new Error("should not write"); },
          putArchiveData: async () => { throw new Error("should not write"); }
        };
      });
      await page.goto("http://127.0.0.1:" + PORT + "/index.html", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForFunction(() => window.SSS && SSS.archive && SSS.archive.qual, { timeout: 15000 });
      const denied = await page.evaluate(async (raw) => {
        try {
          await SSS.archive.qual.read(new File([raw], "synth.json", { type: "application/json" }));
          await SSS.archive.qual.publish();
          return { ok: true };
        } catch (e) { return { ok: false, message: e.message }; }
      }, JSON.stringify(synth));
      await page.close();
      assert(!denied.ok && /not allowed to publish/.test(denied.message), "non-publisher cannot publish");
    }

    /* ----- archive.html: badge from data.kind, qualifier table, standings exclude ----- */
    {
      const club = {
        v: 1, publishedAt: "2026-11-01T10:00:00.000Z",
        match: { name: "November Club Shoot", date: "2026-11-01", venue: "SWPC" },
        sheets: [{ sh: { id: "s1", name: "Alex Example", no: "1" }, ov: { place: "1", total: "100.00" }, rows: [] }],
        stages: [{ no: 1, title: "Stage 1" }],
        tables: [{ t: "Overall", s: "", h: ["#", "Shooter", "Total"], r: [["1", "Alex Example", "100.00"]] }]
      };
      const fake = {
        list: [
          { id: "CLUBSHOOT0001", matchName: "November Club Shoot", date: "2026-11-01", venue: "SWPC", shooters: 1, stages: 1, hidden: false, publishedAt: "2026-11-01T10:00:00.000Z" },
          { id: "Q20261219TEST01", matchName: "Synthetic Qualifier Shoot", date: "2026-12-19", venue: "TEST RANGE", shooters: 3, stages: 2, hidden: false, publishedAt: "2026-12-20T06:53:33.000Z" }
        ],
        data: { CLUBSHOOT0001: club, Q20261219TEST01: synth.data }
      };
      const page = await browser.newPage();
      await page.evaluateOnNewDocument((fx) => { window.SS_TEST = true; window.SS_ARCHIVE_FAKE = fx; }, fake);
      await page.goto("http://127.0.0.1:" + PORT + "/archive.html#y=2026", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForSelector("#mList", { timeout: 10000 });
      const list = await page.evaluate(() => ({
        text: document.getElementById("yrCard").innerText,
        badges: Array.from(document.querySelectorAll(".qbadge")).map((n) => n.textContent)
      }));
      assert(list.badges.indexOf("Qualifier") >= 0, "list shows Qualifier badge from data.kind when idx.kind is absent");
      assert(/pass \/ fail · not counted in standings/.test(list.text), "list says qualifier is not counted in standings");
      assert(/1 club shoot/.test(list.text) && /1 qualifier/.test(list.text), "year totals keep qualifier out of club-shoot count");

      await page.goto("http://127.0.0.1:" + PORT + "/archive.html#m=Q20261219TEST01", { waitUntil: "domcontentloaded" });
      await page.waitForSelector("#qualTbl", { timeout: 10000 });
      const match = await page.evaluate(() => document.body.innerText);
      assert(/Qualifier/.test(match) && /not counted in the season standings/.test(match), "match page shows Qualifier badge");
      assert(/Alex Example/.test(match) && /PASS/.test(match) && /FAIL/.test(match), "match page shows qualifier results table");

      await page.goto("http://127.0.0.1:" + PORT + "/archive.html#y=2026&st=1", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => /season standings/.test(document.body.innerText), { timeout: 10000 });
      const stand = await page.evaluate(() => document.body.innerText);
      assert(/1 club shoot/.test(stand), "season standings counts only the club shoot");
      assert(/qualifier/.test(stand) && /not counted in standings/.test(stand), "season standings notes the excluded qualifier");
      assert(/Alex Example/.test(stand), "club-shoot shooter remains in standings");
      assert(!/Blair Sample/.test(stand) && !/Casey Fixture/.test(stand), "qualifier-only shooters are not added to standings");
      await page.close();
    }
  } finally {
    await browser.close();
    srv.close();
  }
  if (failed) { console.error(failed + " failed"); process.exit(1); }
  console.log("all qualifier tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
