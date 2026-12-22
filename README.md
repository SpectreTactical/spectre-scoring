# Spectre Scoring – Version 1.0

Offline match-scoring app (PWA) for Spectre Tactical Shooting, the companion to the Spectre Stage Designer.

## Files (host these as they are, e.g. on GitHub Pages in any sub-folder)
- `index.html` – the whole app (all CSS and JS inline, ~350 KB, includes the QR libraries)
- `sw.js` – service worker, caches everything for offline use (cache name changes with each build)
- `register.html` – public shooter registration page (online only, opened from the organiser's link/QR)
- `live.html` – match-day live leaderboard (`live.html?m=CODE`); read-only published snapshot, works from the main phone QR
- `manifest.webmanifest`, `icons/` (180 px apple-touch-icon, 192, 512)

`src/` is the source, `build.sh` rebuilds `index.html` and `sw.js`. `src/vendor/a-data.js`, `b-logic.js` and `c-svg.js` are exact copies of the Stage Designer's
data model, migration, hit requirements and SVG renderer (the designer itself is not changed). QR: qrcode-generator (MIT) and jsQR (Apache-2.0).

## Tests
`t/run-all.sh` serves this folder on `127.0.0.1:8765` and runs `t/test-qualifier.js`, `t/test-history.js`, `t/test-stagedef.js` and `t/test-live.js` (Chrome). Qualifier JSON validation, archive publish payloads, the Qualifier badge, and season-standings exclusion are covered with synthetic names. History tests cover name matching, score-history aggregation (including results-only and qualifier records) and practice-log CRUD / export / privacy scrubbing. Stage-definition tests cover file, SSQ1 QR and `#stagedef=` hash import, SVG sanitization, summary rendering, and that imported stage definitions never store shooter ID, cell or email fields. Live-leaderboard tests cover overall/class/stage tabs, hidden and unpublished states, offline cache fallback, room-code URL parsing, PII scrubbing, and the main-phone QR / copy link.

## Member score history (`history.html`)
Approved archive members open **My history** from `archive.html` (or the links page). The page uses the same Firebase e-mail/password sign-in and admin approval as the archive (`spectre-scoring-5ddda`) and matches published results with `users/{uid}.shooterName` and the archive name key (`Harding, Bill` = `Bill Harding`).

It is read-only against `archive/{id}` / `archive/{id}/data/main`: season trend (match percentage so time and points matches share one line), place out of the field, class/division timeline, personal bests, and a separate qualifier list. Older `kind: "results"` records without per-stage detail stay blank instead of failing.

The practice log is local-only (`localStorage` key `spectrePracticeLog.v1`) with a built-in fundamentals-to-advanced drills library, custom drills, JSON export/import and delete. Practice sessions never go to the archive, standings or any public view. The page and its JSON exports never show ID numbers, cell numbers, e-mail addresses or member numbers.

A match director or archive publisher can publish a Spectre Qualifier **Export results (JSON)** file from the Score sheet archive card (**Publish qualifier JSON**). The file is validated, sensitive fields are stripped, and the record is written to `archive/{id}` and `archive/{id}/data/main`. Current live rules do not allow `kind` on the archive index, so the index omits `kind` and `data.kind` stays `"qualifier"`.

## Notes
- Data lives on the phone (localStorage; signatures in IndexedDB). Install it to the Home Screen on iPhone: Safari can clear storage for sites that are not installed and not used for 7 days. Export a backup after each stage.
- The QR camera scanner needs HTTPS (GitHub Pages is fine). Files always work.
- Stage Designer hand-off: a `kind: "stagedef"` (`v: 1`) file, SSQ1 QR, or `index.html#stagedef=…` link loads `full` through the designer-file import path. The Score tab shows the summary (paper / steel / no-shoot counts, rounds, par time, rules) and a sanitized SVG thumb. The hash payload stays in the browser and is never sent to a server.

## Scoring and ranking rules (Third Edition, effective 2027)
Rulebooks: `spectre-starter-kit-2027.pdf` (2027 Third Edition Starter Kit, Dark Mode Screen Edition), `spectre-rules-2027-screen.pdf` (Third Edition Screen Read Version, for phone and screen viewing) and `spectre-rules-2027.pdf` (Third Edition Print Version).
- One scoring model per match: importing a stage with the other model (or a file mixing both) is blocked.
  Negative match: total time, lowest wins. Positive match: total points, highest wins (equal stage points: faster time ahead).
- Score summary (§4.2.4): Time + 1(PZ I) + 3(PZ II) + 7(Misses) + 7(No-shoots) + 3(Procedurals) − Cover bonus.
- Long-Range stages: ranked on their own (within par, most hits, fewest shots, time; no extra penalties) and not added to a
  negative/positive total. A match of only LR stages gets an LR overall in the same order. QS stages: pass/fail, never totalled.
- Not engaged, including falling steel not engaged (also when par time ran out): two misses per target (§4.2.4, §4.2.2.1).
  Falling steel engaged but left standing: one miss.
- Shotgun (§4.2.2.3): buckshot hit = group of at least two pellets, best two hits scored; slug = one hit by zone (positive model: slug points doubled).
  Each pellet on a no-shoot or hostage is one no-shoot hit. A target with a no-shoot/hostage is engaged with slugs.
- No-shoot hits are always penalised; procedural and "other" (3 s / 3 pts each) only when briefed. Tactical/Fieldcraft penalties are removed
  in the Third Edition; saved 2025–2026 stages that still brief them keep those counts so historical scores do not change.
- Modern rifle class codes are SMR, EMR, SMC and EMC. Imports and saved matches that still use MSR, ESR, MSC or ESC are accepted and shown.
- Overall ties: most HZ hits over the counted stages, then a shared place (§4.7.4).
- Overall ranking, plus Handgun ranking on multi-gun matches (§4.7.2). Class rankings only for classes with three or more ranked competitors (§4.7.3).
- Full-match overall: only shooters who completed every counted stage. Per-firearm overalls (multi-gun matches): the stages that use only
  that firearm; a stage that mixes firearms counts only in the full-match overall. A DNF (§4.2.5) is not ranked overall; completed stages still stand.
- DQ: the RO records it on the score of the stage where it happened and ticks the stages already shot before it (default: those with saved
  scores; squads rotate, so stage numbers are not used). Ticked stages stay ranked ("DQ later"); the DQ stage shows DQ with no score; any other
  stage score is "After DQ" (not ranked). The list travels with the score in packs/QR and merges like any score (a changed list is a conflict).
  The shooter is removed from every overall and listed as DQ. No timestamps are used.
- Historical 2025–2026 archive records, verify copies and PDF exports keep the class codes, penalty totals and places that were published.

## Publishing on GitHub Pages (not done yet)
- Publish these files as they are, from a repo root or a /docs folder: index.html, sw.js, manifest.webmanifest, .nojekyll, icons/.
  (src/, t/, shots/ and build.sh are source/tests and can stay in the repo; the app never loads them.)
- All paths are relative, so it works at https://<user>.github.io/<repo>/ or on a custom domain; the service worker scope is the folder.
- Updating: run ./build.sh and publish. sw.js gets a new cache name from the build hash; installed phones fetch it when the app is
  opened or brought to the front (and every 30 min), install it in the background, and show "Update available – Reload".
  The running version is kept until Reload is tapped (an unfinished score entry is saved and resumes); the old cache is then deleted.
- GitHub Pages caches files for ~10 minutes, so a phone may need that long to see a new version.

## Live sync (optional, Firebase)

**Published results:** the main phone's Live sync card has *Publish live leaderboard* / *Hide leaderboard*. Nothing is shared until pressed; it writes a read-only snapshot (overall, class and stage rankings, no signatures or conflict data) to `rooms/{CODE}/results/current`, with a warning first if merge conflicts are unresolved. RO phones and phones that join with *View results only (no scoring)* see a live read-only leaderboard stamped *Published HH:MM*. Unpublish overwrites the snapshot with a hidden flag (deletes are denied).

**Match-day live board (`live.html`):** shooters open `live.html?m=CODE` (or type the room code). The page signs in anonymously, listens to `rooms/{CODE}/results/current`, and shows Overall first, with Class and Stage behind tabs. It displays only place, shooter name, class, stage scores and totals from the published snapshot — never ID, cell, e-mail or member numbers. The last snapshot is cached in `localStorage` so the board reopens offline with a cached / last-updated notice. The main phone Live sync card shows a **Live leaderboard QR** and **Copy live leaderboard link**. No `firestore.rules` change is required.
- Off by default; the app is unchanged without it. Match tab → **Live sync**: the main phone creates a room (6-character match code + QR),
  RO phones join with the code/QR and tick their stages. Firebase SDK 10.14.1 (modular ESM from gstatic) loads only when sync is on and is
  cached by sw.js for offline starts. Config: `src/firebase-config.js` (project spectre-scoring-5ddda).
- Firestore: `rooms/{CODE}` (stage pack as JSON text, owner-only updates), `rooms/{CODE}/scores/{deviceId}~{key}`, `rooms/{CODE}/sigs/{key#rev}`.
  Each phone pushes its own scores; the main phone merges others' through mergeScoresPack (identical skipped, different = conflict).
  RO phones receive stage/shooter updates. Pending = own scores not yet acknowledged (kept across restarts); Firestore persistence queues writes offline.
- Rules: `firestore.rules` (paste into Firebase console → Firestore → Rules). Tests: `t/test-sync.js` (mock), `t/test-rules.js` and
  `t/test-sync-emulator.js` (emulators: `npx firebase emulators:exec --project demo-spectre --only firestore,auth "node t/<test>"`, needs Java + /workspace/fbtools).
- Limits: match pack < 900 KB, score < 60 KB, signature < 700 KB (bigger ones go by pack). Only the room creator merges; RO phones never merge scores.

## Shooter registration (online, Firebase)
- Main phone → Match tab → **Shooter registration**: match name, date, venue, divisions, class/category lists, squads with slot limits and a closing date/time.
  Creates `regs/{CODE}` and shows the link `register.html?m=CODE` + QR to share.
- Shooters open the link: name, surname, SAPSA/IPSC number, optional email, division, power factor, class, category, squad. Live slots per squad,
  full squads locked, form closes at the deadline or when the organiser closes it. Each shooter gets a private edit link (`&t=TOKEN`) to change or cancel.
- Organiser card: live entry list, tick paid, remove/restore, close/reopen, edit settings, CSV export, **Import into shooters** (same model as the
  PractiScore CSV import, incl. squads; cancelled/removed entries are skipped).
- Firestore: `regs/{CODE}` (organiser-only writes), `regs/{CODE}/counts/{squad}` (public slot counters, no personal data), `regs/{CODE}/entries/{token}`
  (written only by the token holder or the organiser; only the organiser can list entries). Rules enforce slot limits, deadlines and field sizes.
- Organiser rights belong to the anonymous Firebase login of the phone that created the registration – keep that phone/Home Screen app.
- Tests: `t/test-rules-reg.js`, `t/test-reg-emulator.js` (emulators), `t/test-reg-live.js` (live project, TEST codes, needs the rules published).


## Match directors (hosts) – not released until Gideon approves

Approved match directors (intended: Gideon Joubert, Michael Nigrini, Robert Fourie, Glen Fourie) use a persistent club email/password login. A console-only `hosts/{uid}` allow-list grants the right to take the main phone on a live room or shooter registration someone else prepared. There is no mid-shoot handover: if another director already holds the claim, the app says so and refuses. Being the main phone does **not** grant access to opt-in ID or cell numbers (those stay `admins/` only).

Directors also count as archive publishers (`isPub` is true for `hosts/{uid}` as well as `publishers/{uid}`), so they do not need a second console document to publish results. The box publisher profile stays on `publishers/` only and cannot take over a match.

### Console steps at release (after each person has registered)

For the **club** project (`spectre-scoring-5ddda`) and again for the **qualifier** project (`spectre-qualifier`):

1. Each director signs up once with their club email and password (Match tab → Match director → Create a club login, or Sign in if they already have an archive account). They then tap Check status and send you the signed-in ID, or you read the Auth uid in the Firebase console (Authentication → Users).
2. In Firestore, add a document `hosts/{thatUid}` (empty or `{ name: "Michael Nigrini" }` is enough). Do this by hand; the app cannot write `hosts/`.
3. Repeat for Gideon, Michael, Robert and Glen, in both projects. Robert and Glen should be added to `hosts/` once they have registered; they become `admins/` only when Gideon says so (admin is what unlocks ID/cell).
4. Existing `publishers/{uid}` docs can stay for the box publisher and any already-approved scoring phones. Directors do not need a `publishers/` doc.

Rules in this folder are **not** published. Do not paste them into the console until Gideon approves a release.
