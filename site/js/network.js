// "Who birded with whom": attendees as circles (area = checklists), a line between two
// attendees who shared outings (width = number of shared outings), colour = where the
// attendee's institution is, or the birding group found by label propagation on that network. Drawn on a canvas with force-graph: zoom and
// pan keep lines and names at a constant size, and more names appear as you zoom in.
import ForceGraph from "https://cdn.jsdelivr.net/npm/force-graph@1.52.1/+esm";
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
import { fmt, esc, cssVar } from "./util.js";

const GROUP_COLORS = 10;

// colour by the country of the attendee's institution, in six groups (D.observers[i].c)
const LATAM = new Set("AR BO BR BZ CL CO CR CU DO EC GT GY HN HT JM NI PA PE PR PY SR SV TT UY VE".split(" "));
const EUROPE = new Set("AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LT LU LV MD ME MK MT NL NO PL PT RO RS SE SI SK UA".split(" "));
export const REGIONS = ["USA", "Canada", "Mexico", "Latin America", "Europe", "Rest of the world"];
const regionOf = (c) => (!c ? -1 : c === "US" ? 0 : c === "CA" ? 1 : c === "MX" ? 2 : LATAM.has(c) ? 3 : EUROPE.has(c) ? 4 : 5);
let countryName = (c) => c;
try { const dn = new Intl.DisplayNames(["en"], { type: "region" }); countryName = (c) => dn.of(c) || c; } catch (e) { /* old browser */ }

// evObs: outing -> Set of observer indexes; obs: V.observers(); names: D.observers
export function networkData(evObs, obs, names) {
  const w = new Map();
  let shared = 0;
  for (const s of evObs.values()) {
    const xs = [...s].filter((o) => o !== 0).sort((a, b) => a - b);
    if (xs.length > 1) shared++;
    for (let p = 0; p < xs.length; p++) for (let q = p + 1; q < xs.length; q++) {
      const k = xs[p] * 1e5 + xs[q];
      w.set(k, (w.get(k) || 0) + 1);
    }
  }
  const ids = new Set(), adj = new Map();
  const links = [...w].map(([k, n]) => {
    const a = Math.floor(k / 1e5), b = k % 1e5;
    ids.add(a); ids.add(b);
    for (const [u, v] of [[a, b], [b, a]]) { if (!adj.has(u)) adj.set(u, new Map()); adj.get(u).set(v, n); }
    return { source: a, target: b, n };
  });
  const nodes = [...ids].map((i) => ({
    id: i, n: obs[i]?.n || 0, name: names[i].n, p: names[i].p, c: names[i].c, reg: regionOf(names[i].c),
    deg: [...adj.get(i).values()].reduce((s, v) => s + v, 0), mates: adj.get(i).size,
  })).sort((a, b) => b.deg - a.deg || a.id - b.id);   // most connected first: they get the names
  nodes.forEach((d, k) => { d.rank = k; });
  // birding groups: weighted label propagation (deterministic order, ties to the lower label)
  const label = new Map(nodes.map((d) => [d.id, d.id]));
  const byId = [...nodes].sort((a, b) => a.id - b.id);
  for (let it = 0; it < 30; it++) {
    let changed = 0;
    for (const d of byId) {
      const score = new Map();
      for (const [v, n] of adj.get(d.id)) score.set(label.get(v), (score.get(label.get(v)) || 0) + n);
      let best = label.get(d.id), bv = score.get(best) || 0;
      for (const [l, s] of score) if (s > bv || (s === bv && l < best)) { best = l; bv = s; }
      if (best !== label.get(d.id)) { label.set(d.id, best); changed++; }
    }
    if (!changed) break;
  }
  const size = new Map();
  for (const d of nodes) size.set(label.get(d.id), (size.get(label.get(d.id)) || 0) + 1);
  const order = [...size].sort((a, b) => b[1] - a[1]).map(([l]) => l);
  for (const d of nodes) { const k = order.indexOf(label.get(d.id)); d.g = k < GROUP_COLORS && size.get(label.get(d.id)) > 2 ? k : -1; }
  return { nodes, links, adj, shared };
}

// one graph per container, given a scope's network. Returns focus(me).
let G = null, host = null;
const st = { hover: null, me: null, focus: null, on: null, fitted: false, net: null, by: "country" };
const col = {};
const readTheme = () => Object.assign(col, {
  ink: cssVar("--ink"), ink2: cssVar("--ink-2"), ink3: cssVar("--ink-3"), surface: cssVar("--surface"), hi: cssVar("--highlight"),
});
const fade = (c, a) => { const x = d3.color(c); if (!x) return c; x.opacity = a; return x.formatRgb(); };
const repaint = () => G && G.linkColor(G.linkColor());

function refocus() {
  st.focus = st.hover ?? st.me;
  st.on = st.focus == null ? null : new Set([st.focus, ...(st.net?.adj.get(st.focus)?.keys() || [])]);
  repaint();
}

export function drawNetwork(el, net, onPick) {
  readTheme();
  if (host !== el || !el.querySelector(".net-canvas")) {
    el.innerHTML = `<div class="net-canvas"></div>
      <div class="net-tools">
        <button class="icon-btn" type="button" data-z="in" aria-label="Zoom in" title="Zoom in">+</button>
        <button class="icon-btn" type="button" data-z="out" aria-label="Zoom out" title="Zoom out">−</button>
        <button class="icon-btn" type="button" data-z="fit" aria-label="Show everyone" title="Show everyone">⤢</button>
      </div>
      <p class="net-hint small muted">Pinch or ctrl/⌘ + scroll to zoom · drag to pan · hover a circle for their birding partners</p>`;
    host = el;
    st.net = null;
    G = new ForceGraph(el.querySelector(".net-canvas"))
      .backgroundColor("rgba(0,0,0,0)")
      .minZoom(0.3).maxZoom(8)
      // the mouse wheel scrolls the page; pinch (ctrl + wheel) or ctrl/⌘ + scroll zooms
      .enableZoomInteraction((e) => e.type !== "wheel" || e.ctrlKey || e.metaKey)
      .nodeId("id")
      .nodeLabel((d) => `<b>${esc(d.name)}</b>${d.p ? " · talk" : ""}${d.c ? `<br>${esc(countryName(d.c))}` : ""}<br>${fmt(d.n)} checklists<br>birded with ${d.mates} attendee${d.mates > 1 ? "s" : ""} on ${fmt(d.deg)} shared outing${d.deg > 1 ? "s" : ""}`)
      .linkLabel((l) => `${esc(l.source.name)} &amp; ${esc(l.target.name)}: ${fmt(l.n)} shared outing${l.n > 1 ? "s" : ""}`)
      .linkColor((l) => {
        if (!st.on) return fade(col.ink3, 0.4);
        return l.source.id === st.focus || l.target.id === st.focus ? fade(col.ink2, 0.9) : fade(col.ink3, 0.06);
      })
      .linkWidth((l) => st.LW(l))
      .nodePointerAreaPaint((d, color, ctx) => {
        ctx.fillStyle = color; ctx.beginPath(); ctx.arc(d.x, d.y, st.R(d) + 2, 0, 2 * Math.PI); ctx.fill();
      })
      .nodeCanvasObject((d, ctx, s) => {
        const r = st.R(d);
        ctx.globalAlpha = st.on && !st.on.has(d.id) ? 0.15 : 1;
        ctx.beginPath(); ctx.arc(d.x, d.y, r, 0, 2 * Math.PI);
        const k = st.by === "country" ? d.reg : d.g;
        ctx.fillStyle = k < 0 ? col.ink3 : d3.schemeTableau10[k]; ctx.fill();
        ctx.lineWidth = (d.id === st.me ? 3.5 : 1.2) / s;
        ctx.strokeStyle = d.id === st.me ? col.hi : col.surface; ctx.stroke();
        ctx.globalAlpha = 1;
      })
      // names last, on top: the focused birder's partners, or else the most connected,
      // more of them as you zoom in, skipping any that would overlap
      .onRenderFramePost((ctx, s) => {
        const fs = 12 / s, boxes = [];
        ctx.font = `600 ${fs}px Inter, system-ui, sans-serif`;
        ctx.textAlign = "center"; ctx.textBaseline = "top";
        ctx.lineJoin = "round"; ctx.lineWidth = 3 / s; ctx.strokeStyle = col.surface; ctx.fillStyle = col.ink;
        const want = st.on ? (d) => st.on.has(d.id) : (d) => d.rank < 8 * s * s;
        for (const d of G.graphData().nodes) {
          if (d.x == null || !want(d)) continue;
          const y = d.y + st.R(d) + 3 / s, w = ctx.measureText(d.name).width;
          if (boxes.some((b) => Math.abs(b.x - d.x) < (b.w + w) / 2 + 4 / s && Math.abs(b.y - y) < fs * 1.2)) continue;
          boxes.push({ x: d.x, y, w });
          ctx.strokeText(d.name, d.x, y); ctx.fillText(d.name, d.x, y);
        }
      })
      .onNodeHover((d) => { st.hover = d ? d.id : null; el.style.cursor = d ? "pointer" : ""; refocus(); })
      .onNodeClick((d) => st.pick?.(d.id))
      .warmupTicks(120).cooldownTicks(150)
      .onEngineStop(() => { if (!st.fitted) { st.fitted = true; G.zoomToFit(500, 24); } });
    G.d3Force("charge").strength(-45).distanceMax(300);
    G.d3Force("collide", d3.forceCollide((d) => st.R(d) + 1.5));
    G.d3Force("x", d3.forceX(0).strength(0.06));
    G.d3Force("y", d3.forceY(0).strength(0.08));
    G.d3Force("link").distance((l) => 18 + 40 / Math.sqrt(l.n)).strength((l) => Math.min(1, 0.1 + 0.12 * Math.sqrt(l.n)));
    el.querySelector(".net-tools").addEventListener("click", (e) => {
      const b = e.target.closest("[data-z]");
      if (!b) return;
      if (b.dataset.z === "fit") G.zoomToFit(400, 24);
      else G.zoom(G.zoom() * (b.dataset.z === "in" ? 1.6 : 1 / 1.6), 300);
    });
    new MutationObserver(() => { readTheme(); repaint(); })
      .observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    addEventListener("resize", () => { if (host?.isConnected && host.clientWidth) G.width(host.clientWidth); });
  }
  st.pick = onPick;
  if (st.net !== net) {
    const rMax = Math.max(...net.nodes.map((d) => d.n), 1);
    const wMax = Math.max(...net.links.map((d) => d.n), 2);
    st.R = (d) => 2.5 + 15 * Math.sqrt(d.n / rMax);
    st.LW = (l) => 0.6 + 5.4 * Math.sqrt((l.n - 1) / (wMax - 1));
    st.net = net; st.fitted = false; st.hover = null;
    // fresh copies: force-graph writes positions and replaces link ends with node objects
    G.graphData({ nodes: net.nodes.map((d) => ({ ...d })), links: net.links.map((l) => ({ ...l })) });
  }
  const W = el.clientWidth || 900;
  G.width(W).height(Math.round(Math.max(460, Math.min(720, W * 0.58))));
  return (me) => { st.me = net.adj.has(me) ? me : null; refocus(); };
}

// colour by "country" (of the institution) or "group" (birding group); repaints
export function colorBy(by) { st.by = by; G?.nodeColor(G.nodeColor()); repaint(); }

export const legendHtml = (net) => {
  const keys = st.by === "country"
    ? REGIONS.map((r, k) => [r, d3.schemeTableau10[k], net.nodes.filter((d) => d.reg === k).length])
        .filter((x) => x[2]).concat([["unknown", "var(--ink-3)", net.nodes.filter((d) => d.reg < 0).length]])
        .map(([r, c, n]) => `<span class="net-key" title="${n} attendees"><i class="s" style="background:${c}"></i>${r}</span>`).join("")
    : `<span class="net-key"><i class="g"></i>one colour per birding group</span>`;
  return `<span class="net-line">${fmt(net.nodes.length)} attendees shared at least one of ${fmt(net.shared)} shared outings.
  <span class="net-key"><i class="c"></i>size: checklists</span><span class="net-key"><i class="l"></i>width: outings together</span></span>
  <span class="net-line"><span class="chips net-by" role="group" aria-label="Colour by">
    <button class="chip" type="button" data-by="country" aria-pressed="${st.by === "country"}">Country</button>
    <button class="chip" type="button" data-by="group" aria-pressed="${st.by === "group"}">Birding group</button>
  </span>${keys}</span>${st.by === "country" ? `<span class="net-line net-fine">Country of the institution, from the congress programme or publications, not nationality.</span>` : ""}`;
};
