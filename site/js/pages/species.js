// Species page: a ranking you can re-rank and filter (main figure), a sticky species card
// that every species name on the page opens, the endemics, the twitches and a phylogeny.
// The selection lives in the URL: #/species?sp=<code>&rank=<key>&filter=<key>.
import { D, histRate, rarityBits, clTime, clDate, isRare as rare } from "../store.js";
import { $, $$, esc, fmt, fmt1, pct, dayLabel, checklistUrl, speciesUrl, stickerImg, stickerCredit, spLink, observerLink } from "../util.js";
import { Plot, theme, base, draw, empty, tipStyle, rankBars, spark } from "../charts.js";
import { drawTree } from "../tree.js";

export const title = "Species";

const rateFmt = (v) => (v == null ? "–" : pct(v, v > 0 && v < 0.1 ? 1 : 0));
const scoreFmt = (v) => (v == null ? "–" : v < 10 ? fmt1(v) : fmt(v));
const RANKS = {
  checklists: { label: "Checklists", get: (x) => x.n, f: fmt, unit: "checklists" },
  rate: { label: "Reporting rate", get: (x) => x.rate, f: rateFmt, unit: "of complete checklists" },
  birders: { label: "Birders", get: (x) => x.nb, f: fmt, unit: "birders" },
  individuals: { label: "Individuals", get: (x) => x.ind, f: fmt, unit: "individuals" },
  twitch: { label: "Twitch score", get: (x) => x.twitch, f: scoreFmt, unit: "twitch score" },
  rarity: { label: "Rarity", get: (x) => x.bits, f: (v) => (v == null ? "–" : `${fmt1(v)} bits`), unit: "" },
  media: { label: "Media", get: (x) => x.media, f: fmt, unit: "photos, audio and video" },
};
const FILTERS = {
  all: { label: "All", ok: () => true },
  spec: { label: "Specialities", ok: (s) => !!D.species[s].st },
  rare: { label: "eBird rarities", ok: (s, x) => isRare(s, x) },
  aba: { label: "Lifers for N. America", ok: (s) => !!D.species[s].aba },
  eu: { label: "Lifers for Europe", ok: (s) => !!D.species[s].eu },
};
const STATUS = { endemic: ["Endemic", "endemic"], "near-endemic": ["Near-endemic", "endemic"], cozumel: ["Cozumel endemic", "cozumel"] };
const TOP = 30, TWITCH_LABELS = 12, TWITCH_KM = 3;

// eBird rarity, in the current scope (shared rule in store.js)
const isRare = (s, x) => rare(s, x, C?.scope);

const st = { rank: "checklists", filter: "all", q: "", showAll: false, sel: null, explicit: false, scrollCard: false, moreOpen: false };
let C = null, root = null, tree = null, lastKey = "";

const narrow = () => window.matchMedia("(max-width: 999px)").matches;
const nDays = (scope) => (scope === "congress" ? D.meta.base_days["MX-YUC"] : D.meta.base_days.peninsula) || 1;
const years = () => { const y = D.meta.base_years || []; return y.length ? `${y[0]}–${y[y.length - 1]}` : "earlier years"; };
const regionOf = (scope) => (scope === "congress" ? "Yucatán state" : "the peninsula");

function hav(a1, o1, a2, o2) {
  const r = Math.PI / 180, dA = (a2 - a1) * r, dO = (o2 - o1) * r;
  const h = Math.sin(dA / 2) ** 2 + Math.cos(a1 * r) * Math.cos(a2 * r) * Math.sin(dO / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

// ---- selection -----------------------------------------------------------------------
function params(extra = {}) {
  const p = { rank: st.rank, filter: st.filter };
  if (st.explicit) p.sp = D.species[st.sel].c;
  return { ...p, ...extra };
}
function select(s) {
  st.scrollCard = narrow();
  if (st.explicit && s === st.sel) { scrollToCard(); return; }   // same species: no URL change
  C.go("species", params({ sp: D.species[s].c }));
}

// ---- ranking -------------------------------------------------------------------------
function rows(V) {
  const R = RANKS[st.rank], F = FILTERS[st.filter];
  const q = st.q.trim().toLowerCase();
  const out = [];
  for (const x of V.species()) {
    if (!x || R.get(x) == null || !F.ok(x.i, x)) continue;
    if (q) {
      const sp = D.species[x.i];
      if (!sp.en.toLowerCase().includes(q) && !sp.sci.toLowerCase().includes(q)) continue;
    }
    out.push(x);
  }
  return out.sort((a, b) => R.get(b) - R.get(a) || b.n - a.n || a.i - b.i);
}

function drawRanking(all) {
  const R = RANKS[st.rank];
  const shown = st.showAll ? all : all.slice(0, TOP);
  const el = $("#sp-rank-chart", root);
  if (!shown.length) {
    empty(el, st.q ? `No species matching “${st.q}” here.` : "No species for this filter in this scope.");
  } else {
    rankBars(el, shown, {
      label: (d) => D.species[d.i].en, value: R.get, format: R.f,
      marginLeft: narrow() ? 132 : 190, rowH: 22,
      selected: (d) => d.i === st.sel,
      title: (d) => [D.species[d.i].en, `${R.f(R.get(d))} ${R.unit}`.trim(),
        [st.rank !== "checklists" && `${fmt(d.n)} checklists`, st.rank !== "birders" && `${fmt(d.nb)} birders`].filter(Boolean).join(" · ")].join("\n"),
      onClick: (d) => select(d.i),
    });
  }
  const more = $("#sp-more", root);
  more.hidden = all.length <= TOP;
  more.textContent = st.showAll ? `Show top ${TOP}` : `Show all ${fmt(all.length)}`;
  $("#sp-count", root).textContent = `${fmt(all.length)} species`;
}

function drawControls() {
  $$("#sp-rankby .chip", root).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.rank === st.rank)));
  $$("#sp-filter .chip", root).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.filter === st.filter)));
}

// ---- species card ----------------------------------------------------------------------
function cardData(s, V) {
  const perDay = new Map(), perLoc = new Map(), twitchers = new Map();
  const x = V.species()[s];
  if (!x) return { x, perDay, perLoc, twitchers };
  const f = x.first, L0 = D.locs[D.cl.loc[f]], ev0 = D.cl.ev[f], o0 = D.cl.obs[f];
  let after = false;
  for (const i of V.idx) {
    if (i === f) after = true;
    let has = false;
    for (let k = D.obs.off[i]; k < D.obs.off[i + 1]; k++) if (D.obs.sp[k] === s) { has = true; break; }
    if (!has) continue;
    perDay.set(D.cl.day[i], (perDay.get(D.cl.day[i]) || 0) + 1);
    perLoc.set(D.cl.loc[i], (perLoc.get(D.cl.loc[i]) || 0) + 1);
    if (!after || i === f || D.cl.ev[i] === ev0) continue;
    const o = D.cl.obs[i];
    if (o === 0 || o === o0 || twitchers.has(o)) continue;
    const L = D.locs[D.cl.loc[i]];
    if (hav(L0[1], L0[2], L[1], L[2]) <= TWITCH_KM) twitchers.set(o, i);
  }
  return { x, perDay, perLoc, twitchers };
}

function badges(s, x) {
  const sp = D.species[s], out = [];
  if (sp.st) out.push(`<span class="badge ${STATUS[sp.st][1]}">${STATUS[sp.st][0]}</span>`);
  if (isRare(s, x)) out.push(`<span class="badge rare">eBird rarity</span>`);
  if (sp.aba) out.push(`<span class="badge lifer" title="Not on the ABA area list">Lifer N. America</span>`);
  if (sp.eu) out.push(`<span class="badge lifer" title="Not on the European lists">Lifer Europe</span>`);
  if (sp.nc) out.push(`<span class="badge" title="${esc(sp.nc)}: shown but not scored">Not scored</span>`);
  return out.join("");
}

function drawCard(s, ctx) {
  const { V, scope } = ctx;
  const sp = D.species[s];
  const { x, perDay, perLoc, twitchers } = cardData(s, V);
  const r = histRate(s, scope), bits = rarityBits(s, scope);
  const hist = r == null ? `No baseline for ${regionOf(scope)}.`
    : `Reported on <b>${rateFmt(r)}</b> of these dates in ${years()} in ${regionOf(scope)}${bits != null ? ` · <b>${fmt1(bits)}</b> bits of rarity` : ""}.`;
  let body;
  if (!x) {
    body = `<p class="spc-none">Not reported by attendees in this scope.${scope === "congress" ? ` <button class="chip" id="spc-trip">Show the whole trip</button>` : ""}</p>`;
  } else {
    const stat = (v, l) => `<div class="spc-stat"><div class="v">${v}</div><div class="l">${l}</div></div>`;
    const f = x.first;
    const loc = D.locs[D.cl.loc[f]];
    const days = V.days.map((d) => ({
      key: d, n: perDay.get(d) || 0, on: D.congressDays.includes(d),
      title: `${dayLabel(D.days[d])}: ${fmt(perDay.get(d) || 0)} checklists`,
    }));
    const locs = [...perLoc].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const tw = [...twitchers.keys()];
    const media = [[x.ph, "photo"], [x.au, "audio"], [x.vi, "video"]].filter(([n]) => n)
      .map(([n, w]) => `${fmt(n)} ${w}${n > 1 && w === "photo" ? "s" : ""}`).join(" · ");
    body = `
      <div class="spc-stats">
        ${stat(fmt(x.n), "checklists")}
        ${stat(rateFmt(x.rate), "reporting rate")}
        ${stat(fmt(x.nb), "birders")}
        ${stat(fmt(x.ind), "individuals")}
        ${stat(fmt(x.days.size), x.days.size === 1 ? "day" : "days")}
        ${stat(fmt(x.locs.size), x.locs.size === 1 ? "location" : "locations")}
      </div>
      ${media ? `<p class="spc-media">${media}</p>` : ""}
      <details class="spc-more"${narrow() && !st.moreOpen ? "" : " open"}><summary>First report, days, places, twitchers</summary>
      <div class="spc-sec"><h4>First report</h4>
        <p>${dayLabel(clDate(f))}${clTime(f) ? ` · ${clTime(f)}` : ""} · ${observerLink(D.cl.obs[f])}<br>
        <span class="muted">${esc(loc[0])}</span> · <a href="${checklistUrl(D.cl.sub[f])}" target="_blank" rel="noopener">checklist</a></p></div>
      <div class="spc-sec"><h4>Per day</h4><div class="chart spc-spark" id="spc-spark"></div></div>
      <div class="spc-sec"><h4>Top locations</h4><ol class="spc-locs">${locs.map(([l, n]) =>
        `<li><span class="nm" title="${esc(D.locs[l][0])}">${esc(D.locs[l][0])}</span><span class="ct">${fmt(n)}</span></li>`).join("")}</ol></div>
      <div class="spc-sec"><h4>Twitchers <span class="muted small" title="Birders who reported it later within ${TWITCH_KM} km of the first report, not on the finder's outing">within ${TWITCH_KM} km, later</span></h4>
        <p>${tw.length ? `<b>${fmt(tw.length)}</b>: ${tw.slice(0, 8).map(observerLink).join(", ")}${tw.length > 8 ? ` and ${fmt(tw.length - 8)} more` : ""}` : `<span class="muted">None.</span>`}</p></div>
      </details>`;
    // the daily chart needs a width: draw it now if visible, else when the details open
    queueMicrotask(() => {
      const el = $("#spc-spark", root), det = $(".spc-more", root);
      if (!el || !det) return;
      det.addEventListener("toggle", () => { if (narrow()) st.moreOpen = det.open; });
      if (det.open) spark(el, days, { height: 56 });
      else det.addEventListener("toggle", () => spark(el, days, { height: 56 }), { once: true });
    });
  }
  const card = $("#sp-card", root);
  card.innerHTML = `
    ${sp.img ? `<div class="spc-img">${stickerImg(s, "sticker spc-sticker")}</div>` : ""}
    <h2 class="spc-en">${esc(sp.en)}</h2>
    <div class="spc-sci">${esc(sp.sci)}</div>
    <div class="spc-fam">${esc(sp.fam)} · ${esc(sp.ord)}</div>
    <div class="spc-badges">${badges(s, x)}</div>
    ${body}
    <p class="spc-hist">${hist}</p>
    <div class="spc-links"><a href="${speciesUrl(sp.c)}" target="_blank" rel="noopener">eBird species page</a>${sp.page ? ` · <a href="${esc(sp.page)}" target="_blank" rel="noopener">Bird Album</a>` : ""}</div>
    ${sp.img ? `<p class="spc-credit">${stickerCredit(s)}</p>` : ""}`;
  $("#spc-trip", card)?.addEventListener("click", () => $('#scope button[data-scope="trip"]')?.click());
  const top = ($(".topbar")?.offsetHeight || 58) + 12;
  card.style.top = `${top}px`;
  card.style.maxHeight = narrow() ? "" : `calc(100vh - ${top + 12}px)`;
}

// on phones the card sits above everything: bring it into view after a selection
function scrollToCard() {
  if (!st.scrollCard) return;
  st.scrollCard = false;
  const card = $("#sp-card", root), top = ($(".topbar")?.offsetHeight || 58) + 12;
  requestAnimationFrame(() => window.scrollTo({ top: card.getBoundingClientRect().top + window.scrollY - top, behavior: "smooth" }));
}

// ---- endemics ----------------------------------------------------------------------------
function drawEndemics(V) {
  const S = V.species();
  $("#sp-end-count", root).textContent = `${V.kpi.specialties_found} of ${V.kpi.specialties_total} found`;
  $("#sp-end-grid", root).innerHTML = D.specialties.map((s) => {
    const sp = D.species[s], x = S[s];
    const [lbl, cls] = STATUS[sp.st];
    return `<button type="button" class="end-tile${x ? "" : " miss"}${sp.nc ? " nc" : ""}" data-s="${s}" aria-pressed="${s === st.sel}" title="${esc(sp.en)}">
      ${stickerImg(s, "sticker end-sticker")}
      <span class="nm">${esc(sp.en)}</span>
      <span class="badge ${cls}">${lbl}</span>
      <span class="meta">${x ? `${fmt(x.n)} checklists · ${fmt(x.nb)} birders` : "Not reported"}${sp.nc ? ` · <i title="${esc(sp.nc)}">not scored</i>` : ""}</span>
    </button>`;
  }).join("");
}
const markEndemics = () => $$("#sp-end-grid .end-tile", root).forEach((b) => b.setAttribute("aria-pressed", String(Number(b.dataset.s) === st.sel)));

// ---- twitches ------------------------------------------------------------------------------
// greedy label placement in pixel space: try a few offsets, keep the first free box
function placeLabels(items, W, H) {
  const boxes = [], out = [];
  const hit = (b) => boxes.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0);
  for (const it of items) {
    const w = it.text.length * 6.3 + 4, h = 13;
    const cands = [[1, 0], [-1, 0], [1, -1], [1, 1], [-1, -1], [-1, 1], [0, -1.6], [0, 1.6]];
    for (const [sx, sy] of cands) {
      const ax = it.px + sx * (it.r + 4), ay = it.py + sy * (it.r + 6);
      const x0 = sx > 0 ? ax : sx < 0 ? ax - w : ax - w / 2;
      const b = { x0, x1: x0 + w, y0: ay - h / 2, y1: ay + h / 2 };
      if (b.x0 < 2 || b.x1 > W - 2 || b.y0 < 0 || b.y1 > H) continue;
      if (hit(b)) continue;
      boxes.push(b);
      out.push({ ...it, lx: sx > 0 ? b.x0 : sx < 0 ? b.x1 : (b.x0 + b.x1) / 2, ly: ay, anchor: sx > 0 ? "start" : sx < 0 ? "end" : "middle" });
      break;
    }
  }
  return out;
}

function drawTwitch(V, scope) {
  const el = $("#tw-chart", root);
  const t = theme();
  const floor = 0.5 / nDays(scope);
  const data = V.species().filter((x) => x && x.bits != null && x.nb > 0)
    .map((x) => ({ x, s: x.i, rate: Math.max(histRate(x.i, scope), floor), nb: x.nb, n: x.n }));
  if (!data.length) return empty(el, "No historical baseline for these species.");
  const top = [...data].sort((a, b) => b.x.twitch - a.x.twitch);
  const topSet = new Set(top.slice(0, TWITCH_LABELS).map((d) => d.s));
  const W = Math.max(280, el.clientWidth || 600), H = narrow() ? 320 : 400;
  const m = { l: 44, r: 16, t: 26, b: 38 };
  const ymax = Math.max(...data.map((d) => d.nb)) * 1.08;
  const rmax = narrow() ? 9 : 12;
  const maxN = Math.max(...data.map((d) => d.n));
  const rr = (n) => 2 + (rmax - 2) * Math.sqrt(n / maxN);
  const px = (v) => m.l + ((Math.log(v) - Math.log(floor)) / (0 - Math.log(floor))) * (W - m.l - m.r);
  const py = (v) => H - m.b - (v / ymax) * (H - m.t - m.b);
  const lbl = placeLabels(
    [...(st.sel != null && data.some((d) => d.s === st.sel) ? [data.find((d) => d.s === st.sel)] : []),
      ...top.slice(0, TWITCH_LABELS).filter((d) => d.s !== st.sel)]
      .map((d) => ({ d, text: D.species[d.s].en, px: px(d.rate), py: py(d.nb), r: rr(d.n) })), W, H);
  const inv = { x: (p) => Math.exp(Math.log(floor) + ((p - m.l) / (W - m.l - m.r)) * (0 - Math.log(floor))), y: (p) => ((H - m.b - p) / (H - m.t - m.b)) * ymax };
  const fillOf = (d) => (d.s === st.sel ? t.hi : topSet.has(d.s) ? t.accent : t.base);
  const order = [...data].sort((a, b) => (a.s === st.sel) - (b.s === st.sel) || topSet.has(a.s) - topSet.has(b.s) || b.n - a.n);
  const labelMark = (anchor) => Plot.text(lbl.filter((l) => l.anchor === anchor), {
    x: (l) => inv.x(l.lx), y: (l) => inv.y(l.ly), text: "text", textAnchor: anchor,
    fill: (l) => (l.d.s === st.sel ? t.ink : t.ink2), fontWeight: (l) => (l.d.s === st.sel ? 700 : 500), fontSize: 11.5,
    stroke: t.surface, strokeWidth: 3, paintOrder: "stroke",
  });
  const ticks = [0.001, 0.01, 0.1, 1].filter((v) => v >= floor);
  draw(el, base(el, {
    width: W, height: H, marginLeft: m.l, marginRight: m.r, marginTop: m.t, marginBottom: m.b,
    x: { type: "log", domain: [floor, 1], label: `reported on this share of dates, ${years()} →`, ticks, tickFormat: (v) => pct(v, v < 0.01 ? 1 : 0) },
    y: { domain: [0, ymax], label: "↑ birders", grid: false },
    marks: [
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1 }),
      Plot.gridX(ticks, { stroke: t.grid, strokeOpacity: 1 }),
      Plot.dot(order, {
        x: "rate", y: "nb", r: (d) => rr(d.n), fill: fillOf, fillOpacity: (d) => (d.s === st.sel || topSet.has(d.s) ? 0.95 : 0.45),
        stroke: t.surface, strokeWidth: 1,
      }),
      labelMark("start"), labelMark("end"), labelMark("middle"),
      Plot.tip(data, Plot.pointer({
        x: "rate", y: "nb", maxRadius: 24,
        title: (d) => `${D.species[d.s].en}\n${fmt(d.nb)} birders · ${fmt(d.n)} checklists\nhistorically ${rateFmt(histRate(d.s, scope))} of dates · ${fmt1(d.x.bits)} bits\ntwitch score ${scoreFmt(d.x.twitch)}`,
        ...tipStyle(),
      })),
    ],
  }), (d) => select(d.s));

  $("#tw-list", root).innerHTML = top.slice(0, 10).map((d, k) =>
    `<li${d.s === st.sel ? ' class="sel"' : ""}><span class="rk">${k + 1}</span><span class="nm">${spLink(d.s)}</span><span class="v" title="twitch score = birders × bits">${scoreFmt(d.x.twitch)}</span><span class="d">${fmt(d.nb)} birders · ${fmt1(d.x.bits)} bits</span></li>`).join("");
}

// ---- phylogeny -----------------------------------------------------------------------------
function drawPhylo(V) {
  const el = $("#sp-tree", root);
  if (!D.tree) { el.innerHTML = `<p class="muted small">No tree in this data build.</p>`; tree = null; return; }
  const S = V.species();
  tree = drawTree(el, {
    newick: D.tree,
    has: (c) => D.spByCode.has(c),
    nameOf: (c) => D.species[D.spByCode.get(c)].en,
    orderOf: (c) => D.species[D.spByCode.get(c)].ord,
    on: (c) => !!S[D.spByCode.get(c)],
    onSelect: (c) => select(D.spByCode.get(c)),
  });
  const nIn = D.species.filter((sp, i) => S[i]).length;
  $("#sp-tree-count", root).textContent = `${fmt(nIn)} of ${fmt(D.species.length)} species in this scope`;
}

// ---- page -----------------------------------------------------------------------------------
export function mount(el, ctx) {
  root = el;
  C = ctx;
  el.innerHTML = `
    <div class="page-head"><h1>Species</h1></div>
    <div class="sp-layout">
      <div class="sp-main">
        <div class="card sp-rank">
          <div class="sp-controls">
            <div class="ctrl"><span class="lbl">Rank by</span><div class="chips" id="sp-rankby">${Object.entries(RANKS).map(([k, r]) =>
              `<button class="chip" data-rank="${k}" aria-pressed="false">${r.label}</button>`).join("")}</div></div>
            <div class="ctrl"><span class="lbl">Show</span><div class="chips" id="sp-filter">${Object.entries(FILTERS).map(([k, f]) =>
              `<button class="chip" data-filter="${k}" aria-pressed="false">${f.label}</button>`).join("")}</div></div>
            <div class="ctrl sp-find"><input class="search" id="sp-q" type="search" placeholder="Find a species…" aria-label="Find a species" autocomplete="off"><span class="muted small" id="sp-count"></span></div>
          </div>
          <div class="chart" id="sp-rank-chart"></div>
          <button class="chip sp-more" id="sp-more" hidden></button>
        </div>

        <section class="block">
          <div class="block-head"><h2>Endemics</h2><span class="muted small" id="sp-end-count"></span></div>
          <div class="end-grid" id="sp-end-grid"></div>
        </section>

        <section class="block">
          <div class="block-head"><h2>Twitches</h2></div>
          <div class="tw-wrap">
            <div class="card"><div class="chart" id="tw-chart"></div></div>
            <div class="card tw-side"><ol class="tw-list" id="tw-list"></ol></div>
          </div>
        </section>

        <section class="block">
          <div class="block-head"><h2>Phylogeny</h2><span class="muted small" id="sp-tree-count"></span></div>
          <div class="card tree-card">
            <div class="tree-wrap" id="sp-tree"></div>
            <p class="caption">Tree: <a href="https://github.com/eliotmiller/clootl" target="_blank" rel="noopener">clootl</a> / AvesData synthetic tree v1.7 (McTavish et al. 2025), eBird/Clements taxonomy 2025; branch lengths in millions of years. Click a tip to open its card.</p>
          </div>
        </section>
      </div>
      <aside class="card sp-card" id="sp-card" aria-live="polite"></aside>
    </div>`;

  $("#sp-rankby", el).addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b || b.dataset.rank === st.rank) return;
    st.rank = b.dataset.rank;
    C.go("species", params());
  });
  $("#sp-filter", el).addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b || b.dataset.filter === st.filter) return;
    st.filter = b.dataset.filter;
    st.showAll = false;
    C.go("species", params());
  });
  $("#sp-q", el).addEventListener("input", (e) => {
    st.q = e.target.value;
    const all = rows(C.V);
    const before = st.sel;
    if (!st.explicit && all.length) st.sel = all[0].i;
    drawRanking(all);
    if (st.sel !== before) { drawCard(st.sel, C); markEndemics(); tree?.select(D.species[st.sel].c); }
  });
  // Enter opens the first match (the ranking bars themselves need a pointer)
  $("#sp-q", el).addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    const all = rows(C.V);
    if (all.length) select(all[0].i);
  });
  $("#sp-more", el).addEventListener("click", () => { st.showAll = !st.showAll; drawRanking(rows(C.V)); });
  $("#sp-end-grid", el).addEventListener("click", (e) => {
    const b = e.target.closest(".end-tile");
    if (b) select(Number(b.dataset.s));
  });
}

export function render(ctx) {
  C = ctx;
  const p = ctx.params;
  if (Object.hasOwn(RANKS, p.get("rank") ?? "")) st.rank = p.get("rank");
  if (Object.hasOwn(FILTERS, p.get("filter") ?? "")) st.filter = p.get("filter");
  const all = rows(ctx.V);
  const s = p.has("sp") ? D.spByCode.get(p.get("sp")) : undefined;
  st.explicit = s != null;
  st.sel = s != null ? s : all.length ? all[0].i : st.sel ?? D.specialties[0];

  const key = [ctx.scope, document.documentElement.getAttribute("data-theme"), root.clientWidth].join("|");
  const full = key !== lastKey;
  lastKey = key;

  drawControls();
  drawRanking(all);
  drawCard(st.sel, ctx);
  if (full) drawEndemics(ctx.V); else markEndemics();
  drawTwitch(ctx.V, ctx.scope);
  if (full || !tree) drawPhylo(ctx.V);
  tree?.select(D.species[st.sel].c);
  scrollToCard();
}

export function info({ scope }) {
  const m = D.meta;
  return `
  <h3>Ranking</h3>
  <p>Every species reported on an attendee checklist in the selected scope, ranked by:
  <b>Checklists</b>, the number of checklists reporting it; <b>Reporting rate</b>, the share of <i>complete</i> checklists (all species reported) that include it, the fair way to compare species when effort varies;
  <b>Birders</b>, how many attendees reported it (Anonymous eBirder lists add checklists, never birders);
  <b>Individuals</b>, the birds counted, taking the highest count per outing so that a flock on a shared checklist counts once (species marked "X" add nothing);
  <b>Twitch score</b> and <b>Rarity</b>, see below; <b>Media</b>, photos, audio and video attached in eBird.
  Filters: <b>Specialities</b> (endemics and near-endemics of the Yucatán Peninsula and Cozumel); <b>eBird rarities</b> (in eBird's notable feed during the trip window and reported on fewer than 1 in 5 of these dates in earlier years: eBird also flags high counts and unusual places for common birds);
  <b>Lifers for N. America</b> / <b>Europe</b>, species absent from the ABA-area list or from the European lists, so new for most birders from there. Click any bar, tile, dot, tree tip or species name to open its card.</p>
  <h3>Rarity and twitches</h3>
  <p>The historical reporting rate is the share of dates in the same calendar window of ${(m.base_years || []).length ? `${m.base_years[0]}–${m.base_years[m.base_years.length - 1]}` : "earlier years"} on which anyone reported the species on eBird in ${scope === "congress" ? "Yucatán state (for the congress scope)" : "the whole peninsula (for the whole-trip scope)"}.
  <b>Rarity</b> is how surprising a species is in bits: log<sub>2</sub>(1 / rate). A species reported every day scores 0 bits, one reported on 1 day in 8 scores 3 bits; never-reported species are floored at half a day (${fmt1(Math.log2(2 * (nDays(scope))))} bits) so they don't score infinity.
  <b>Twitch score</b> = birders × bits: high when many attendees went to see something unusual. The twitch chart plots each species' historical rate (log scale, rare on the left) against the number of birders; dot size is the number of checklists. <b>Twitchers</b> on the card are birders who reported the species later within ${TWITCH_KM} km of its first report in this scope, not on the finder's own outing.</p>
  <h3>Endemics</h3>
  <p>The ${D.specialties.length} specialities of the Yucatán Peninsula and Cozumel. Species eBird hides as sensitive, or that may be extinct, are shown but not scored.</p>
  <h3>Phylogeny</h3>
  <p>The species list pruned from the AvesData synthetic tree of birds v1.7 with the R package <a href="https://github.com/eliotmiller/clootl" target="_blank" rel="noopener">clootl</a> (McTavish et al. 2025, <i>PNAS</i>), on the eBird/Clements 2025 taxonomy. Tips coloured are reported in this scope; arcs around the rim are orders.</p>
  <h3>Illustrations</h3>
  <p>Bird stickers from <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener">huashu-bird-sticker</a> / Bird Album, CC BY 4.0. They are AI-drawn: nice for recognition, not field-guide accurate.</p>`;
}
