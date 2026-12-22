/* Spectre Tactical – member score history and private practice log.
   Pure helpers shared by history.html and t/test-history.js. No network, no Firestore writes.
   Privacy: never keep or export ID numbers, cell numbers, e-mail addresses or member numbers. */
(function(root){
  "use strict";

  var PRACTICE_KEY = "spectrePracticeLog.v1";
  var PRIV_KEY = /^(idno|idnum|idnumber|id_?number|said|rsaid|identity|identitynumber|passport|cell|cellno|cellphone|mobile|phone|tel|telephone|contact|contactno|email|e-?mail|member|memberno|membernumber|member_?number|memno)$/i;

  function num(x){
    var v = parseFloat(String(x == null ? "" : x).replace(/[^\d.\-]/g, ""));
    return isFinite(v) ? v : null;
  }
  /* Same shooter key as the archive standings: "Harding, Bill" and "Bill Harding" match; case and spaces ignored. */
  function nkey(n){
    var s = String(n || "").trim().replace(/\s+/g, " "), c = /^([^,]+),\s*(.+)$/.exec(s);
    if(c) s = c[2] + " " + c[1];
    return s.toLowerCase();
  }
  function atNorm(s){ return String(s || "").toLowerCase().replace(/\s+/g, " ").trim(); }
  function namesMatch(a, b){
    if(!a || !b) return false;
    return nkey(a) === nkey(b) || atNorm(a) === atNorm(b);
  }
  function isQual(d){ return !!d && d.kind === "qualifier"; }
  function isResults(d){ return !!d && d.kind === "results"; }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }

  function scrub(o){
    if(Array.isArray(o)) return o.map(scrub);
    if(o && typeof o === "object"){
      var r = {}, k;
      for(k in o){
        if(!Object.prototype.hasOwnProperty.call(o, k)) continue;
        if(PRIV_KEY.test(String(k).replace(/[\s_-]/g, ""))) continue;
        r[k] = scrub(o[k]);
      }
      return r;
    }
    if(typeof o === "string"){
      if(/@/.test(o) && /\S+@\S+\.\S+/.test(o)) return "";
      if(/^\d{13}$/.test(o.replace(/\s/g, ""))) return "";
    }
    return o;
  }
  function privacyLeaks(text){
    var s = String(text == null ? "" : text);
    var hits = [];
    if(/\S+@\S+\.\S+/.test(s)) hits.push("email");
    if(/\b\d{13}\b/.test(s.replace(/[\s-]/g, ""))) hits.push("id");
    if(/\b0\d{9}\b/.test(s.replace(/[\s-]/g, ""))) hits.push("cell");
    return hits;
  }
  function privacyClean(text){ return privacyLeaks(text).length === 0; }

  function fieldOfSheets(sheets){
    return (sheets || []).filter(function(s){ return s.ov && /^\d+/.test(String(s.ov.place)); }).length;
  }
  function classFromTables(name, tables){
    var T = tables || [], i, t, ci, si, r;
    for(i = 0; i < T.length; i++){
      t = T[i]; ci = -1; si = -1;
      (t.h || []).forEach(function(h, j){ if(/^class$/i.test(h || "")) ci = j; if(/^shooter$/i.test(h || "")) si = j; });
      if(ci < 0 || si < 0) continue;
      r = (t.r || []).filter(function(row){ return namesMatch(row[si], name); })[0];
      if(r && r[ci]) return String(r[ci]);
    }
    return "";
  }

  /* shoot points: same rules as archive.html SSPTS */
  function shootPoints(d){
    if(!d) return {};
    if(isResults(d)) return roPoints(d);
    var sh = d.sheets || [], neg = d.neg !== false, ranked = [], out = {};
    sh.forEach(function(s){
      var ok = s.ov && /^\d+/.test(String(s.ov.place)), t = ok ? num(s.ov.total) : null;
      if(t != null && t > 0) ranked.push({ s: s, t: t });
      else out[nkey(s.sh && s.sh.name)] = { name: s.sh && s.sh.name, pct: 0, why: s.ov ? String(s.ov.place || "").replace(/^Not ranked – /, "") || "not ranked" : "not ranked" };
    });
    if(ranked.length){
      var best = neg ? Math.min.apply(null, ranked.map(function(r){ return r.t; })) : Math.max.apply(null, ranked.map(function(r){ return r.t; }));
      ranked.forEach(function(r){
        var p = neg ? best / r.t * 100 : (best > 0 ? r.t / best * 100 : 0);
        out[nkey(r.s.sh.name)] = { name: r.s.sh.name, pct: Math.round(p * 100) / 100 };
      });
    }
    return out;
  }
  function roPoints(d){
    if(d.stageRes){
      var rr = d.stageRes.rows || [], ok = rr.filter(function(r){ return !r.status && r.total > 0; }), o = {};
      if(!ok.length) return o;
      var bt = Math.min.apply(null, ok.map(function(r){ return r.total; }));
      rr.forEach(function(r){
        o[nkey(r.name)] = r.status ? { name: r.name, pct: 0, why: r.status } : { name: r.name, pct: Math.round(bt / r.total * 10000) / 100 };
      });
      return o;
    }
    var ds = d.disciplines || [], mode = d.standings || "avg", per = {}, out = {};
    ds.forEach(function(x){
      var vs = (x.rows || []).map(function(r){ return r.val; }).filter(function(v){ return v > 0; });
      if(!vs.length) return;
      var best = x.high ? Math.max.apply(null, vs) : Math.min.apply(null, vs);
      (x.rows || []).forEach(function(r){
        var k = nkey(r.name), p = per[k] = per[k] || { name: r.name, d: {} };
        p.d[x.id] = r.val > 0 ? (x.high ? r.val / best : best / r.val) * 100 : 0;
      });
    });
    var use = ds.filter(function(x){ return mode === "avg" || mode === "sum" || mode === "best" || x.id === mode; });
    Object.keys(per).forEach(function(k){
      var p = per[k], v = use.map(function(x){ return p.d[x.id] || 0; }), s;
      if(mode === "avg") s = v.reduce(function(a, b){ return a + b; }, 0) / (v.length || 1);
      else if(mode === "best") s = Math.max.apply(null, v.concat([0]));
      else s = v.reduce(function(a, b){ return a + b; }, 0);
      if(!use.some(function(x){ return p.d[x.id] != null; })) return;
      out[k] = { name: p.name, pct: Math.round(s * 100) / 100, ro: 1 };
    });
    return out;
  }

  function stagesFromSheet(sheet, neg){
    var rows = (sheet && sheet.rows) || [];
    if(!rows.length) return [];
    return rows.map(function(r){
      if(!r || r.none) return { no: r && r.no, title: (r && r.title) || "", score: null, place: "", blank: true };
      return { no: r.no, title: r.title || ("Stage " + r.no), score: num(r.score), place: r.place == null ? "" : String(r.place), time: num(r.time), blank: false, neg: neg };
    });
  }
  function stagesFromResults(d, name){
    if(d.stageRes && d.stageRes.rows){
      var row = d.stageRes.rows.filter(function(r){ return namesMatch(r.name, name); })[0];
      if(!row) return [];
      return (d.stageRes.stages || []).map(function(s, k){
        var x = row.st && row.st[k];
        if(!x || x.fin == null) return { no: s.no, title: s.t || ("Stage " + s.no), score: null, place: "", blank: true };
        return { no: s.no, title: s.t || ("Stage " + s.no), score: num(x.fin), place: x.rank != null ? String(x.rank) : "", blank: false, neg: true };
      });
    }
    var out = [];
    (d.disciplines || []).forEach(function(disc){
      if(!disc.stages || !disc.stages.length) return;
      var row = (disc.rows || []).filter(function(r){ return namesMatch(r.name, name); })[0];
      if(!row) return;
      disc.stages.forEach(function(t, k){
        var x = row.st && row.st[k];
        if(!x || x.fin == null) out.push({ no: k + 1, title: (disc.t ? disc.t + " · " : "") + t, score: null, place: "", blank: true });
        else out.push({ no: k + 1, title: (disc.t ? disc.t + " · " : "") + t, score: num(x.fin), place: "", blank: false, neg: !disc.high });
      });
    });
    return out;
  }

  function memberClub(name, rec){
    var d = rec.data || rec, idx = rec.idx || {}, mt = d.match || {};
    var date = mt.date || idx.date || "", matchName = mt.name || idx.matchName || "", venue = mt.venue || idx.venue || "";
    var ptsMap = shootPoints(d), minePts = ptsMap[nkey(name)] || null;
    if(isResults(d)){
      var place = "", field = 0, total = null, cls = "", divs = [], stages = stagesFromResults(d, name), found = false;
      if(d.stageRes && d.stageRes.rows){
        var ranked = d.stageRes.rows.filter(function(r){ return !r.status; });
        field = ranked.length;
        var me = d.stageRes.rows.filter(function(r){ return namesMatch(r.name, name); })[0];
        if(me){ found = true; place = me.status ? String(me.status) : String(me.place || ""); total = me.total != null ? me.total : null; cls = me.cls || ""; }
      }
      (d.disciplines || []).forEach(function(disc){
        var rows = disc.rows || [], rankedN = rows.filter(function(r){ return r.val != null; }).length;
        var r = rows.filter(function(x){ return namesMatch(x.name, name); })[0];
        if(!r) return;
        found = true;
        if(r.cls) cls = cls || r.cls;
        divs.push(disc.t || disc.id || "");
        if(!place && r.val != null){
          var ordered = rows.filter(function(x){ return x.val != null; }).slice().sort(function(a, b){ return disc.high ? b.val - a.val : a.val - b.val; });
          var pl = 1, i;
          for(i = 0; i < ordered.length; i++){
            if(i && ordered[i].val !== ordered[i - 1].val) pl = i + 1;
            if(namesMatch(ordered[i].name, name)){ place = String(pl); field = field || rankedN; total = total == null ? r.val : total; break; }
          }
        } else if(!place && r.status) place = String(r.status);
      });
      if(!found) return null;
      return scrub({
        id: rec.id || d.id || "", kind: "results", date: date, match: matchName, venue: venue,
        place: place, field: field, placeText: place && field && /^\d+$/.test(place) ? place + " / " + field : (place || "–"),
        total: total, pct: minePts ? minePts.pct : 0, why: minePts && minePts.why || "",
        cls: cls, divs: divs.filter(Boolean).join(" · "), cat: "",
        stages: stages, hasStages: stages.some(function(s){ return !s.blank; }),
        neg: true, resultsOnly: true
      });
    }
    var sheets = d.sheets || [];
    var sheet = sheets.filter(function(s){ return s.sh && namesMatch(s.sh.name, name); })[0];
    if(!sheet) return null;
    var ov = sheet.ov || {}, fieldN = ov.of || fieldOfSheets(sheets);
    var placeS = ov.place == null ? "" : String(ov.place);
    var rankedPlace = /^\d+/.test(placeS) ? String(parseInt(placeS, 10)) : placeS;
    var cls2 = classFromTables(name, d.tables) || sheet.sh.cls || "";
    var stages2 = stagesFromSheet(sheet, d.neg !== false);
    return scrub({
      id: rec.id || d.id || "", kind: "match", date: date, match: matchName, venue: venue,
      place: rankedPlace, field: fieldN, placeText: /^\d+$/.test(rankedPlace) && fieldN ? rankedPlace + " / " + fieldN : (rankedPlace || "–"),
      total: num(ov.total), pct: minePts ? minePts.pct : 0, why: minePts && minePts.why || "",
      cls: cls2, divs: sheet.sh.divs || "", cat: sheet.sh.cat || "",
      stages: stages2, hasStages: stages2.some(function(s){ return !s.blank; }),
      neg: d.neg !== false, resultsOnly: false
    });
  }

  function memberQual(name, rec){
    var d = rec.data || rec, idx = rec.idx || {}, mt = d.match || {}, q = d.qualifier || {};
    var r = (d.results || []).filter(function(x){ return namesMatch(x.name, name); })[0];
    if(!r) return null;
    var status = r.status === "PASS" ? "PASS" : r.status === "FAIL" ? "FAIL" : "DNF";
    return scrub({
      id: rec.id || d.id || "", kind: "qualifier",
      date: mt.date || idx.date || "", match: mt.name || idx.matchName || "", venue: mt.venue || idx.venue || "",
      course: q.name || q.short || "Qualifier", status: status,
      points: r.points, maxPoints: q.maxPoints, minPoints: q.minPoints,
      reasons: (r.reasons || []).slice(),
      divs: [r.division, r.category].filter(Boolean).join(" · "),
      cls: r.class || "", cat: r.category || ""
    });
  }

  function bestStages(shoots){
    var best = {};
    (shoots || []).forEach(function(sh){
      (sh.stages || []).forEach(function(st){
        if(!st || st.blank || st.score == null) return;
        var title = String(st.title || ("Stage " + st.no));
        var neg = st.neg !== false;
        /* time stages (lowest wins) and points stages (highest wins) are separate bests */
        var key = title + (neg ? " · time" : " · points");
        var cur = best[key];
        var better = !cur || (neg ? st.score < cur.score : st.score > cur.score);
        if(better) best[key] = { title: title, score: st.score, date: sh.date, match: sh.match, place: st.place, neg: neg, unit: neg ? "s" : "pts" };
      });
    });
    return Object.keys(best).sort().map(function(k){ return best[k]; });
  }

  function aggregate(name, records){
    var shoots = [], quals = [];
    (records || []).forEach(function(rec){
      if(!rec) return;
      var d = rec.data || rec;
      if(!d) return;
      try{
        if(isQual(d) || rec.kind === "qualifier"){
          var q = memberQual(name, rec);
          if(q) quals.push(q);
          return;
        }
        var s = memberClub(name, rec);
        if(s) shoots.push(s);
      }catch(err){ /* older or partial records must not crash the page */ }
    });
    shoots.sort(function(a, b){ return String(a.date).localeCompare(String(b.date)) || String(a.match).localeCompare(String(b.match)); });
    quals.sort(function(a, b){ return String(a.date).localeCompare(String(b.date)); });
    var placed = shoots.filter(function(s){ return /^\d+$/.test(String(s.place)); });
    var bestPlace = placed.length ? placed.slice().sort(function(a, b){ return (+a.place) - (+b.place) || String(a.date).localeCompare(String(b.date)); })[0] : null;
    var withPct = shoots.filter(function(s){ return s.pct > 0; });
    var bestPct = withPct.length ? withPct.slice().sort(function(a, b){ return b.pct - a.pct; })[0] : null;
    return scrub({
      name: name,
      shoots: shoots,
      qualifiers: quals,
      trend: shoots.map(function(s){ return { date: s.date, match: s.match, pct: s.pct, total: s.total, place: s.placeText, id: s.id }; }),
      classDiv: shoots.map(function(s){ return { date: s.date, match: s.match, cls: s.cls || "", divs: s.divs || "", cat: s.cat || "" }; }),
      bests: {
        place: bestPlace ? { place: bestPlace.place, field: bestPlace.field, text: bestPlace.placeText, match: bestPlace.match, date: bestPlace.date } : null,
        pct: bestPct ? { pct: bestPct.pct, match: bestPct.match, date: bestPct.date, total: bestPct.total } : null,
        stages: bestStages(shoots)
      }
    });
  }

  /* ---------- Drills library (Spectre Training Drills Planner multi-string format) ---------- */
  function str(reps, rounds, distance, start, gun, targets, par, dryFire){
    return { reps: reps, rounds: rounds, distance: distance, start: start, gun: gun, targets: targets, par: par, dryFire: !!dryFire };
  }
  var BUILTIN_DRILLS = [
    { id: "dry-trigger", name: "Dry-Fire Trigger Control", tier: "fundamentals", firearm: "pistol", builtin: true,
      notes: "Press the trigger straight to the rear with no sight movement. Confirm the sights never leave the aiming mark.",
      strings: [str(10, 1, "3 m", "ready", "loaded chamber empty / dry", "1 aiming mark", null, true)] },
    { id: "wall-drill", name: "Wall Drill", tier: "fundamentals", firearm: "pistol", builtin: true,
      notes: "Muzzle close to a safe backstop. Isolate trigger press from grip and stance.",
      strings: [str(10, 1, "1 m", "ready", "dry", "1 mark on the wall", null, true)] },
    { id: "dot-torture", name: "Dot Torture", tier: "fundamentals", firearm: "pistol", builtin: true,
      notes: "Ten 2-inch dots. Standard Dot Torture is 50 rounds. Score one point per hit inside the dot.",
      strings: [
        str(1, 5, "3 m", "holster", "loaded", "dot 1, slow fire", null, false),
        str(1, 5, "3 m", "holster", "loaded", "dots 2 then 3, one draw", null, false),
        str(1, 5, "3 m", "ready", "loaded", "dot 4, strong hand only", null, false),
        str(1, 5, "3 m", "ready", "loaded", "dots 5 then 6, one string", null, false),
        str(1, 5, "3 m", "ready", "loaded", "dot 7, weak hand only", null, false),
        str(1, 5, "3 m", "ready", "loaded", "dots 8 then 9 then 10", null, false)
      ] },
    { id: "draw-first", name: "Draw to First Shot", tier: "fundamentals", firearm: "pistol", builtin: true,
      notes: "Safe holster. First shot only. Record time and whether the hit is in the A-zone / down-zero.",
      strings: [str(6, 1, "7 m", "holster", "loaded", "1 paper target", 2.0, false)] },
    { id: "bill-drill", name: "Bill Drill", tier: "intermediate", firearm: "pistol", builtin: true,
      notes: "Six rounds on one target from the holster. All hits should stay in the A-zone.",
      strings: [str(3, 6, "7 m", "holster", "loaded", "1 paper target", 3.0, false)] },
    { id: "failure-stop", name: "Failure to Stop", tier: "intermediate", firearm: "pistol", builtin: true,
      notes: "Two rounds to the body, assess, one round to the head if the threat remains.",
      strings: [str(5, 3, "7 m", "holster", "loaded", "1 paper with head box", 3.5, false)] },
    { id: "reload-drill", name: "Reload Drill", tier: "intermediate", firearm: "pistol", builtin: true,
      notes: "Two rounds, emergency or speed reload, two more rounds. Keep the gun in a safe direction.",
      strings: [str(5, 4, "7 m", "ready", "loaded + spare mag", "1 paper target", 4.0, false)] },
    { id: "mozambique", name: "Mozambique / Failure Drill", tier: "intermediate", firearm: "pistol", builtin: true,
      notes: "Classic two-plus-one. Same scoring idea as Failure to Stop; keep it as its own log if you train both names.",
      strings: [str(4, 3, "7 m", "holster", "loaded", "1 paper with head box", 3.0, false)] },
    { id: "el-presidente", name: "El Presidente", tier: "advanced", firearm: "pistol", builtin: true,
      notes: "Facing up-range, turn, two rounds on each of three targets, reload, two more on each. 12 rounds.",
      strings: [str(3, 12, "10 m", "facing up-range", "loaded + spare mag", "3 paper targets", 10.0, false)] },
    { id: "box-drill", name: "Box Drill", tier: "advanced", firearm: "pistol", builtin: true,
      notes: "Move through a box of positions, engaging designated targets from each. Confirm the range layout before live fire.",
      strings: [
        str(1, 6, "7–10 m", "holster", "loaded", "targets as briefed", 8.0, false),
        str(1, 6, "7–10 m", "ready", "loaded", "targets as briefed", 7.0, false)
      ] },
    { id: "fast", name: "FAST Drill", tier: "advanced", firearm: "pistol", builtin: true,
      notes: "Two rounds to the head box from the holster, slide-lock reload, four rounds to the body. Subtract time for misses per the published FAST scoring.",
      strings: [str(2, 6, "7 m", "holster", "loaded + spare mag", "1 paper with 3×5 head box", 5.0, false)] },
    { id: "1-5-drill", name: "1 to 5 Drill", tier: "advanced", firearm: "pistol", builtin: true,
      notes: "From 1, 2, 3, 4 and 5 metres: one, two, three, four then five rounds. Tests cadence as distance closes.",
      strings: [
        str(1, 1, "5 m", "holster", "loaded", "1 paper target", null, false),
        str(1, 2, "4 m", "ready", "loaded", "1 paper target", null, false),
        str(1, 3, "3 m", "ready", "loaded", "1 paper target", null, false),
        str(1, 4, "2 m", "ready", "loaded", "1 paper target", null, false),
        str(1, 5, "1 m", "ready", "loaded", "1 paper target", null, false)
      ] }
  ];

  function emptyLog(){ return { v: 1, drills: [], sessions: [] }; }
  function uid(){
    var a = new Uint8Array(8);
    if(typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(a);
    else for(var i = 0; i < 8; i++) a[i] = Math.floor(Math.random() * 256);
    return Array.prototype.map.call(a, function(b){ return ("0" + b.toString(16)).slice(-2); }).join("");
  }
  function readStore(store){
    try{
      var raw = store.getItem(PRACTICE_KEY);
      if(!raw) return emptyLog();
      var o = JSON.parse(raw);
      if(!o || typeof o !== "object") return emptyLog();
      return { v: 1, drills: Array.isArray(o.drills) ? o.drills : [], sessions: Array.isArray(o.sessions) ? o.sessions : [] };
    }catch(e){ return emptyLog(); }
  }
  function writeStore(store, log){
    var clean = scrub({ v: 1, drills: log.drills || [], sessions: log.sessions || [] });
    store.setItem(PRACTICE_KEY, JSON.stringify(clean));
    return clean;
  }
  function allDrills(log){
    var custom = (log && log.drills) || [];
    return BUILTIN_DRILLS.concat(custom.filter(function(d){ return d && d.id && !BUILTIN_DRILLS.some(function(b){ return b.id === d.id; }); }));
  }
  function findDrill(log, id){
    return allDrills(log).filter(function(d){ return d.id === id; })[0] || null;
  }
  function addCustomDrill(store, drill){
    var log = readStore(store);
    var d = scrub({
      id: drill.id || ("custom-" + uid()),
      name: String(drill.name || "Custom drill").slice(0, 80),
      tier: /^(fundamentals|intermediate|advanced)$/.test(drill.tier) ? drill.tier : "fundamentals",
      firearm: String(drill.firearm || "pistol").slice(0, 40),
      builtin: false,
      notes: String(drill.notes || "").slice(0, 400),
      strings: Array.isArray(drill.strings) && drill.strings.length ? drill.strings.map(function(s){
        return str(+s.reps || 1, +s.rounds || 0, String(s.distance || ""), String(s.start || ""), String(s.gun || ""), String(s.targets || ""), s.par == null || s.par === "" ? null : num(s.par), !!s.dryFire);
      }) : [str(1, 0, "", "ready", "", "", null, false)]
    });
    log.drills = log.drills.filter(function(x){ return x.id !== d.id; }).concat([d]);
    writeStore(store, log);
    return d;
  }
  function addSession(store, sess){
    var log = readStore(store);
    var drill = sess.drillId ? findDrill(log, sess.drillId) : null;
    var runs = (sess.runs || []).map(function(r){
      return { time: r.time == null || r.time === "" ? null : num(r.time), hits: r.hits == null || r.hits === "" ? null : num(r.hits), rounds: r.rounds == null || r.rounds === "" ? null : num(r.rounds), notes: String(r.notes || "").slice(0, 240) };
    });
    if(!runs.length) runs = [{ time: sess.time == null || sess.time === "" ? null : num(sess.time), hits: sess.hits == null || sess.hits === "" ? null : num(sess.hits), rounds: sess.rounds == null || sess.rounds === "" ? null : num(sess.rounds), notes: String(sess.notes || "").slice(0, 240) }];
    var row = scrub({
      id: sess.id || ("s-" + uid()),
      date: String(sess.date || new Date().toISOString().slice(0, 10)).slice(0, 10),
      drillId: drill ? drill.id : (sess.drillId || "custom"),
      drillName: String(sess.drillName || (drill && drill.name) || "Custom drill").slice(0, 80),
      custom: !drill || !drill.builtin,
      tier: (drill && drill.tier) || sess.tier || "",
      firearm: (drill && drill.firearm) || sess.firearm || "pistol",
      dryFire: !!(sess.dryFire || (drill && drill.strings && drill.strings[0] && drill.strings[0].dryFire)),
      runs: runs,
      notes: String(sess.notes || "").slice(0, 400)
    });
    log.sessions.push(row);
    writeStore(store, log);
    return row;
  }
  function deleteSession(store, id){
    var log = readStore(store);
    var n = log.sessions.length;
    log.sessions = log.sessions.filter(function(s){ return s.id !== id; });
    writeStore(store, log);
    return n !== log.sessions.length;
  }
  function exportLog(store){
    var log = scrub(readStore(store));
    var payload = scrub({ v: 1, kind: "spectre-practice-log", exportedAt: new Date().toISOString(), drills: log.drills, sessions: log.sessions });
    var text = JSON.stringify(payload, null, 2);
    if(!privacyClean(text)) throw new Error("Export blocked: private fields were still present.");
    return text;
  }
  function importLog(store, text, mode){
    var o = typeof text === "string" ? JSON.parse(text) : text;
    if(!o || typeof o !== "object") throw new Error("Not a practice-log JSON file.");
    var incoming = scrub({ drills: Array.isArray(o.drills) ? o.drills : [], sessions: Array.isArray(o.sessions) ? o.sessions : [] });
    var log = mode === "replace" ? emptyLog() : readStore(store);
    var seenD = {}, seenS = {};
    log.drills.forEach(function(d){ seenD[d.id] = 1; });
    log.sessions.forEach(function(s){ seenS[s.id] = 1; });
    incoming.drills.forEach(function(d){ if(d && d.id && !seenD[d.id] && !d.builtin){ log.drills.push(d); seenD[d.id] = 1; } });
    incoming.sessions.forEach(function(s){ if(s && s.id && !seenS[s.id]){ log.sessions.push(s); seenS[s.id] = 1; } });
    return writeStore(store, log);
  }

  function timeline(history, sessions){
    var items = [];
    (history && history.shoots || []).forEach(function(s){ items.push({ type: "match", date: s.date, label: s.match, pct: s.pct, place: s.placeText }); });
    (history && history.qualifiers || []).forEach(function(q){ items.push({ type: "qualifier", date: q.date, label: q.match, status: q.status, points: q.points }); });
    (sessions || []).forEach(function(s){ items.push({ type: "practice", date: s.date, label: s.drillName, id: s.id }); });
    items.sort(function(a, b){ return String(a.date).localeCompare(String(b.date)) || String(a.type).localeCompare(String(b.type)); });
    return items;
  }

  var api = {
    PRACTICE_KEY: PRACTICE_KEY,
    BUILTIN_DRILLS: BUILTIN_DRILLS,
    nkey: nkey, atNorm: atNorm, namesMatch: namesMatch, num: num,
    isQual: isQual, isResults: isResults,
    scrub: scrub, privacyLeaks: privacyLeaks, privacyClean: privacyClean,
    shootPoints: shootPoints, aggregate: aggregate, memberClub: memberClub, memberQual: memberQual,
    emptyLog: emptyLog, readStore: readStore, writeStore: writeStore, allDrills: allDrills, findDrill: findDrill,
    addCustomDrill: addCustomDrill, addSession: addSession, deleteSession: deleteSession,
    exportLog: exportLog, importLog: importLog, timeline: timeline
  };
  if(typeof module !== "undefined" && module.exports) module.exports = api;
  root.SSH = api;
})(typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : this);
