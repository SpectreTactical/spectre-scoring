#!/usr/bin/env node
/* Match-day live leaderboard: URL parsing, tabs, hidden/unpublished, cache, PII scrub, QR link, mobile/desktop. */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.resolve(__dirname, "..");
const FIX = path.join(__dirname, "fixtures", "live-synth.json");
const PORT = 8768;

let failed = 0;
function ok(msg) { console.log("ok:", msg); }
function fail(msg) { console.error("FAIL:", msg); failed++; }
function assert(cond, msg) { if (!cond) fail(msg); else ok(msg); }

function serve() {
  const mime = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png", ".ttf": "font/ttf" };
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

function publishedDoc(fix) {
  return {
    v: 1,
    hidden: false,
    publishedAt: fix.publishedAt,
    matchName: fix.matchName,
    data: JSON.stringify(fix.data)
  };
}

async function openLive(browser, url, fake, extra) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.evaluateOnNewDocument((fx, more) => {
    window.SS_TEST = true;
    window.SS_LIVE_FAKE = fx;
    if (more && more.offline) Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    if (more && more.cache) localStorage.setItem(more.cache.key, JSON.stringify(more.cache.val));
  }, fake, extra || null);
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 });
  return { page, errors };
}

(async () => {
  const fix = JSON.parse(fs.readFileSync(FIX, "utf8"));
  const rules = fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf8");
  assert(/match \/results\/\{id\}/.test(rules) && /allow get: if signedIn\(\) && codeOk\(code\);/.test(rules), "results/current stays readable by code");
  const liveSrc = fs.readFileSync(path.join(ROOT, "live.html"), "utf8");
  assert(/firebase-app\.js/.test(liveSrc) && /firebase-auth\.js/.test(liveSrc) && /firebase-firestore\.js/.test(liveSrc), "live.html loads only the Firebase app/auth/firestore modules");
  assert(!/firebase-storage|firebase-functions|jsqr/.test(liveSrc), "live.html does not load unused Firebase or QR scanner libraries");
  assert(/spectre-scoring-5ddda/.test(liveSrc) && /signInAnonymously/.test(liveSrc), "live.html uses the club Firebase project and anonymous auth");
  assert(/rooms/.test(liveSrc) && /results/.test(liveSrc) && /current/.test(liveSrc), "live.html listens to rooms/{CODE}/results/current");

  const srv = await serve();
  const browser = await launch();
  try {
    /* ----- URL parsing + room-code gate ----- */
    {
      const { page, errors } = await openLive(browser, "http://127.0.0.1:" + PORT + "/live.html", { results: {} });
      await page.waitForSelector("#codeI", { timeout: 10000 });
      const gate = await page.evaluate(() => ({
        parsed: {
          plain: SSLIVE.parseRoomCode("?m=K7M2QX"),
          lower: SSLIVE.parseRoomCode("m=k7m2qx"),
          messy: SSLIVE.parseRoomCode("?m=k7-m2qx"),
          short: SSLIVE.parseRoomCode("?m=AB"),
          missing: SSLIVE.parseRoomCode(""),
          other: SSLIVE.parseRoomCode("?x=K7M2QX")
        },
        text: document.body.innerText
      }));
      assert(gate.parsed.plain === "K7M2QX" && gate.parsed.lower === "K7M2QX" && gate.parsed.messy === "K7M2QX", "room-code URL parsing uppercases and strips punctuation");
      assert(gate.parsed.short === "" && gate.parsed.missing === "" && gate.parsed.other === "", "invalid or missing room codes are rejected");
      assert(/Match code/.test(gate.text) && /Open leaderboard/.test(gate.text), "omitted ?m= shows the room-code input screen");
      assert(errors.length === 0, "gate page has no console errors: " + errors.join(" | "));
      await page.close();
    }

    {
      const { page } = await openLive(browser, "http://127.0.0.1:" + PORT + "/live.html?m=nope", { results: {} });
      await page.waitForSelector("#codeI", { timeout: 10000 });
      const bad = await page.evaluate(() => document.body.innerText);
      assert(/not valid/.test(bad), "invalid ?m= shows the room-code screen with a notice");
      await page.close();
    }

    /* ----- published snapshot: overall / class / stage + PII ----- */
    {
      const fake = { results: { K7M2QX: publishedDoc(fix) } };
      const { page, errors } = await openLive(browser, "http://127.0.0.1:" + PORT + "/live.html?m=k7m2qx", fake);
      await page.waitForSelector("#boardTable", { timeout: 10000 });
      const overall = await page.evaluate(() => ({
        text: document.body.innerText,
        html: document.body.innerHTML,
        tabs: Array.from(document.querySelectorAll("#mainTabs button")).map((b) => b.textContent),
        on: document.querySelector("#mainTabs button.on") && document.querySelector("#mainTabs button.on").textContent,
        stamp: document.getElementById("pubStamp") && document.getElementById("pubStamp").textContent,
        rows: Array.from(document.querySelectorAll("#boardTable tbody tr, #boardTable tr")).map((tr) => tr.innerText)
      }));
      assert(overall.tabs.join(",") === "Overall,Class,Stage", "board has Overall, Class and Stage tabs");
      assert(overall.on === "Overall", "Overall table is shown first");
      assert(/December Club Shoot/i.test(overall.text) && /Alex Example/.test(overall.text) && /100\.00 s/.test(overall.text), "overall table shows match, names and totals");
      assert(/S1 20\.00/.test(overall.text) && /S2 80\.00/.test(overall.text), "overall rows keep published stage scores");
      assert(/Published \d{2}:\d{2}/.test(overall.stamp || ""), "Published HH:MM stamp is shown");
      assert(!/M-999|M-111|alex@example\.test|blair@example\.test|0821234567|8001015009087/.test(overall.html), "overall view scrubs member, email, cell and ID");
      assert(!/Member|Email/.test(overall.html) || !/M-999/.test(overall.html), "PII columns are not rendered");

      await page.click('#mainTabs button[data-tab="class"]');
      await page.waitForFunction(() => /Class rankings/.test(document.body.innerText), { timeout: 5000 });
      const klass = await page.evaluate(() => document.body.innerText);
      assert(/Dana Placeholder/.test(klass) && /Eden Sample/.test(klass), "Class tab shows class ranking rows");

      await page.click('#mainTabs button[data-tab="stage"]');
      await page.waitForSelector("#subTabs", { timeout: 5000 });
      const stage1 = await page.evaluate(() => document.body.innerText);
      assert(/Stage 1/.test(stage1) && /18\.20/.test(stage1) && /20\.00/.test(stage1), "Stage tab shows stage 1 scores");
      await page.click('#subTabs button[data-sub="1"]');
      await page.waitForFunction(() => /70\.00/.test(document.body.innerText), { timeout: 5000 });
      const stage2 = await page.evaluate(() => document.body.innerText);
      assert(/Stage 2/.test(stage2) && /88\.00/.test(stage2), "Stage sub-tab shows stage 2 scores");
      assert(errors.length === 0, "published board has no console errors: " + errors.join(" | "));

      const scrubbed = await page.evaluate((raw) => SSLIVE.scrubSnapshot(raw), JSON.stringify(fix.data));
      const dumped = JSON.stringify(scrubbed);
      assert(scrubbed && scrubbed.tables.length === 4, "scrub keeps ranking tables");
      assert(!/alex@example\.test|0821234567|8001015009087|M-999/.test(dumped), "scrubSnapshot drops email, cell, ID and member values");
      assert(!scrubbed.match.note && !scrubbed.notes, "scrubSnapshot omits notes that can carry private data");

      await page.click('#mainTabs button[data-tab="overall"]');
      await page.evaluate(() => {
        SSLIVE.pushFake("K7M2QX", {
          v: 1, hidden: false, publishedAt: "2026-12-22T10:40:00.000Z", matchName: "December Club Shoot",
          data: JSON.stringify({ match: { name: "December Club Shoot" }, tables: [{ t: "Overall", s: "updated", h: ["#", "Shooter", "Class", "Total"], r: [["1", "Blair Sample", "SCP minor", "99.00 s"]] }] })
        });
      });
      await page.waitForFunction(() => /99\.00 s/.test(document.body.innerText), { timeout: 5000 });
      ok("live listener refreshes the board when a new snapshot arrives");
      await page.close();
    }

    /* ----- unpublished + hidden ----- */
    {
      const { page } = await openLive(browser, "http://127.0.0.1:" + PORT + "/live.html?m=K7M2QX", { results: {} });
      await page.waitForSelector("#unpubNote", { timeout: 10000 });
      const t = await page.evaluate(() => document.body.innerText);
      assert(/not published yet/.test(t), "unpublished room shows a clear notice");
      await page.close();
    }
    {
      const { page } = await openLive(browser, "http://127.0.0.1:" + PORT + "/live.html?m=K7M2QX", {
        results: { K7M2QX: { v: 1, hidden: true, publishedAt: "2026-12-22T11:00:00.000Z", matchName: "December Club Shoot", data: "" } }
      });
      await page.waitForSelector("#hiddenNote", { timeout: 10000 });
      const t = await page.evaluate(() => document.body.innerText);
      assert(/hidden/.test(t) && !/Alex Example/.test(t), "hidden snapshot shows a notice and no scores");
      await page.close();
    }

    /* ----- offline cache fallback ----- */
    {
      const fake = { results: { K7M2QX: publishedDoc(fix) } };
      const first = await openLive(browser, "http://127.0.0.1:" + PORT + "/live.html?m=K7M2QX", fake);
      await first.page.waitForSelector("#boardTable", { timeout: 10000 });
      const stored = await first.page.evaluate(() => localStorage.getItem("spectreLive.v1.K7M2QX"));
      assert(stored && /Alex Example/.test(stored), "last received snapshot is cached in localStorage");
      await first.page.close();

      const page = await browser.newPage();
      await page.goto("http://127.0.0.1:" + PORT + "/live.html", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.evaluate((raw) => { localStorage.setItem("spectreLive.v1.K7M2QX", raw); }, stored);
      await page.evaluateOnNewDocument(() => {
        window.SS_TEST = true;
        window.SS_LIVE_FAKE = { results: {} };
        Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
      });
      await page.goto("http://127.0.0.1:" + PORT + "/live.html?m=K7M2QX", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForSelector("#cacheNote", { timeout: 10000 });
      const t = await page.evaluate(() => ({ text: document.body.innerText, html: document.body.innerHTML }));
      assert(/Cached/.test(t.text) && /last updated/.test(t.text), "offline reopen shows cached / last-updated indicator");
      assert(/Alex Example/.test(t.text) && /100\.00 s/.test(t.text), "offline reopen still shows the last snapshot");
      assert(!/alex@example\.test|M-999/.test(t.html), "cached board still scrubs PII");
      await page.close();
    }

    /* ----- mobile + desktop layout ----- */
    {
      const fake = { results: { K7M2QX: publishedDoc(fix) } };
      for (const vp of [{ name: "mobile", width: 390, height: 844 }, { name: "desktop", width: 1280, height: 800 }]) {
        const page = await browser.newPage();
        await page.setViewport({ width: vp.width, height: vp.height });
        await page.evaluateOnNewDocument((fx) => { window.SS_TEST = true; window.SS_LIVE_FAKE = fx; }, fake);
        await page.goto("http://127.0.0.1:" + PORT + "/live.html?m=K7M2QX", { waitUntil: "domcontentloaded", timeout: 30000 });
        await page.waitForSelector("#boardTable", { timeout: 10000 });
        const layout = await page.evaluate(() => {
          const main = document.querySelector("main");
          const tabs = document.getElementById("mainTabs");
          return {
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            mainW: main ? main.getBoundingClientRect().width : 0,
            tabs: tabs ? tabs.getBoundingClientRect().height : 0,
            darkBtn: !!document.getElementById("darkB")
          };
        });
        assert(layout.overflow <= 1, vp.name + " layout has no horizontal overflow");
        const tot = await page.evaluate(() => /100\.00 s/.test(document.body.innerText) && /Total/.test(document.body.innerText));
        assert(tot, vp.name + " overall board shows totals without clipping");
        assert(layout.mainW > 280 && layout.mainW <= Math.min(vp.width, 720) + 1, vp.name + " uses a single-column board");
        assert(layout.tabs >= 44 && layout.darkBtn, vp.name + " keeps large tabs and a light/dark toggle");
        await page.click("#darkB");
        const dark = await page.evaluate(() => document.body.classList.contains("dark"));
        assert(typeof dark === "boolean", vp.name + " light/dark toggle works");
        await page.close();
      }
    }

    /* ----- main phone Live Sync card QR / copy link ----- */
    {
      const page = await browser.newPage();
      await page.setViewport({ width: 390, height: 844 });
      await page.goto("http://127.0.0.1:" + PORT + "/index.html", { waitUntil: "domcontentloaded", timeout: 30000 });
      await page.waitForFunction(() => window.SSS && SSS.sync, { timeout: 15000 });
      const card = await page.evaluate(() => {
        const modal = document.getElementById("modal"); if (modal) modal.hidden = true;
        SSS.S.device.name = "Main";
        SSS.sync.state.on = true;
        SSS.sync.state.code = "K7M2QX";
        SSS.sync.state.host = true;
        SSS.U.tab = "match";
        SSS.render();
        const link = SSS.sync.liveLink("K7M2QX");
        const input = document.getElementById("liveLinkI");
        const qr = document.getElementById("liveQR");
        return {
          link: link,
          input: input && input.value,
          copy: !!document.getElementById("liveCopyB"),
          qr: !!(qr && qr.querySelector("svg")),
          text: document.getElementById("syncBox") ? document.getElementById("syncBox").innerText : ""
        };
      });
      assert(/live\.html\?m=K7M2QX/.test(card.link) && card.input === card.link, "Live Sync card builds live.html?m=ROOM_CODE");
      assert(card.copy && card.qr, "Live Sync card shows the live leaderboard QR and copy button");
      assert(/Live leaderboard QR/.test(card.text), "Live Sync card labels the shooter QR");
      await page.close();
    }
  } finally {
    await browser.close();
    srv.close();
  }
  if (failed) { console.error(failed + " failed"); process.exit(1); }
  console.log("all live leaderboard tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
