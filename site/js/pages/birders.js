// Birders page: leaderboard (rank by any metric), "find yourself" card, and records.
// Everything is computed in the selected scope. Anonymous lists (observer 0) count for
// checklists and species elsewhere, but are never ranked as a person here.
import { clNSpecies, clBirds, clLoc, clDate, clTime, clHours, clBirdingKm, isProper, counted } from "../store.js";
import { $, esc, fmt, fmt1, dayLabel, checklistUrl, spLink, observerLink, profileUrl, setScope, stickerImg } from "../util.js";
import { spark } from "../charts.js";
import { networkData, drawNetwork, legendHtml, colorBy } from "../network.js";
import { createMap } from "../map.js";

export const title = "Birders";

// the leaderboard measures; the birder card shows one box per measure, with its rank
const RANKS = [
  { k: "species", label: "Species", v: (x) => x.nsp, f: fmt, unit: "species" },
  { k: "checklists", label: "Checklists", v: (x) => x.n, f: fmt, unit: "checklists", tip: "All checklists, complete or not" },
  { k: "complete", label: "Complete lists", v: (x) => x.comp, f: fmt, unit: "complete lists", tip: "Checklists where every species detected was reported" },
  { k: "hours", label: "Hours", v: (x) => x.hours, f: fmt1, unit: "hours" },
  { k: "km", label: "Km", v: (x) => x.km, f: fmt1, unit: "km travelled", tip: "Distance of traveling checklists, by any means, at a birding pace (at most 10 km/h)" },
  { k: "birds", label: "Birds counted", v: (x) => x.birds, f: fmt, unit: "birds counted", tip: "The numbers on all their checklists, added up" },
  { k: "spec", label: "Specialities", v: (x) => x.spec.length, f: fmt, unit: "specialities" },
  { k: "days", label: "Days", v: (x) => x.ndays, f: fmt, unit: "days" },
  { k: "media", label: "Media", v: (x) => x.media, f: fmt, unit: "photos & recordings", tip: "Photos, sound recordings and videos" },
  { k: "mediasp", label: "Species with media", v: (x) => x.mediasp, f: fmt, unit: "species with media", tip: "Species with at least one photo, recording or video" },
];
const rankOf = (k) => RANKS.find((r) => r.k === k) || RANKS[0];

let showAll = false;
let lastCtx = null, lastMe = null, netFocus = null, netOf = null;

function href(params) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== "")).toString();
  return `#/birders${q ? "?" + q : ""}`;
}
const meOf = (ctx) => {
  const v = ctx.params.get("me");
  const i = v == null || v === "" ? null : Number(v);
  return i != null && Number.isInteger(i) && i > 0 && ctx.D.observers[i] ? i : null;
};

// ---- per-scope caches ------------------------------------------------------------------
const cache = new WeakMap();
function prep(ctx) {
  const { D, V } = ctx;
  let c = cache.get(V);
  if (c) return c;
  const obs = V.observers();
  const people = obs.filter((x) => x && x.i !== 0);
  // observers per outing, and per person per day
  const evObs = new Map();
  const dayLists = new Map(); // "o|d" -> {n, sp:Set}
  for (const i of V.idx) {
    const o = D.cl.obs[i], e = D.cl.ev[i];
    if (!evObs.has(e)) evObs.set(e, new Set());
    evObs.get(e).add(o);
    if (o === 0) continue;
    const k = `${o}|${D.cl.day[i]}`;
    let r = dayLists.get(k);
    if (!r) dayLists.set(k, (r = { o, d: D.cl.day[i], n: 0, sp: new Set() }));
    r.n++;
    for (let j = D.obs.off[i]; j < D.obs.off[i + 1]; j++) r.sp.add(D.obs.sp[j]);
  }
  // rank of a value for each measure (ties share a rank), the number ranked and the top value
  const ranks = new Map(RANKS.map((r) => {
    const vals = people.map(r.v).filter((v) => v > 0).sort((a, b) => b - a);
    return [r.k, { n: vals.length, top: vals[0] || 0, of: (v) => (v > 0 ? vals.findIndex((w) => w <= v) + 1 : null) }];
  }));
  c = { people, evObs, dayLists: [...dayLists.values()], ranks };
  c.records = records(ctx, c);
  cache.set(V, c);
  return c;
}

// ---- mount / render --------------------------------------------------------------------
export function mount(el) {
  el.innerHTML = `
  <div class="bd-top">
    <div class="card bd-board">
      <div class="bd-card-head"><h3>Leaderboard</h3></div>
      <div class="chips bd-ranks" role="group" aria-label="Rank by"></div>
      <ol class="lb bd-lb"></ol>
      <button class="chip bd-more" type="button" hidden></button>
    </div>
    <div class="card bd-find">
      <div class="bd-card-head"><h3>Find yourself</h3></div>
      <div class="bd-search">
        <div class="bd-qwrap">
          <input class="search" id="bd-q" type="search" placeholder="Type part of your name" autocomplete="off" spellcheck="false"
            role="combobox" aria-expanded="false" aria-controls="bd-sugg" aria-autocomplete="list" aria-label="Find a birder by name">
          <ul class="bd-sugg" id="bd-sugg" role="listbox" aria-label="Matching birders" hidden></ul>
        </div>
        <button class="chip" id="bd-random" type="button" title="Show a random attendee">Surprise me</button>
      </div>
      <div id="bd-me"></div>
    </div>
  </div>
  <div class="block bd-mapblock">
    <div class="block-head"><h2 id="bd-map-title">Where they birded</h2><span class="muted small" id="bd-map-note"></span></div>
    <div class="card bd-mapcard">
      <div class="bd-map"></div>
      <div class="map-legend" id="bd-legend"></div>
      <p class="bd-map-empty muted small" hidden></p>
    </div>
  </div>
  <div class="block">
    <div class="block-head"><h2>Records</h2></div>
    <div class="records bd-records"></div>
  </div>
  <div class="block">
    <div class="block-head"><h2>Who birded with whom</h2></div>
    <div class="card bd-netcard">
      <p class="small muted bd-net-note"></p>
      <div class="bd-net"></div>
    </div>
  </div>`;

  $(".bd-ranks", el).addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b || !lastCtx) return;
    showAll = false;
    lastCtx.go("birders", clean({ rank: b.dataset.rank, me: lastCtx.params.get("me") }));
  });
  $(".bd-more", el).addEventListener("click", () => { showAll = !showAll; if (lastCtx) drawBoard(lastCtx); });
  // name search: accent- and case-insensitive, any part of the name, suggestions as a list
  const q = $("#bd-q", el), sugg = $("#bd-sugg", el);
  let hits = [], active = -1;
  const showSugg = (on) => { sugg.hidden = !on; q.setAttribute("aria-expanded", String(on)); };
  const choose = (i) => {
    if (!lastCtx || !(i > 0)) return;
    showSugg(false);
    q.value = lastCtx.D.observers[i].n;
    lastCtx.go("birders", clean({ rank: lastCtx.params.get("rank"), me: i }));
  };
  const mark = (k) => {
    active = k;
    [...sugg.children].forEach((li, j) => li.setAttribute("aria-selected", String(j === k)));
    if (k >= 0) { q.setAttribute("aria-activedescendant", `bd-s${k}`); sugg.children[k]?.scrollIntoView({ block: "nearest" }); }
    else q.removeAttribute("aria-activedescendant");
  };
  const suggest = () => {
    if (!lastCtx) return;
    hits = findBirders(lastCtx, q.value);
    if (!q.value.trim()) { showSugg(false); return; }
    const obs = lastCtx.V.observers();
    sugg.innerHTML = hits.length ? hits.map((i, k) => {
      const x = obs[i];
      return `<li id="bd-s${k}" role="option" aria-selected="false" data-i="${i}">
        <span class="nm">${hl(lastCtx.D.observers[i].n, q.value)}</span>
        <span class="small muted">${x ? `${fmt(x.nsp)} species` : "not in this scope"}</span></li>`;
    }).join("") : `<li class="bd-sugg-none small muted">No attendee matches “${esc(q.value.trim())}”.</li>`;
    mark(hits.length ? 0 : -1);
    showSugg(true);
  };
  q.addEventListener("input", suggest);
  q.addEventListener("focus", () => { if (q.value.trim() && !sugg.children.length) suggest(); else if (q.value.trim() && hits.length) showSugg(true); });
  q.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (sugg.hidden) suggest();
      if (!hits.length) return;
      e.preventDefault();
      mark((active + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (sugg.hidden) suggest();
      if (hits.length) choose(hits[Math.max(0, active)]);
    } else if (e.key === "Escape") {
      if (!sugg.hidden) { e.preventDefault(); showSugg(false); }
    }
  });
  // mousedown, not click: picking must happen before the input's blur hides the list
  sugg.addEventListener("mousedown", (e) => {
    const li = e.target.closest("li[data-i]");
    if (!li) return;
    e.preventDefault();
    choose(Number(li.dataset.i));
  });
  sugg.addEventListener("mousemove", (e) => {
    const li = e.target.closest("li[data-i]");
    if (li) mark([...sugg.children].indexOf(li));
  });
  q.addEventListener("blur", () => setTimeout(() => showSugg(false), 120));
  // the search field's clear button also closes the card
  q.addEventListener("search", () => {
    if (!q.value && lastCtx?.params.get("me")) lastCtx.go("birders", clean({ rank: lastCtx.params.get("rank") }));
  });
  el.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if (b && !e.target.closest("a[target]")) { e.preventDefault(); choose(Number(b.dataset.pick)); }
    const rb = e.target.closest("#bd-me [data-rank]");
    if (rb && lastCtx) { showAll = false; lastCtx.go("birders", clean({ rank: rb.dataset.rank, me: lastCtx.params.get("me") })); }
    const s = e.target.closest("[data-scope-to]");
    if (s) setScope(s.dataset.scopeTo);
  });
  $("#bd-random", el).addEventListener("click", () => {
    if (!lastCtx) return;
    const { people } = prep(lastCtx);
    const x = people[Math.floor(Math.random() * people.length)];
    if (x) lastCtx.go("birders", clean({ rank: lastCtx.params.get("rank"), me: x.i }));
  });
}
const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ""));

// ---- name search ------------------------------------------------------------------------
const fold = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// birders whose name contains every typed word; names starting with the query first, then
// those active in this scope, then by species
function findBirders(ctx, text, max = 8) {
  const words = fold(text).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const obs = ctx.V.observers();
  const out = [];
  ctx.D.observers.forEach((o, i) => {
    if (i === 0) return;
    const n = fold(o.n);
    if (!words.every((w) => n.includes(w))) return;
    const start = n.startsWith(words[0]) || n.includes(" " + words[0]) ? 0 : 1;
    out.push({ i, start, nsp: obs[i]?.nsp ?? -1 });
  });
  return out.sort((a, b) => a.start - b.start || (b.nsp >= 0) - (a.nsp >= 0) || b.nsp - a.nsp).slice(0, max).map((d) => d.i);
}
// highlight the typed words in a name (accent-insensitive)
function hl(name, text) {
  const words = fold(text).trim().split(/\s+/).filter(Boolean);
  const f = fold(name), on = new Array(name.length).fill(false);
  // fold() keeps one character per character for Latin names (it only drops combining marks
  // that NFD added), so positions line up after re-composing
  if (f.length === name.length) for (const w of words) { let k = f.indexOf(w); while (k >= 0) { for (let j = k; j < k + w.length; j++) on[j] = true; k = f.indexOf(w, k + 1); } }
  let html = "", open = false;
  [...name].forEach((ch, j) => {
    if (on[j] !== open) { html += on[j] ? "<mark>" : "</mark>"; open = on[j]; }
    html += esc(ch);
  });
  return html + (open ? "</mark>" : "");
}

export function render(ctx) {
  lastCtx = ctx;
  const el = $("#page-birders");
  if (["mount", "page", "params", "scope"].includes(ctx.changed)) {
    const r = rankOf(ctx.params.get("rank"));
    $(".bd-ranks", el).innerHTML = RANKS.map((x) =>
      `<button class="chip" data-rank="${x.k}" aria-pressed="${x.k === r.k}"${x.tip ? ` title="${esc(x.tip)}"` : ""}>${esc(x.label)}</button>`).join("");
    drawBoard(ctx);
    drawRecords(ctx);
  }
  drawNet(ctx);
  drawMe(ctx);
  drawMap(ctx);
  // a birder picked while the card is off screen (one column on a phone, or far down the
  // leaderboard): bring the card into view
  const me = meOf(ctx);
  if (ctx.changed === "params" && me != null && me !== lastMe) {
    const card = $(".bd-find", el), r = card.getBoundingClientRect();
    if (r.top < 0 || r.top > innerHeight - 120) card.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  lastMe = me;
}

// ---- leaderboard ------------------------------------------------------------------------
function drawBoard(ctx) {
  const el = $("#page-birders");
  const r = rankOf(ctx.params.get("rank"));
  const me = meOf(ctx);
  const { people } = prep(ctx);
  const rows = people.map((x) => ({ x, v: r.v(x) })).filter((d) => d.v > 0)
    .sort((a, b) => b.v - a.v || b.x.nsp - a.x.nsp || ctx.D.observers[a.x.i].n.localeCompare(ctx.D.observers[b.x.i].n));
  let prev = null, rk = 0;
  rows.forEach((d, k) => { if (d.v !== prev) rk = k + 1; d.rk = rk; prev = d.v; });
  const max = rows[0]?.v || 1;
  const shown = showAll ? rows : rows.slice(0, 25);
  // keep the selected birder visible even outside the top 25
  if (!showAll && me != null && !shown.some((d) => d.x.i === me)) {
    const d = rows.find((d) => d.x.i === me);
    if (d) shown.push({ ...d, gap: true });
  }
  $(".bd-lb", el).innerHTML = shown.length ? shown.map((d) => {
    const ob = ctx.D.observers[d.x.i];
    return `<li class="pick${d.x.i === me ? " me" : ""}${d.gap ? " gap" : ""}" data-pick="${d.x.i}" title="Show ${esc(ob.n)}'s card">
      <span class="rk">${d.rk}</span>
      <span class="who"><a class="nm" href="${href({ rank: r.k, me: d.x.i })}">${esc(ob.n)}</a>${ob.p ? `<span class="pres" title="Presented at the congress">talk</span>` : ""}</span>
      <span class="barcell" aria-hidden="true"><i style="width:${(100 * d.v) / max}%"></i></span>
      <span class="val num" title="${esc(r.f(d.v))} ${esc(r.unit)}">${r.f(d.v)}</span>
    </li>`;
  }).join("") : `<li class="muted small bd-none">Nobody has ${esc(r.unit)} in this scope.</li>`;
  const more = $(".bd-more", el);
  more.hidden = rows.length <= 25;
  more.textContent = showAll ? "Show the top 25" : `Show all ${fmt(rows.length)}`;
}

// ---- personal card ----------------------------------------------------------------------
function drawMe(ctx) {
  const el = $("#bd-me");
  const { D, V } = ctx;
  const me = meOf(ctx);
  const q = $("#bd-q");
  if (me == null) {
    if (document.activeElement !== q) q.value = "";
    const { people } = prep(ctx);
    el.innerHTML = `<p class="muted small bd-hint">Type a few letters of your name as it appears on eBird (accents optional), or click any name on the page. ${fmt(people.length)} attendees have checklists in this scope.</p>`;
    return;
  }
  const ob = D.observers[me];
  if (document.activeElement !== q) q.value = ob.n;
  const x = V.observers()[me];
  const url = profileUrl(ob.h);
  const head = `<div class="me-name">${esc(ob.n)}${ob.p ? `<span class="badge">Presenter</span>` : ""}${url ? `<a class="small bd-prof" href="${url}" target="_blank" rel="noopener">eBird profile ↗</a>` : ""}</div>`;
  const ml = x ? macaulayUrl(ob, V) : null;
  if (!x) {
    const other = ctx.scope === "congress" ? "trip" : "congress";
    el.innerHTML = `${head}<p class="muted small bd-hint">No checklists in this scope.</p>
      <button class="chip" type="button" data-scope-to="${other}">Show ${other === "trip" ? "the whole trip" : "the congress days"}</button>`;
    return;
  }
  const c = prep(ctx);
  // this birder's checklists: best complete list, first, last, per day, mates
  let best = null;
  const perDay = new Map();
  for (const i of V.idx) {
    if (D.cl.obs[i] !== me) continue;
    if (isProper(i) && (best == null || clNSpecies(i) > clNSpecies(best))) best = i;
    const d = D.cl.day[i];
    perDay.set(d, (perDay.get(d) || 0) + 1);
  }
  const mates = new Map();
  for (const e of x.events) for (const o of c.evObs.get(e) || []) if (o !== me && o !== 0) mates.set(o, (mates.get(o) || 0) + 1);
  const topMates = [...mates].sort((a, b) => b[1] - a[1] || D.observers[a[0]].n.localeCompare(D.observers[b[0]].n)).slice(0, 8);
  const specAll = D.specialties.filter(counted);
  const got = new Set(x.spec);
  const listLine = (i, lbl) => `<li><span class="lbl">${lbl}</span> <a href="${checklistUrl(D.cl.sub[i])}" target="_blank" rel="noopener">${dayLabel(clDate(i))}${clTime(i) ? ` ${clTime(i)}` : ""}</a> · ${esc(clLoc(i)[0])} · ${clNSpecies(i)} species</li>`;
  const rk = rankOf(ctx.params.get("rank")).k;
  const box = (r) => {
    const v = r.v(x), R = c.ranks.get(r.k), at = R.of(v);
    const val = r.k === "spec" ? `${got.size}<small>/${specAll.length}</small>` : r.f(v);
    return `<button type="button" class="stat me-box" data-rank="${r.k}" aria-pressed="${r.k === rk}" title="Rank the leaderboard by ${esc(r.label.toLowerCase())}">
      <span class="value num">${val}</span><span class="label">${esc(r.unit)}</span>
      <span class="me-rank">${at ? `<b>#${at}</b> of ${fmt(R.n)}` : "not ranked"} · top ${r.f(R.top)}</span></button>`;
  };
  el.innerHTML = `${head}
    ${ml ? `<a class="chip bd-ml" href="${ml}" target="_blank" rel="noopener">Best photos & sounds of the trip on Macaulay Library ↗</a>` : ""}
    <div class="me-grid">${RANKS.map(box).join("")}</div>
    <div class="lbl bd-lbl">Specialities</div>
    <div class="me-spec">${specAll.map((s) => `<span class="${got.has(s) ? "got" : ""}">${spLink(s)}</span>`).join("")}</div>
    <div class="lbl bd-lbl">Checklists per day</div>
    <div class="chart bd-spark"></div>
    <ul class="bd-facts">
      ${best != null ? listLine(best, "Best list") : ""}
      ${listLine(x.first, "First")}
      ${x.last !== x.first ? listLine(x.last, "Last") : ""}
      ${x.merlin ? `<li><span class="lbl">Merlin</span> used on ${fmt(x.merlin)} list${x.merlin > 1 ? "s" : ""}</li>` : ""}
    </ul>
    ${topMates.length ? `<div class="lbl bd-lbl">Birded most with</div>
    <ul class="bd-mates">${topMates.map(([o, k]) => `<li><a href="${href({ rank: rk, me: o })}">${esc(D.observers[o].n)}</a> <span class="muted small">${k} outing${k > 1 ? "s" : ""}</span></li>`).join("")}</ul>` : ""}
    <details class="bd-sp"${x.nsp ? "" : " hidden"}><summary>All ${fmt(x.nsp)} species</summary>
      <ol class="bd-splist">${[...x.species].sort((a, b) => a - b).map((s) => `<li>${spLink(s)}</li>`).join("")}</ol>
    </details>`;
  const cong = new Set(D.congressDays);
  spark($(".bd-spark", el), V.days.map((d) => ({
    key: d, n: perDay.get(d) || 0, on: V.scope === "congress" || cong.has(d),
    title: `${dayLabel(D.days[d])}: ${perDay.get(d) || 0} checklist${perDay.get(d) === 1 ? "" : "s"}`,
  })), { height: 56 });
}

// Macaulay Library: this birder's media in the scope's months, best rated first. The
// profile handle is the base64 of eBird's user number.
function macaulayUrl(ob, V) {
  if (!ob.h) return null;
  let id;
  try { id = atob(ob.h); } catch { return null; }
  if (!/^\d+$/.test(id)) return null;
  const a = ctxDay(V, 0), b = ctxDay(V, V.days.length - 1);
  return `https://media.ebird.org/catalog?userId=USER${id}&regionCode=MX&beginYear=${a[0]}&beginMonth=${a[1]}&endYear=${b[0]}&endMonth=${b[1]}&sort=rating_rank_desc`;
}
const ctxDay = (V, k) => lastCtx.D.days[V.days[k]].split("-").map(Number);

// ---- records ----------------------------------------------------------------------------
// each record has a mascot (a sticker of a local bird that fits the record)
const MASCOT = {
  birds: "grtgra",      // Great-tailed Grackle: the flocks
  party: "socfly1",     // Social Flycatcher
  daylists: "cinhum1",  // Cinnamon Hummingbird: never stops
  dayspecies: "ocetur1",// Ocellated Turkey: a big day
  days: "magfri",       // Magnificent Frigatebird: weeks on the wing
  media: "kebtou1",     // Keel-billed Toucan: everybody's photo
};

function records(ctx, c) {
  const { D, V } = ctx;
  const people = V.idx.filter((i) => D.cl.obs[i] !== 0);
  // best checklist by a score; ties keep the earliest list
  const top = (list, score) => {
    let b = null, bv = -Infinity;
    for (const i of list) { const v = score(i); if (v != null && v > bv) { bv = v; b = i; } }
    return b == null ? null : { i: b, v: bv };
  };
  const out = [];
  const add = (r) => { if (r) out.push(r); };
  const cl = (key, ttl, r, val, unit) => r && add({ key, ttl, i: r.i, o: D.cl.obs[r.i], val: val(r.v), unit });

  // per person per day
  const dl = c.dayLists;
  const topDay = (score) => dl.reduce((b, r) => (b == null || score(r) > score(b) ? r : b), null);
  const ds = topDay((r) => r.sp.size);
  if (ds) add({ key: "dayspecies", ttl: "Big day", o: ds.o, val: fmt(ds.sp.size), unit: "species in a day", day: ds.d, ties: dl.filter((r) => r.sp.size === ds.sp.size).length - 1 });
  const dn = topDay((r) => r.n);
  if (dn) add({ key: "daylists", ttl: "Most lists in a day", o: dn.o, val: fmt(dn.n), unit: "checklists", day: dn.d, ties: dl.filter((r) => r.n === dn.n).length - 1 });

  // per person
  const topP = (score, ok = () => true) => {
    const rows = c.people.filter(ok);
    if (!rows.length) return null;
    const b = rows.reduce((b, x) => (score(x) > score(b) ? x : b));
    return score(b) > 0 ? { x: b, ties: rows.filter((x) => score(x) === score(b)).length - 1 } : null;
  };
  const dd = topP((x) => x.ndays);
  if (dd) add({ key: "days", ttl: "Most days in the field", o: dd.x.i, val: fmt(dd.x.ndays), unit: "days", ties: dd.ties });
  const md = topP((x) => x.media);
  if (md) add({ key: "media", ttl: "Most media", o: md.x.i, val: fmt(md.x.media), unit: "photos & recordings", ties: md.ties });

  // per checklist
  cl("birds", "Most birds counted", top(people, (i) => clBirds(i) || null), fmt, "birds");
  cl("party", "Biggest party", top(people, (i) => D.cl.party[i]), fmt, "observers");

  // checklist records: how many other attendees were on the same outing
  for (const r of out) if (r.i != null) r.with = [...(c.evObs.get(D.cl.ev[r.i]) || [])].filter((o) => o !== 0 && o !== r.o).length;
  return out;
}

function drawRecords(ctx) {
  const { D } = ctx;
  const { records: rs } = prep(ctx);
  const el = $(".bd-records");
  if (!rs.length) { el.innerHTML = `<p class="muted small">No checklists in this scope.</p>`; return; }
  el.innerHTML = rs.map((r) => {
    const extra = r.with ? ` <span class="muted">with ${r.with} other${r.with > 1 ? "s" : ""}</span>` : r.ties ? ` <span class="muted">and ${r.ties} tied</span>` : "";
    let where = "";
    if (r.i != null) {
      where = `${esc(clLoc(r.i)[0])} · <a href="${checklistUrl(D.cl.sub[r.i])}" target="_blank" rel="noopener">${dayLabel(clDate(r.i))}${clTime(r.i) && r.key !== "early" && r.key !== "late" && r.key !== "first" ? ` ${clTime(r.i)}` : ""} ↗</a>`;
      if (["long", "km", "birds"].includes(r.key)) where += ` · ${clNSpecies(r.i)} species`;
    } else if (r.day != null) {
      where = dayLabel(D.days[r.day]);
    }
    const m = D.spByCode.get(MASCOT[r.key]);
    return `<div class="record${m != null && D.species[m].img ? " has-img" : ""}">
      ${m != null && D.species[m].img ? `<div class="rec-img" title="${esc(D.species[m].en)}">${stickerImg(m, "sticker")}</div>` : ""}
      <div class="ttl">${esc(r.ttl)}</div>
      <div class="val num">${r.val}${r.unit ? `<small> ${esc(r.unit)}</small>` : ""}</div>
      <div class="who">${observerLink(r.o)}${extra}</div>
      ${where ? `<div class="where">${where}</div>` : ""}
    </div>`;
  }).join("");
}

// ---- map of the selected birder's locations ------------------------------------------------
// one bubble per location, sized and coloured by the leaderboard's measure, counted on
// this birder's checklists there
let bmap = null, bmapFit = null;
function locValues(ctx, me, k) {
  const { D, V } = ctx;
  const out = new Map(), sets = new Map();
  const add = (l, v) => out.set(l, (out.get(l) || 0) + v);
  const addSet = (l, x) => { let s = sets.get(l); if (!s) sets.set(l, (s = new Set())); s.add(x); };
  const spec = new Set(D.specialties.filter(counted));
  for (const i of V.idx) {
    if (D.cl.obs[i] !== me) continue;
    const l = D.cl.loc[i];
    if (k === "checklists") add(l, 1);
    else if (k === "complete") add(l, D.cl.comp[i] ? 1 : 0);
    else if (k === "hours") add(l, clHours(i));
    else if (k === "km") add(l, clBirdingKm(i));
    else if (k === "birds") add(l, clBirds(i));
    else if (k === "days") addSet(l, D.cl.day[i]);
    else {
      if (!sets.has(l)) sets.set(l, new Set());
      for (let j = D.obs.off[i]; j < D.obs.off[i + 1]; j++) {
        const s = D.obs.sp[j], md = D.mediaByObs.get(j), nm = md ? md[0] + md[1] + md[2] : 0;
        if (k === "species") addSet(l, s);
        else if (k === "spec") { if (spec.has(s)) addSet(l, s); }
        else if (k === "media") add(l, nm);
        else if (k === "mediasp") { if (nm > 0) addSet(l, s); }
      }
    }
  }
  for (const [l, set] of sets) if (set.size || !out.has(l)) out.set(l, Math.max(out.get(l) || 0, set.size));
  return out;
}

function drawMap(ctx) {
  const { D, V } = ctx;
  const me = meOf(ctx), r = rankOf(ctx.params.get("rank"));
  const block = $(".bd-mapblock");
  const mine = me == null ? [] : V.idx.filter((i) => D.cl.obs[i] === me);
  block.hidden = me == null;
  if (me == null) return;
  $("#bd-map-title").textContent = `Where ${D.observers[me].n} birded`;
  const vals = locValues(ctx, me, r.k);
  const rows = [...vals].map(([l, v]) => ({ l, v, lat: D.locs[l][1], lng: D.locs[l][2] }));
  const shown = rows.filter((x) => x.v > 0);
  const nLoc = new Set(mine.map((i) => D.cl.loc[i])).size;
  $("#bd-map-note").textContent = mine.length
    ? `${fmt(nLoc)} location${nLoc > 1 ? "s" : ""}${shown.length < nLoc ? `, ${fmt(shown.length)} with ${r.unit}` : ""} · bubbles by ${r.label.toLowerCase()}`
    : "";
  const empty = $(".bd-map-empty");
  empty.hidden = mine.length > 0;
  if (!mine.length) empty.textContent = "No checklists in this scope.";
  if (!bmap) bmap = createMap($(".bd-map"), { venue: D.meta.venue, popup: (l) => mapPopup(lastCtx, l) });
  bmap.syncTheme();
  if (["mount", "page", "resize"].includes(ctx.changed)) bmap.resize();
  bmap.update(rows);
  const max = Math.max(0, ...shown.map((x) => x.v)), min = Math.min(...shown.map((x) => x.v));
  $("#bd-legend").innerHTML = shown.length ? `
    <span class="lg-title">${esc(r.label)} per location</span>
    <span class="ramp"><i></i></span>
    <span class="ramp-lbl"><span>${r.f(min)}</span><span>${r.f(max)}</span></span>
    <span><i class="venue"></i>Congress venue</span>` : `<span class="lg-title">No ${esc(r.unit)} here</span>`;
  // frame this birder's places when the birder or the scope changes
  const key = `${me}|${ctx.scope}`;
  if (bmapFit !== key) { bmap.fit(ctx.scope, rows); bmapFit = key; }
}

function mapPopup(ctx, l) {
  const { D, V } = ctx;
  const me = meOf(ctx);
  const idx = V.idx.filter((i) => D.cl.obs[i] === me && D.cl.loc[i] === l)
    .sort((a, b) => D.cl.day[a] - D.cl.day[b] || D.cl.t[a] - D.cl.t[b]);
  const sp = new Set();
  for (const i of idx) for (let j = D.obs.off[i]; j < D.obs.off[i + 1]; j++) sp.add(D.obs.sp[j]);
  const r = rankOf(ctx.params.get("rank")), v = locValues(ctx, me, r.k).get(l) || 0;
  const hs = D.locs[l][6] ? `<a class="pop-eb" href="https://ebird.org/hotspot/${D.locs[l][6]}" target="_blank" rel="noopener">Open on eBird ↗</a>` : "";
  return `<div class="pop"><h4>${esc(D.locs[l][0])}</h4>${hs}
    <div class="row"><b>${r.f(v)}</b> ${esc(r.unit)} · ${fmt(idx.length)} checklist${idx.length > 1 ? "s" : ""} · ${fmt(sp.size)} species</div>
    ${idx.slice(0, 8).map((i) => `<div class="row"><a href="${checklistUrl(D.cl.sub[i])}" target="_blank" rel="noopener">${dayLabel(D.days[D.cl.day[i]], false)}${clTime(i) ? " " + clTime(i) : ""}</a> · <b>${clNSpecies(i)}</b> spp</div>`).join("")}
    ${idx.length > 8 ? `<div class="row">+${fmt(idx.length - 8)} more</div>` : ""}</div>`;
}

// ---- network of shared outings ------------------------------------------------------------
function drawNet(ctx) {
  const c = prep(ctx);
  // draw once per scope (and when the page is shown, so the box has its width)
  if (netOf !== c || ctx.changed === "page" || ctx.changed === "mount") {
    if (!c.net) c.net = networkData(c.evObs, ctx.V.observers(), ctx.D.observers);
    const note = $(".bd-net-note");
    note.innerHTML = legendHtml(c.net);
    note.onclick = (e) => {
      const b = e.target.closest("[data-by]");
      if (!b) return;
      colorBy(b.dataset.by);
      note.innerHTML = legendHtml(c.net);
    };
    netFocus = drawNetwork($(".bd-net"), c.net, (i) => lastCtx?.go("birders", clean({ rank: lastCtx.params.get("rank"), me: i })));
    netOf = c;
  }
  netFocus?.(meOf(ctx));
}

// ---- info ---------------------------------------------------------------------------------
export function info() {
  return `
  <h3>Leaderboard</h3>
  <p>Every attendee with at least one checklist in the selected scope, ranked by the chosen measure. Ties share a rank. <b>Species</b>: distinct species on their checklists (shared copies of a group's list count for each member). <b>Hours</b>: the duration entered on each checklist, summed (incidental lists have none). <b>Checklists</b>: all their checklists; <b>Complete lists</b>: only those where every species detected was reported. <b>Km</b>: distance entered on traveling checklists, on foot or otherwise, only when the pace is at most 10 km/h, so drives are left out. <b>Birds counted</b>: the numbers on their checklists added up (species marked "X" add nothing). <b>Specialities</b>: Yucatán Peninsula endemics, Cozumel endemics and near-endemics seen; the ones eBird hides or that may be extinct are shown but not scored. <b>Days</b>: days with at least one checklist. <b>Media</b>: photos, sound recordings and videos attached to their observations; <b>Species with media</b>: species with at least one of them. Click a row to open that birder's card.</p>
  <p>"Anonymous eBirder" lists (people who hide their name on eBird) are kept for the totals elsewhere, but they are many people under one name, so they never appear on the leaderboard or in the records.</p>
  <h3>Find yourself</h3>
  <p>Type your name as eBird shows it. The card counts only checklists in the selected scope; switch scope to see the whole trip. "Birded most with" counts outings shared with other attendees (an eBird shared list, or the same place, start time and effort). The best list is the complete checklist with the most species. Each box gives the birder's rank for that measure among attendees, and the top value; click a box to rank the leaderboard by it. The Macaulay Library link opens their photos and recordings from Mexico in the months of the scope, best rated first (only for birders whose eBird profile is known).</p>
  <h3>Where they birded</h3>
  <p>The map shows the selected birder's locations in the scope, one bubble per place, sized and coloured by the measure chosen above the leaderboard (species seen there, checklists, hours, media…). Click a bubble for that birder's checklists at the place.</p>
  <h3>Who birded with whom</h3>
  <p>Each circle is an attendee who shared at least one outing with another attendee (an eBird shared checklist, or the same place, start time and effort); its area follows their number of checklists. A line joins two attendees who birded together, thicker for more shared outings. Colours are birding groups, found from the network itself (people who mostly birded with each other); grey circles belong to small groups. Hover a circle to see who they birded with, click it to open their card, drag a circle to move it or the background to pan. Pinch, or hold ctrl/⌘ while scrolling, to zoom (or use the + and − buttons); more names appear as you zoom in.</p>
  <h3>Records</h3>
  <p>Most species in one list uses complete stationary, traveling or area checklists. The longest checklist and the longest distance use the same kind of list with at least 20 species, so a list left running all day for one bird does not win; the distance counts traveling lists, on foot or not, at a birding pace (at most 10 km/h). Birds counted adds the numbers on one checklist (species marked "X" add nothing). The early bird is the earliest start from 04:00; the night owl the latest start, where lists started after midnight but before 04:00 count as late. "With N others" means other attendees shared that outing, so they hold the record too; "and N tied" means others reached the same value.</p>`;
}
