#!/usr/bin/env node
/* Member score history: name matching, aggregation (full / results-only / qualifier), practice-log CRUD, export privacy. */
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const SSH = require("../history-lib.js");

const ROOT = path.resolve(__dirname, "..");
const PORT = 8766;

let failed = 0;
function ok(msg) { console.log("ok:", msg); }
function fail(msg) { console.error("FAIL:", msg); failed++; }
function assert(cond, msg) { if (!cond) fail(msg); else ok(msg); }

function memStore() {
  const m = {};
  return {
    getItem: (k) => (k in m ? m[k] : null),
    setItem: (k, v) => { m[k] = String(v); },
    removeItem: (k) => { delete m[k]; }
  };
}

const fullMatch = {
  v: 1, publishedAt: "2026-11-01T10:00:00.000Z", neg: true,
  match: { name: "November Club Shoot", date: "2026-11-01", venue: "SWPC" },
  sheets: [
    { sh: { id: "s1", name: "Alex Example", no: "1", member: "M-999", divs: "HG SSP", cat: "Open" }, ov: { place: "1", total: "100.00", of: 2 }, rows: [{ no: 1, title: "Stage 1", score: "20.00", place: "1" }, { no: 2, title: "Stage 2", score: "80.00", place: "1" }] },
    { sh: { id: "s2", name: "Blair Sample", no: "2", member: "M-111", divs: "HG SCP", cat: "Senior" }, ov: { place: "2", total: "120.00", of: 2 }, rows: [{ no: 1, title: "Stage 1", score: "25.00", place: "2" }, { no: 2, title: "Stage 2", score: "95.00", place: "2" }] }
  ],
  tables: [{ t: "Overall", h: ["#", "Shooter", "Class", "Total"], r: [["1", "Alex Example", "B", "100.00"], ["2", "Blair Sample", "C", "120.00"]] }],
  stages: [{ no: 1, title: "Stage 1" }, { no: 2, title: "Stage 2" }]
};
const posMatch = {
  v: 1, publishedAt: "2026-12-01T10:00:00.000Z", neg: false,
  match: { name: "December Points Shoot", date: "2026-12-01", venue: "SWPC" },
  sheets: [
    { sh: { id: "s1", name: "Example, Alex", divs: "HG SSP", cat: "Open" }, ov: { place: "2", total: "180", of: 2 }, rows: [{ no: 1, title: "Stage 1", score: "90", place: "2" }] },
    { sh: { id: "s2", name: "Blair Sample", divs: "HG SCP" }, ov: { place: "1", total: "200", of: 2 }, rows: [{ no: 1, title: "Stage 1", score: "100", place: "1" }] }
  ],
  tables: [{ t: "Overall", h: ["#", "Shooter", "Class", "Total"], r: [["1", "Blair Sample", "C", "200"], ["2", "Example, Alex", "B", "180"]] }]
};
const resultsOnly = {
  v: 1, kind: "results",
  match: { name: "Paper Results 2025", date: "2025-06-01", venue: "Old range" },
  standings: "avg",
  disciplines: [
    { id: "hg", t: "Handgun", unit: "pts", high: true, col: "Points", rows: [{ name: "Alex Example", val: 400, cls: "B" }, { name: "Blair Sample", val: 350, cls: "C" }] },
    { id: "lg", t: "Long gun", unit: "s", high: false, col: "Time", rows: [{ name: "Alex Example", val: 90, cls: "B" }, { name: "Blair Sample", val: 95, cls: "C" }] }
  ]
};
const resultsStages = {
  v: 1, kind: "results",
  match: { name: "Stage-only 2025", date: "2025-08-01", venue: "Old range" },
  stageRes: {
    stages: [{ no: 1, t: "Stage 1" }, { no: 2, t: "Stage 2" }],
    rows: [
      { name: "Alex Example", place: 1, total: 50, st: [{ fin: 20, rank: 1 }, { fin: 30, rank: 1 }] },
      { name: "Blair Sample", place: 2, total: 60, st: [{ fin: 25, rank: 2 }, { fin: 35, rank: 2 }] }
    ]
  }
};
const qualifier = {
  v: 1, kind: "qualifier",
  match: { name: "Synthetic Qualifier Shoot", date: "2026-12-19", venue: "TEST RANGE" },
  qualifier: { name: "Federal Air Marshal Tactical Pistol Course", short: "FAM TPC", maxPoints: 150, minPoints: 135 },
  results: [
    { name: "Alex Example", division: "SCP", category: "Open", class: "", status: "PASS", points: 140, reasons: [], email: "alex@example.test", cell: "0821234567", idNumber: "8001015009087", member: "M-999" },
    { name: "Blair Sample", division: "SSP", category: "Open", status: "FAIL", points: 110, reasons: ["Points short: 110 / 135"] }
  ]
};

function serve() {
  const mime = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".png": "image/png" };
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
  assert(SSH.namesMatch("Alex Example", "alex  example"), "atNorm-style match ignores case and extra spaces");
  assert(SSH.namesMatch("Alex Example", "Example, Alex"), "Last, First matches First Last like archive standings");
  assert(!SSH.namesMatch("Alex Example", "Blair Sample"), "different names do not match");

  const recs = [
    { id: "CLUB1", data: fullMatch },
    { id: "CLUB2", data: posMatch },
    { id: "RO1", data: resultsOnly },
    { id: "RO2", data: resultsStages },
    { id: "Q1", data: qualifier }
  ];
  const hist = SSH.aggregate("Alex Example", recs);
  assert(hist.shoots.length === 4, "four club shoots aggregated, qualifier kept separate");
  assert(hist.qualifiers.length === 1 && hist.qualifiers[0].status === "PASS", "qualifier listed with PASS");
  assert(hist.qualifiers[0].points === 140 && hist.qualifiers[0].maxPoints === 150, "qualifier points out of max");
  assert(hist.trend.length === 4, "season trend has one point per club shoot");
  assert(hist.trend.every((p) => p.pct >= 0 && p.pct <= 100), "trend uses match percentage 0-100");
  const nov = hist.shoots.filter((s) => s.id === "CLUB1")[0];
  assert(nov && nov.placeText === "1 / 2" && nov.pct === 100, "full match place out of field and shoot points");
  assert(nov.cls === "B" && /SSP/.test(nov.divs), "class and division recorded on full match");
  assert(nov.hasStages && nov.stages.length === 2, "per-stage detail on full match");
  const paper = hist.shoots.filter((s) => s.id === "RO1")[0];
  assert(paper && paper.resultsOnly && paper.hasStages === false, "results-only without stages stays blank, no crash");
  assert(paper.cls === "B" && /Handgun/.test(paper.divs), "results-only class and division");
  const stg = hist.shoots.filter((s) => s.id === "RO2")[0];
  assert(stg && stg.hasStages && stg.stages[0].score === 20, "results-only with stageRes keeps stage scores");
  assert(hist.bests.place && hist.bests.place.place === "1", "best place");
  assert(hist.bests.pct && hist.bests.pct.pct === 100, "best shoot points");
  assert(hist.bests.stages.length >= 2, "best stage scores where detail exists");
  const bestS1time = hist.bests.stages.filter((s) => s.title === "Stage 1" && s.neg)[0];
  const bestS1pts = hist.bests.stages.filter((s) => s.title === "Stage 1" && !s.neg)[0];
  assert(bestS1time && bestS1time.score === 20, "best Stage 1 time is the lowest time, not mixed with points");
  assert(bestS1pts && bestS1pts.score === 90, "best Stage 1 points kept separate from time stages");
  const dumped = JSON.stringify(hist);
  assert(SSH.privacyClean(dumped), "aggregated history has no email / ID / cell");
  assert(dumped.indexOf("M-999") < 0 && dumped.indexOf("alex@example.test") < 0 && dumped.indexOf("8001015009087") < 0, "member number, email and ID stripped from history");

  const store = memStore();
  assert(SSH.BUILTIN_DRILLS.some((d) => d.name === "Bill Drill" && d.tier === "intermediate"), "Bill Drill in library");
  assert(SSH.BUILTIN_DRILLS.some((d) => d.tier === "fundamentals") && SSH.BUILTIN_DRILLS.some((d) => d.tier === "advanced"), "library spans fundamentals to advanced");
  assert(SSH.BUILTIN_DRILLS.every((d) => d.strings && d.strings[0] && "dryFire" in d.strings[0] && "par" in d.strings[0]), "drills use multi-string planner fields");
  const custom = SSH.addCustomDrill(store, { name: "Club stage dry run", tier: "intermediate", firearm: "pistol", strings: [{ reps: 2, rounds: 6, distance: "10 m", start: "holster", gun: "loaded", targets: "2 paper", par: 5, dryFire: false }] });
  assert(custom.id && SSH.readStore(store).drills.length === 1, "custom drill saved");
  const sess = SSH.addSession(store, { date: "2026-10-15", drillId: "bill-drill", time: "2.85", hits: 6, rounds: 6, notes: "clean", email: "nope@example.test", member: "M-999", cell: "0821234567" });
  assert(sess.id && SSH.readStore(store).sessions.length === 1, "practice session created");
  const exported = SSH.exportLog(store);
  assert(SSH.privacyClean(exported), "export JSON has no email / ID / cell");
  assert(exported.indexOf("M-999") < 0 && exported.indexOf("nope@example.test") < 0, "export scrubbed member and email");
  assert(exported.indexOf("spectrePracticeLog") < 0, "export is the log payload, not a public archive write");
  SSH.deleteSession(store, sess.id);
  assert(SSH.readStore(store).sessions.length === 0, "practice session deleted");
  SSH.importLog(store, exported, "merge");
  assert(SSH.readStore(store).sessions.length === 1 && SSH.readStore(store).drills.length === 1, "import restores session and custom drill");

  const rules = fs.readFileSync(path.join(ROOT, "firestore.rules"), "utf8");
  assert(/match \/archive\/\{aid\}/.test(rules), "firestore.rules still present and was not rewritten for this feature");

  if (!fs.existsSync(path.join(ROOT, "node_modules/puppeteer-core"))) {
    require("child_process").execSync("npm install --no-fund --no-audit puppeteer-core@23", { cwd: ROOT, stdio: "inherit" });
  }
  const srv = await serve();
  const browser = await launch();
  try {
    const fake = {
      shooterName: "Alex Example",
      list: [
        { id: "CLUB1", matchName: "November Club Shoot", date: "2026-11-01", venue: "SWPC", shooters: 2, stages: 2, hidden: false },
        { id: "RO1", matchName: "Paper Results 2025", date: "2025-06-01", venue: "Old range", shooters: 2, stages: 0, hidden: false },
        { id: "Q1", matchName: "Synthetic Qualifier Shoot", date: "2026-12-19", venue: "TEST RANGE", shooters: 2, stages: 2, hidden: false }
      ],
      data: { CLUB1: fullMatch, RO1: resultsOnly, Q1: qualifier }
    };
    const page = await browser.newPage();
    await page.evaluateOnNewDocument((fx) => { window.SS_TEST = true; window.SS_ARCHIVE_FAKE = fx; }, fake);
    await page.goto("http://127.0.0.1:" + PORT + "/history.html", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForSelector("#histTbl", { timeout: 10000 });
    const ui = await page.evaluate(() => ({
      text: document.body.innerText,
      html: document.body.innerHTML,
      chart: !!document.querySelector("svg.chart"),
      qual: !!document.getElementById("qualTbl")
    }));
    assert(/November Club Shoot/.test(ui.text) && /1 \/ 2/.test(ui.text), "history page shows place out of field");
    assert(/Qualifier/.test(ui.text) && /PASS/.test(ui.text) && /140/.test(ui.text), "history page shows qualifier badge and points");
    assert(/results only/.test(ui.text) && /Per-stage detail was not published/.test(ui.text), "results-only record handled on the page");
    assert(ui.chart, "season trend chart rendered");
    assert(!/M-999/.test(ui.html) && !/alex@example\.test/.test(ui.html) && !/8001015009087/.test(ui.html) && !/0821234567/.test(ui.html), "page HTML never shows member, email, ID or cell");

    await page.click("#navPrac");
    await page.waitForSelector("#pForm", { timeout: 5000 });
    await page.select("#pDrill", "bill-drill");
    await page.$eval("#pTime", (el) => { el.value = "3.10"; });
    await page.$eval("#pHits", (el) => { el.value = "6"; });
    await page.$eval("#pRounds", (el) => { el.value = "6"; });
    await page.click("#pForm button[type=submit]");
    await page.waitForSelector(".sess", { timeout: 5000 });
    const prac = await page.evaluate(() => document.body.innerText);
    assert(/Bill Drill/.test(prac) && /3\.1/.test(prac), "practice session logged on the page");
    const stored = await page.evaluate(() => localStorage.getItem("spectrePracticeLog.v1"));
    assert(stored && /Bill Drill/.test(stored), "practice log stored in localStorage");
    assert(SSH.privacyClean(stored), "stored practice log has no private identifiers");

    await page.goto("http://127.0.0.1:" + PORT + "/archive.html", { waitUntil: "domcontentloaded" });
    const archLink = await page.evaluate(() => !!document.querySelector('a[href="history.html"]'));
    assert(archLink, "archive.html links to history.html");
    await page.goto("http://127.0.0.1:" + PORT + "/links.html", { waitUntil: "domcontentloaded" });
    const links = await page.evaluate(() => document.body.innerText);
    assert(/my score history/i.test(links), "links page lists score history");
    await page.close();
  } finally {
    await browser.close();
    srv.close();
  }
  if (failed) { console.error(failed + " failed"); process.exit(1); }
  console.log("all history tests passed");
})().catch((e) => { console.error(e); process.exit(1); });
