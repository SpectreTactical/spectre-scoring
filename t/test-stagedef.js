#!/usr/bin/env node
/* Stage Designer hand-off: stagedef file, SSQ1 QR, #stagedef= hash, SVG sanitization, summary rendering, PII scrub. */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");

const ROOT = path.resolve(__dirname, "..");
const FIX = path.join(__dirname, "fixtures", "stagedef-synth.json");
const PORT = 8767;

let failed = 0;
function ok(msg) { console.log("ok:", msg); }
function fail(msg) { console.error("FAIL:", msg); failed++; }
function assert(cond, msg) { if (!cond) fail(msg); else ok(msg); }

function serve() {
  const mime = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".webmanifest": "application/manifest+json", ".png": "image/png" };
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

const SEED = {
  app: "spectre-scoring", version: 1, matchId: "m-test",
  match: { name: "Hand-off Test", date: "2026-12-22", venue: "SWPC", md: "MD" },
  device: { id: "dev-test", name: "Test phone" },
  role: "main", ro: null, stages: [], shooters: [], scores: {}, conflicts: [], audit: [], merged: [], issued: [], ros: [], archive: null
};

async function openApp(browser, hash) {
  const page = await browser.newPage();
  await page.evaluateOnNewDocument((seed) => {
    localStorage.setItem("spectreScoring.v1", JSON.stringify(seed));
  }, SEED);
  await page.goto("http://127.0.0.1:" + PORT + "/index.html" + (hash || ""), { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForFunction(() => window.SSS && SSS.S, { timeout: 15000 });
  return page;
}

async function dismissModal(page) {
  try {
    await page.waitForFunction(() => {
      const m = document.getElementById("modal");
      return m && !m.hidden;
    }, { timeout: 8000 });
  } catch (e) { return; }
  await page.evaluate(() => { const b = document.getElementById("mOk"); if (b) b.click(); });
  await page.waitForFunction(() => document.getElementById("modal").hidden, { timeout: 5000 }).catch(() => {});
}

function piiLeaks(text) {
  return ["8001015009087", "0821234567", "alex@example.test"].filter((s) => String(text || "").indexOf(s) >= 0);
}

(async () => {
  const fixture = JSON.parse(fs.readFileSync(FIX, "utf8"));
  const fixtureTxt = JSON.stringify(fixture);
  const srv = await serve();
  const browser = await launch();
  try {
    /* ----- sanitizer + existing stage/match import still work ----- */
    {
      const page = await openApp(browser);
      const unit = await page.evaluate((raw) => {
        const dirty = raw.thumb;
        const clean = SSS.sanitizeThumbSvg(dirty);
        const stageFile = {
          app: "spectre-stage-designer", kind: "stage", version: 2,
          from: { match: "Legacy stage", date: "2026-12-22", stageNo: 1 },
          stage: raw.full.stage
        };
        const matchFile = {
          app: "spectre-stage-designer", version: 2,
          match: { name: "Legacy match", date: "2026-12-22", venue: "SWPC" },
          stages: [raw.full.stage]
        };
        const stageRes = SSS.readDesignerFile(JSON.stringify(stageFile));
        const matchRes = SSS.readDesignerFile(JSON.stringify(matchFile));
        const defRes = SSS.readDesignerFile(JSON.stringify(raw));
        return {
          clean: clean,
          hasScript: /<script/i.test(clean),
          hasOn: /\son[a-z]+\s*=/i.test(clean),
          hasExtHref: /href\s*=\s*["']https?:/i.test(clean),
          keepsRect: /<rect/i.test(clean),
          stageKind: stageRes.kind,
          matchKind: matchRes.kind,
          defKind: defRes.kind,
          title: defRes.stages[0].title,
          req: defRes.stages[0].req && defRes.stages[0].req.t1 && defRes.stages[0].req.t1.text,
          items: defRes.stages[0].items.length,
          summary: defRes.stages[0].defSummary
        };
      }, fixture);
      assert(unit.clean && unit.keepsRect, "sanitizer keeps drawing shapes");
      assert(!unit.hasScript, "sanitizer strips script tags");
      assert(!unit.hasOn, "sanitizer strips on* handlers");
      assert(!unit.hasExtHref, "sanitizer strips external href");
      assert(unit.stageKind === "stage" && unit.matchKind === "match", "existing match and single-stage files still parse");
      assert(unit.defKind === "stagedef" && unit.title === "Hand-off Alley", "stagedef loads full through the designer-file path");
      assert(unit.req === "2 body hits" && unit.items === 5, "stagedef keeps exact targets and hit requirements");
      assert(unit.summary && unit.summary.paper === 2 && unit.summary.steel === 1 && unit.summary.noshoot === 1, "stagedef summary keeps paper/steel/noshoot counts");
      await page.close();
    }

    /* ----- file import ----- */
    {
      const page = await openApp(browser);
      const pending = page.evaluate((txt) => SSS.importFileText(txt, "stagedef-synth.json"), fixtureTxt);
      await dismissModal(page);
      await pending;
      const file = await page.evaluate(() => {
        const st = SSS.S.stages[0];
        SSS.U.tab = "score"; SSS.U.screen = "stages"; SSS.U.stage = null; SSS.render();
        const list = document.getElementById("view").innerText;
        SSS.U.screen = "shooters"; SSS.U.stage = st.id; SSS.render();
        const pick = document.getElementById("view").innerHTML;
        return {
          n: SSS.S.stages.length,
          title: st && st.title,
          req: st && st.req && st.req.t1 && st.req.t1.n,
          summary: st && st.defSummary,
          thumb: st && st.defThumb,
          list: list,
          pick: pick,
          store: localStorage.getItem("spectreScoring.v1")
        };
      });
      assert(file.n === 1 && file.title === "Hand-off Alley", "file import adds the stagedef stage");
      assert(file.req === 2, "file import keeps hit requirements from full");
      assert(file.summary && file.summary.rounds === 5 && file.summary.parTime === 12, "file import stores summary rounds and parTime");
      assert(file.thumb && !/<script/i.test(file.thumb) && !/\son[a-z]+=/i.test(file.thumb), "stored thumb is sanitized");
      assert(/Paper/.test(file.list) && /Steel/.test(file.list) && /No-shoot/.test(file.list), "stage list renders summary counts");
      assert(/limited 5/.test(file.list) && /Par/.test(file.list) && /Negative model/.test(file.list), "stage list renders roundsNote, parTime and rules");
      assert(/data-stagedef-summary/.test(file.pick) && /<svg/i.test(file.pick), "stage screen renders summary and thumb");
      assert(!/<script/i.test(file.pick) && !/evil\.example/.test(file.pick) && !/\sonclick=/i.test(file.pick), "stage screen does not render unsanitized SVG");
      assert(piiLeaks(file.store).length === 0 && piiLeaks(file.list + file.pick).length === 0, "file import never stores or displays shooter PII");
      await page.close();
    }

    /* ----- SSQ1 QR import ----- */
    {
      const page = await openApp(browser);
      const codes = await page.evaluate((obj) => SSS.qrEncodePack(obj), fixture);
      assert(Array.isArray(codes) && codes.length >= 1 && /^SSQ1\|/.test(codes[0]), "stagedef QR uses SSQ1 chunks");
      const pending = page.evaluate(async (parts) => {
        SSS.scanReset();
        let last = null;
        for (let i = 0; i < parts.length; i++) last = SSS.scanFeed(parts[i]);
        const obj = await last.join;
        return SSS.importObject(obj, "QR codes");
      }, codes);
      await dismissModal(page);
      await pending;
      const qr = await page.evaluate(() => {
        const st = SSS.S.stages[0];
        return {
          n: SSS.S.stages.length,
          title: st && st.title,
          paper: st && st.defSummary && st.defSummary.paper,
          items: st && st.items.filter((it) => it.type === "ipsc").length,
          store: localStorage.getItem("spectreScoring.v1")
        };
      });
      assert(qr.n === 1 && qr.title === "Hand-off Alley" && qr.paper === 2 && qr.items === 2, "SSQ1 QR import loads stagedef full and summary");
      assert(piiLeaks(qr.store).length === 0, "QR import never stores shooter PII");
      await page.close();
    }

    /* ----- #stagedef= hash import ----- */
    {
      const page0 = await openApp(browser);
      const payload = await page0.evaluate(async (obj) => {
        const bytes = new TextEncoder().encode(JSON.stringify(obj));
        const cs = new CompressionStream("deflate-raw");
        const w = cs.writable.getWriter(); w.write(bytes); w.close();
        const ab = await new Response(cs.readable).arrayBuffer();
        const u = new Uint8Array(ab);
        let s = "";
        for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        return "Z" + btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      }, fixture);
      await page0.close();

      const page = await browser.newPage();
      await page.evaluateOnNewDocument((seed) => {
        localStorage.setItem("spectreScoring.v1", JSON.stringify(seed));
      }, SEED);
      const nav = page.goto("http://127.0.0.1:" + PORT + "/index.html#stagedef=" + payload, { waitUntil: "domcontentloaded", timeout: 30000 });
      await nav;
      await page.waitForFunction(() => window.SSS && SSS.S, { timeout: 15000 });
      await dismissModal(page);
      await page.waitForFunction(() => SSS.S.stages.length === 1, { timeout: 10000 });
      const hash = await page.evaluate(() => {
        const st = SSS.S.stages[0];
        SSS.U.tab = "score"; SSS.U.screen = "shooters"; SSS.U.stage = st.id; SSS.render();
        return {
          title: st.title,
          hash: location.hash,
          href: location.href,
          summary: document.querySelector("[data-stagedef-summary]"),
          rules: document.querySelector("[data-stagedef-rules]"),
          thumb: st.defThumb,
          store: localStorage.getItem("spectreScoring.v1"),
          text: document.getElementById("view").innerText
        };
      });
      assert(hash.title === "Hand-off Alley", "hash import loads the stagedef stage");
      assert(!hash.hash || hash.hash.indexOf("stagedef=") < 0, "hash payload is cleared after import");
      assert(hash.summary && /Paper/.test(hash.text) && hash.rules && /Negative model/.test(hash.text), "hash import renders summary on the stage screen");
      assert(hash.thumb && !/evil\.example/.test(hash.thumb), "hash import stores a sanitized thumb");
      assert(piiLeaks(hash.store + hash.text).length === 0, "hash import never stores or displays shooter PII");
      await page.close();
    }
  } finally {
    await browser.close();
    srv.close();
  }
  if (failed) { console.error(failed + " failed"); process.exit(1); }
  console.log("all stagedef tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
