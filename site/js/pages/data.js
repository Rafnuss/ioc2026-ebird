// Data page: the geeky side. How the checklists were made, the full species table with a
// CSV download, who is counted, and what is in the data file (with credits).
import { clNSpecies, clDate, histRate, isRare } from "../store.js";
import { $, $$, esc, fmt, fmt1, pct, dayLabel, spLink, chips, downloadCsv } from "../util.js";
import { columns, rankBars } from "../charts.js";

export const title = "Data";

const PROTO = { P20: "Incidental", P21: "Stationary", P22: "Traveling", P23: "Area", P33: "Banding", P54: "Nocturnal flight call", P60: "Pelagic", P62: "Historical" };
const METHOD = { ebird_ios: "iPhone app", ebird_android: "Android app", ebird_web: "Website" };
const STATUS = { endemic: "endemic", "near-endemic": "near-endemic", cozumel: "Cozumel" };
const FILTERS = [["all", "All"], ["spec", "Specialities"], ["rare", "eBird rarities"], ["aba", "Lifers for N. America"], ["eu", "Lifers for Europe"]];

// table state (kept while browsing; not in the URL)
const T = { sort: "tax", dir: 1, filter: "all", q: "" };
let lastCtx = null;

export function mount(el, ctx) {
  el.innerHTML = `
  <div class="page-head"><h1>Data</h1></div>
  <div class="block dt-first">
    <div class="block-head"><h2>Checklists</h2></div>
    <div class="dt-tiles"></div>
    <div class="grid g3 dt-charts">
      ${["proto|Protocol", "meth|Submitted with", "party|Party size", "dur|Checklist length", "spp|Species per checklist", "per|Checklists per attendee"]
        .map((s) => { const [k, t] = s.split("|"); return `<div class="card"><h3>${t}</h3><div class="chart" data-c="${k}"></div></div>`; }).join("")}
    </div>
  </div>
  <div class="block">
    <div class="block-head"><h2>All species</h2>
      <div class="ctrl">
        <input class="search" id="dt-q" type="search" placeholder="Search a name or family" aria-label="Search species">
        <button class="chip" id="dt-csv" type="button" title="Download the rows shown as a CSV file">CSV ↓</button>
      </div>
    </div>
    <div class="dt-tbar"><div class="chips" id="dt-filter" role="group" aria-label="Show">${chips("f", FILTERS, T.filter)}</div><span class="muted small" id="dt-count"></span></div>
    <div class="table-wrap dt-table"><table><thead></thead><tbody></tbody></table></div>
  </div>
  <div class="grid g2 block dt-bottom">
    <div class="card"><h3>Who is counted</h3><div id="dt-who"></div></div>
    <div class="card"><h3>The data</h3><div id="dt-data"></div></div>
  </div>`;

  $("#dt-filter", el).addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b) return;
    T.filter = b.dataset.f;
    $$("#dt-filter .chip", el).forEach((c) => c.setAttribute("aria-pressed", String(c === b)));
    drawTable(lastCtx);
  });
  $("#dt-q", el).addEventListener("input", (e) => { T.q = e.target.value; drawTable(lastCtx); });
  $("#dt-csv", el).addEventListener("click", () => csv(lastCtx));
  $(".dt-table thead", el).addEventListener("click", (e) => {
    const b = e.target.closest(".th-sort");
    if (!b) return;
    const col = COLS.find((c) => c.k === b.dataset.k);
    if (T.sort === col.k) T.dir = -T.dir;
    else { T.sort = col.k; T.dir = col.num && col.k !== "tax" && col.k !== "first" ? -1 : 1; }
    drawTable(lastCtx);
  });
}

export function render(ctx) {
  lastCtx = ctx;
  if (ctx.changed === "params" || ctx.changed === "info") return;
  drawTiles(ctx);
  drawCharts(ctx);
  if (["mount", "page", "scope", "theme"].includes(ctx.changed)) {
    drawTable(ctx);
    drawWho(ctx);
    drawData(ctx);
  }
}

// ---- checklist habits ---------------------------------------------------------------------
const cache = new WeakMap();
function stats(ctx) {
  const { D, V } = ctx;
  if (cache.has(V)) return cache.get(V);
  const idx = V.idx, n = idx.length || 1;
  const near = D.meta.venue.near_km;
  // attendees per outing (anonymous lists are not "another attendee")
  const evN = new Map();
  for (const i of idx) {
    if (D.cl.obs[i] === 0) continue;
    let s = evN.get(D.cl.ev[i]);
    if (!s) evN.set(D.cl.ev[i], (s = new Set()));
    s.add(D.cl.obs[i]);
  }
  const cong = new Set(D.congressDays);
  let merlin = 0, noct = 0, hot = 0, app = 0, shared = 0, venue = 0, cdays = 0, insess = 0, sessMin = 0;
  const venueSp = new Set();
  for (const i of idx) {
    merlin += D.cl.merlin[i];
    noct += D.cl.noct[i];
    const loc = D.locs[D.cl.loc[i]];
    hot += loc[3] ? 1 : 0;
    const m = D.methods[D.cl.meth[i]] || "";
    app += m === "ebird_ios" || m === "ebird_android" ? 1 : 0;
    shared += D.cl.obs[i] !== 0 && evN.get(D.cl.ev[i]).size > 1 ? 1 : 0;
    if (loc[5] != null && loc[5] <= near) { venue++; for (let k = D.obs.off[i]; k < D.obs.off[i + 1]; k++) venueSp.add(D.obs.sp[k]); }
    if (cong.has(D.cl.day[i])) { cdays++; if (D.cl.sess[i] > 0) { insess++; sessMin += D.cl.sess[i]; } }
  }
  const s = { n: idx.length, merlin, noct, hot, app, shared, venue, venueSp: venueSp.size, cdays, insess, sessMin, frac: (k) => k / n };
  cache.set(V, s);
  return s;
}

function drawTiles(ctx) {
  const { V } = ctx;
  const s = stats(ctx);
  const tile = (v, l, title) => `<div class="card stat dt-tile"${title ? ` title="${esc(title)}"` : ""}><span class="value num">${v}</span><span class="label">${l}</span></div>`;
  $(".dt-tiles").innerHTML = [
    tile(pct(V.kpi.complete / (s.n || 1)), `complete checklists (${fmt(V.kpi.complete)} of ${fmt(s.n)})`),
    tile(pct(s.frac(s.shared)), "of lists made on an outing with another attendee"),
    tile(pct(s.frac(s.hot)), "of lists at an eBird hotspot"),
    tile(pct(s.frac(s.app)), "of lists entered with the eBird app"),
    tile(pct(s.frac(s.merlin)), "of lists with a Merlin sound ID", "At least one species on the list identified with Merlin Sound ID, as recorded by the app"),
    tile(fmt(s.noct), "nocturnal checklists", "Checklists the observer marked as nocturnal (owling)"),
    tile(fmt(s.venue), `lists within ${fmt1(ctx.D.meta.venue.near_km)} km of the venue · ${fmt(s.venueSp)} species`),
    tile(s.cdays ? pct(s.insess / s.cdays) : "–", `of congress-day lists overlap a talk · ${fmt(s.sessMin / 60)} person-hours`,
      "Share of checklists on congress days whose start and duration overlap the programme's talk blocks; the hours add up the overlapping minutes of every observer"),
  ].join("");
}

function hist(values, bins) {
  return bins.map(([lbl, lo, hi]) => ({ label: lbl, n: values.filter((v) => v >= lo && v < hi).length }));
}

function drawCharts(ctx) {
  const { D, V } = ctx;
  const idx = V.idx;
  const el = (k) => $(`.dt-charts [data-c="${k}"]`);
  const tot = idx.length || 1;
  const share = (d) => `${d.label}: ${fmt(d.n)} checklists (${pct(d.n / tot)})`;
  // every other label when the band is too narrow for the longest one
  const fit = (e, rows) => {
    const band = Math.max(1, ((e.clientWidth || 300) - 46) / rows.length);
    const step = Math.max(...rows.map((r) => r.label.length)) * 7 > band - 4 ? 2 : 1;
    return (lbl, i) => (i % step ? "" : lbl);
  };
  const hcol = (k, rows, title) => columns(el(k), rows, { x: (d) => d.label, y: (d) => d.n, title, height: 180, tickFormat: fit(el(k), rows) });

  const proto = new Map(), meth = new Map();
  for (const i of idx) {
    const p = PROTO[D.protocols[D.cl.proto[i]]] || D.protocols[D.cl.proto[i]];
    proto.set(p, (proto.get(p) || 0) + 1);
    const m = METHOD[D.methods[D.cl.meth[i]]] || D.methods[D.cl.meth[i]] || "Other";
    meth.set(m, (meth.get(m) || 0) + 1);
  }
  const sorted = (m) => [...m].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
  // few categories: horizontal bars, labelled with the share
  const bars = (k, rows) => rankBars(el(k), rows, { label: (d) => d.label, value: (d) => d.n, format: (v) => pct(v / tot), title: share, marginLeft: 92, rowH: 30 });
  bars("proto", sorted(proto));
  bars("meth", sorted(meth));
  hcol("party", hist(idx.map((i) => D.cl.party[i]), [["1", 1, 2], ["2", 2, 3], ["3", 3, 4], ["4", 4, 5], ["5", 5, 6], ["6–9", 6, 10], ["10+", 10, Infinity]]),
    (d) => `Party of ${d.label}: ${fmt(d.n)} checklists`);
  const durs = idx.filter((i) => D.cl.dur[i] > 0).map((i) => D.cl.dur[i]);
  hcol("dur", hist(durs, [["<15′", 0, 15], ["15–30′", 15, 30], ["30–60′", 30, 60], ["1–2 h", 60, 120], ["2–4 h", 120, 240], ["4 h+", 240, Infinity]]),
    (d) => `${d.label.replace("′", " min")}: ${fmt(d.n)} checklists (${pct(d.n / (durs.length || 1))} of those with a duration)`);
  hcol("spp", hist(idx.map(clNSpecies), [["1–4", 1, 5], ["5–9", 5, 10], ["10–19", 10, 20], ["20–29", 20, 30], ["30–49", 30, 50], ["50–79", 50, 80], ["80+", 80, Infinity]]),
    (d) => `${d.label} species: ${fmt(d.n)} checklists`);
  const people = V.observers().filter((x) => x && x.i !== 0).map((x) => x.n);
  hcol("per", hist(people, [["1", 1, 2], ["2–4", 2, 5], ["5–9", 5, 10], ["10–19", 10, 20], ["20–49", 20, 50], ["50+", 50, Infinity]]),
    (d) => `${d.label} checklists: ${fmt(d.n)} attendee${d.n === 1 ? "" : "s"}`);
}

// ---- species table --------------------------------------------------------------------------
const flagsOf = (sp, x, rare) => [
  sp.st ? `<span class="flag end">${STATUS[sp.st] || sp.st}</span>` : "",
  sp.nc ? `<span class="flag" title="Shown but not scored (hidden by eBird or possibly extinct)">not scored</span>` : "",
  rare ? `<span class="flag rare" title="Flagged by eBird on ${x.notable} attendee checklist${x.notable > 1 ? "s" : ""}, and seldom reported on these dates">rarity</span>` : "",
  sp.aba ? `<span class="flag" title="Not found in North America (ABA area)">NA lifer</span>` : "",
  sp.eu ? `<span class="flag" title="Not found in Europe">EU lifer</span>` : "",
].join("");

const COLS = [
  { k: "tax", label: "#", num: true, get: (r) => r.tax },
  { k: "en", label: "Species", get: (r) => r.sp.en },
  { k: "fam", label: "Family", get: (r) => r.sp.fam },
  { k: "n", label: "Checklists", num: true, get: (r) => r.x.n },
  { k: "rate", label: "Rate", num: true, get: (r) => r.x.rate, title: "Share of complete checklists reporting it" },
  { k: "nb", label: "Birders", num: true, get: (r) => r.x.nb },
  { k: "ind", label: "Individuals", num: true, get: (r) => r.x.ind },
  { k: "first", label: "First report", num: true, get: (r) => r.x.first },
  { k: "hist", label: "Earlier years", num: true, get: (r) => r.hist, title: "Share of days with a report on these dates in earlier years" },
  { k: "bits", label: "Rarity", num: true, get: (r) => r.x.bits, title: "Rarity in bits: log2(1 / share of days in earlier years)" },
  { k: "flags", label: "Flags", nosort: true },
];

function tableRows(ctx) {
  const { D, V } = ctx;
  const st = V.species();
  let tax = 0;
  const rows = [];
  st.forEach((x, s) => { if (x) rows.push({ s, x, sp: D.species[s], tax: ++tax, hist: histRate(s, V.scope) }); });
  const q = T.q.trim().toLowerCase();
  const f = T.filter;
  return rows.filter((r) =>
    (f === "all" || (f === "spec" && r.sp.st) || (f === "rare" && isRare(r.s, r.x, V.scope)) || (f === "aba" && r.sp.aba) || (f === "eu" && r.sp.eu)) &&
    (!q || r.sp.en.toLowerCase().includes(q) || r.sp.sci.toLowerCase().includes(q) || r.sp.fam.toLowerCase().includes(q) || r.sp.famSci.toLowerCase().includes(q)));
}

function sortRows(rows) {
  const col = COLS.find((c) => c.k === T.sort) || COLS[0];
  return rows.sort((a, b) => {
    const va = col.get(a), vb = col.get(b);
    if (va == null && vb == null) return a.tax - b.tax;
    if (va == null) return 1;
    if (vb == null) return -1;
    const c = col.num ? va - vb : String(va).localeCompare(String(vb));
    return c * T.dir || a.tax - b.tax;
  });
}

const rate = (r) => (!r ? "0%" : r < 0.001 ? "<0.1%" : pct(r, 1));

function drawTable(ctx) {
  if (!ctx) return;
  const el = $(".dt-table");
  $("thead", el).innerHTML = `<tr>${COLS.map((c) => {
    const sort = c.k === T.sort ? ` aria-sort="${T.dir > 0 ? "ascending" : "descending"}"` : "";
    const inner = c.nosort ? esc(c.label) : `<button class="th-sort" data-k="${c.k}"${c.title ? ` title="${esc(c.title)}"` : ""}>${esc(c.label)}</button>`;
    return `<th class="${c.num ? "n" : ""}"${sort}>${inner}</th>`;
  }).join("")}</tr>`;
  const rows = sortRows(tableRows(ctx));
  $("tbody", el).innerHTML = rows.map((r) => `<tr>
    <td class="n muted">${r.tax}</td>
    <td>${spLink(r.s)}<div class="sci">${esc(r.sp.sci)}</div></td>
    <td class="dt-fam">${esc(r.sp.fam)}</td>
    <td class="n">${fmt(r.x.n)}</td>
    <td class="n">${rate(r.x.rate)}</td>
    <td class="n">${fmt(r.x.nb)}</td>
    <td class="n">${r.x.ind ? fmt(r.x.ind) : "–"}</td>
    <td class="n dt-date">${dayLabel(clDate(r.x.first))}</td>
    <td class="n">${r.hist == null ? "–" : pct(r.hist)}</td>
    <td class="n">${r.x.bits == null ? "–" : fmt1(r.x.bits)}</td>
    <td class="dt-flags">${flagsOf(r.sp, r.x, isRare(r.s, r.x, ctx.scope))}</td>
  </tr>`).join("") || `<tr><td colspan="${COLS.length}" class="muted">No species match.</td></tr>`;
  $("#dt-count").textContent = `${fmt(rows.length)} species`;
}

function csv(ctx) {
  if (!ctx) return;
  const rows = sortRows(tableRows(ctx));
  const r3 = (v) => (v == null ? "" : Math.round(v * 1000) / 1000);
  downloadCsv(`ioc2026-ebird-species-${ctx.scope}.csv`,
    ["taxon_order", "common_name", "scientific_name", "family", "checklists", "reporting_rate", "birders", "individuals", "first_report", "historical_rate", "rarity_bits", "speciality", "ebird_rarity", "lifer_north_america", "lifer_europe", "species_code"],
    rows.map((r) => [r.tax, r.sp.en, r.sp.sci, r.sp.famSci, r.x.n, r3(r.x.rate), r.x.nb, r.x.ind, clDate(r.x.first), r3(r.hist), r3(r.x.bits),
      r.sp.st || "", isRare(r.s, r.x, ctx.scope) ? 1 : 0, r.sp.aba ? 1 : 0, r.sp.eu ? 1 : 0, r.sp.c]));
}

// ---- who is counted ---------------------------------------------------------------------------
function drawWho(ctx) {
  const { D, V } = ctx;
  const st = V.observers();
  const groups = [
    ["Presenters in the programme", (o) => o.s === "programme" && o.p],
    ["Authors in the programme (no talk)", (o) => o.s === "programme" && !o.p],
    ["Checked one by one", (o) => o.s === "review"],
    ["From activity alone", (o) => o.s === "activity"],
  ];
  let tp = 0, ta = 0, tl = 0;
  const rows = groups.map(([label, ok]) => {
    let people = 0, active = 0, lists = 0;
    D.observers.forEach((o, i) => {
      if (i === 0 || !ok(o)) return;
      people++;
      if (st[i]) { active++; lists += st[i].n; }
    });
    tp += people; ta += active; tl += lists;
    return people ? `<tr><td>${label}</td><td class="n">${fmt(people)}</td><td class="n">${fmt(active)}</td><td class="n">${fmt(lists)}</td></tr>` : "";
  }).join("");
  const anon = st[0]?.n || 0;
  const a = D.meta.attendees;
  $("#dt-who").innerHTML = `
    <div class="table-wrap dt-who"><table>
      <thead><tr><th>Group</th><th class="n">People</th><th class="n">In this scope</th><th class="n">Checklists</th></tr></thead>
      <tbody>${rows}
        <tr><td>Anonymous lists kept</td><td class="n">–</td><td class="n">–</td><td class="n">${fmt(anon)}</td></tr>
        <tr class="dt-total"><td>Total</td><td class="n">${fmt(tp)}</td><td class="n">${fmt(ta)}</td><td class="n">${fmt(tl + anon)}</td></tr>
      </tbody></table></div>
    <p class="small muted">${fmt(a.participants)} names in the congress programme and abstract books were compared with every eBird name on checklists in the peninsula; ${fmt(a.programme)} matched. People who came without presenting are only included when checked one by one, so the counts here are a floor, not the full attendance.</p>`;
}

// ---- the data file --------------------------------------------------------------------------
function drawData(ctx) {
  const { D } = ctx;
  const tz = D.meta.event.timezone;
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: tz, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "–");
  const entry = performance.getEntriesByType("resource").find((e) => e.name.includes("data/data.json"));
  const size = entry?.decodedBodySize ? ` (${fmt(entry.decodedBodySize / 1024)} kB)` : "";
  const nSp = new Set(D.obs.sp).size;
  const dl = (v, l) => `<div><dt>${l}</dt><dd class="num">${v}</dd></div>`;
  $("#dt-data").innerHTML = `
    <dl class="dt-dl">
      ${dl(fmt(D.nCl), "checklists")}
      ${dl(fmt(D.obs.sp.length), "observations")}
      ${dl(fmt(nSp), "species")}
      ${dl(fmt(D.observers.length - 1), "attendees")}
      ${dl(fmt(D.locs.length), "locations")}
      ${dl(fmt(D.media.length), "observations with media")}
    </dl>
    <p class="small">Checklists fetched ${esc(when(D.meta.fetched_at))}, page data built ${esc(when(D.meta.generated_at))} (Mérida time). Everything on this site is computed in your browser from one file: <a href="data/data.json" download>data.json</a>${size}.</p>
    <ul class="small dt-credits">
      <li>Checklists: <a href="https://documenter.getpostman.com/view/664302/S1ENwy59" target="_blank" rel="noopener">eBird API 2.0</a>, Cornell Lab of Ornithology.</li>
      <li>Mérida municipality outline: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> (ODbL).</li>
      <li>Bird illustrations: <a href="https://birdalbum.com" target="_blank" rel="noopener">Bird Album</a> / <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener">huashu-bird-sticker</a>, CC BY 4.0 (AI-drawn).</li>
      <li>Phylogeny: <a href="https://github.com/eliotmiller/clootl" target="_blank" rel="noopener">clootl</a>, AvesData synthesis tree v1.7 on the eBird/Clements 2025 taxonomy (McTavish et al. 2025).</li>
      <li>The eBird logo is a trademark of the Cornell Lab of Ornithology; the IOC 2026 logo belongs to the congress organisers.</li>
      <li>Made for fun by attendees; not an official IOC or eBird product.</li>
    </ul>`;
}

// ---- info -------------------------------------------------------------------------------------
export function info({ D }) {
  return `
  <h3>Checklists</h3>
  <p><b>Complete</b>: the observer reported every species they identified, which is what reporting rates rely on. <b>Outing with another attendee</b>: the checklist shares an eBird group (a shared list) with another attendee's list, or the same place, start time and effort. <b>Hotspot</b>: a public eBird location rather than a personal pin. <b>eBird app</b>: submitted from the iPhone or Android app rather than the website.</p>
  <p><b>Merlin sound ID</b>: at least one species was entered from Merlin Sound ID. eBird only knows this when the app recorded it, so lists typed in afterwards never show it. <b>Nocturnal</b>: lists the observer marked as nocturnal (owling, night listening).</p>
  <p><b>Near the venue</b>: lists at a location within ${fmt1(D.meta.venue.near_km)} km of the congress centre. <b>Overlapping a talk</b>: on congress days, a checklist whose start time and duration overlap the programme's talk blocks (plenaries, symposia and oral sessions; breaks, posters and evening events do not count). The person-hours add the overlapping minutes of each observer. Lists without a start time or duration cannot overlap. Nobody is named here, all in good fun.</p>
  <h3>Charts</h3>
  <p>Protocols are eBird's: traveling (moving, with a distance), stationary (one spot) and incidental (birds noted while doing something else; never complete for reporting rates). Checklist length uses the duration entered, so incidental lists are left out. Checklists per attendee leaves out anonymous lists.</p>
  <h3>All species</h3>
  <p>Every species reported in the selected scope, in eBird/Clements taxonomic order. <b>Rate</b>: share of complete checklists that report it. <b>Individuals</b>: the highest count per outing, added up over outings, so a flock on a shared list counts once. <b>Earlier years</b>: share of days on which it was reported on these dates in earlier years (Yucatán state for the congress scope, the whole peninsula for the trip). <b>Rarity</b> in bits is log2(1 / that share): 1 bit for a bird reported every other day, 5 bits for one in 32 days. <b>Rarity flag</b>: eBird flagged it on an attendee checklist in this scope and it was reported on fewer than 1 in 5 of these dates in earlier years (eBird also flags big counts and odd places for common birds). <b>NA / EU lifer</b>: not on the North American (ABA area) or European list. The CSV holds the rows shown.</p>`;
}
