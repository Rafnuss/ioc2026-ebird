// "Who birded with whom": attendees as circles (area = checklists), a line between two
// attendees who shared outings (width = number of shared outings), colour = birding group
// found by label propagation on that network. Force layout, computed once per scope.
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";
import { fmt } from "./util.js";

const GROUP_COLORS = 10;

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
  const nodes = [...ids].sort((a, b) => a - b).map((i) => ({
    id: i, n: obs[i]?.n || 0, name: names[i].n, p: names[i].p,
    deg: [...adj.get(i).values()].reduce((s, v) => s + v, 0), mates: adj.get(i).size,
  }));
  // birding groups: weighted label propagation (deterministic order, ties to the lower label)
  const label = new Map(nodes.map((d) => [d.id, d.id]));
  for (let it = 0; it < 30; it++) {
    let changed = 0;
    for (const d of nodes) {
      const score = new Map();
      for (const [v, n] of adj.get(d.id)) score.set(label.get(v), (score.get(label.get(v)) || 0) + n);
      let best = label.get(d.id), bv = score.get(best) || 0;
      for (const [l, s] of score) if (s > bv || (s === bv && l < best)) { best = l; bv = s; }
      if (best !== label.get(d.id)) { label.set(d.id, best); changed++; }
    }
    if (!changed) break;
  }
  const size = d3.rollup(nodes, (v) => v.length, (d) => label.get(d.id));
  const order = [...size].sort((a, b) => b[1] - a[1]).map(([l]) => l);
  for (const d of nodes) { const k = order.indexOf(label.get(d.id)); d.g = k < GROUP_COLORS && size.get(label.get(d.id)) > 2 ? k : -1; }
  return { nodes, links, adj, shared };
}

// draw into el; onPick(i) when a circle is clicked. Returns highlight(me).
export function drawNetwork(el, net, onPick) {
  const { nodes, links, adj } = net;
  const W = Math.max(320, el.clientWidth || 900);
  const H = Math.round(Math.max(440, Math.min(760, W * 0.6)));
  const r = d3.scaleSqrt().domain([1, d3.max(nodes, (d) => d.n) || 1]).range([3, 20]);
  const lw = d3.scaleSqrt().domain([1, d3.max(links, (d) => d.n) || 1]).range([0.7, 8]);
  const color = (d) => (d.g < 0 ? "var(--ink-3)" : d3.schemeTableau10[d.g]);

  if (!net.laid) {
    const sim = d3.forceSimulation(nodes)
      .force("link", d3.forceLink(links).id((d) => d.id).distance((l) => 26 + 50 / Math.sqrt(l.n)).strength((l) => Math.min(1, 0.12 + 0.12 * Math.sqrt(l.n))))
      .force("charge", d3.forceManyBody().strength(-55).distanceMax(320))
      .force("collide", d3.forceCollide((d) => r(d.n) + 2))
      .force("x", d3.forceX(W / 2).strength(0.07))
      .force("y", d3.forceY(H / 2).strength(0.1))
      .stop();
    for (let k = 0; k < 320; k++) sim.tick();
    net.sim = sim;
    net.laid = { W, H };
  }
  // fit the layout in the box
  const [x0, x1] = d3.extent(nodes, (d) => d.x), [y0, y1] = d3.extent(nodes, (d) => d.y);
  const k = Math.min(1.6, (W - 40) / Math.max(1, x1 - x0), (H - 40) / Math.max(1, y1 - y0));
  const t0 = d3.zoomIdentity.translate(W / 2 - k * (x0 + x1) / 2, H / 2 - k * (y0 + y1) / 2).scale(k);

  el.innerHTML = "";
  const svg = d3.select(el).append("svg").attr("viewBox", `0 0 ${W} ${H}`).attr("width", W).attr("height", H)
    .attr("class", "net-svg").attr("role", "img").attr("aria-label", "Network of attendees who birded together");
  const g = svg.append("g");
  const zoom = d3.zoom().scaleExtent([0.4, 6]).on("zoom", (e) => g.attr("transform", e.transform));
  svg.call(zoom).call(zoom.transform, t0).on("dblclick.zoom", null);

  const link = g.append("g").attr("class", "net-links").selectAll("line").data(links).join("line")
    .attr("stroke-width", (d) => lw(d.n));
  link.append("title").text((d) => `${d.source.name} & ${d.target.name}: ${fmt(d.n)} shared outing${d.n > 1 ? "s" : ""}`);
  const node = g.append("g").attr("class", "net-nodes").selectAll("g").data(nodes, (d) => d.id).join("g")
    .attr("class", "net-node").attr("tabindex", 0).attr("role", "button")
    .attr("aria-label", (d) => `${d.name}: ${d.n} checklists, birded with ${d.mates} attendees`);
  node.append("circle").attr("r", (d) => r(d.n)).attr("fill", color);
  node.append("title").text((d) => `${d.name}${d.p ? " (talk)" : ""}\n${fmt(d.n)} checklists · birded with ${d.mates} attendee${d.mates > 1 ? "s" : ""} on ${fmt(d.deg)} shared outing${d.deg > 1 ? "s" : ""}`);
  // names of the most connected birders
  const named = new Set(), boxes = [];
  for (const d of [...nodes].sort((a, b) => b.deg - a.deg)) {
    if (named.size >= 12) break;
    const x = t0.applyX(d.x), y = t0.applyY(d.y) + k * r(d.n) + 11, w = d.name.length * 6.4;
    if (boxes.some((b) => Math.abs(b.x - x) < (b.w + w) / 2 + 6 && Math.abs(b.y - y) < 16)) continue;
    boxes.push({ x, y, w });
    named.add(d.id);
  }
  // names on their own layer, above every circle
  const lbl = g.append("g").attr("class", "net-lbls").selectAll("text").data(nodes, (d) => d.id).join("text")
    .attr("class", "net-lbl").attr("dy", (d) => r(d.n) + 11)
    .text((d) => d.name).attr("display", (d) => (named.has(d.id) ? null : "none"));

  const place = () => {
    link.attr("x1", (d) => d.source.x).attr("y1", (d) => d.source.y).attr("x2", (d) => d.target.x).attr("y2", (d) => d.target.y);
    node.attr("transform", (d) => `translate(${d.x},${d.y})`);
    lbl.attr("x", (d) => d.x).attr("y", (d) => d.y);
  };
  place();
  net.sim.on("tick", place);
  node.call(d3.drag()
    .on("start", (e, d) => { if (!e.active) net.sim.alphaTarget(0.25).restart(); d.fx = d.x; d.fy = d.y; })
    .on("drag", (e, d) => { d.fx = e.x; d.fy = e.y; })
    .on("end", (e, d) => { if (!e.active) net.sim.alphaTarget(0); d.fx = null; d.fy = null; }));
  node.on("click", (e, d) => onPick(d.id))
    .on("keydown", (e, d) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPick(d.id); } });

  let cur = null;
  const focus = (i) => {
    const on = i == null ? null : new Set([i, ...(adj.get(i)?.keys() || [])]);
    svg.classed("focused", on != null);
    node.classed("on", (d) => on?.has(d.id) ?? false).classed("me", (d) => d.id === i);
    lbl.attr("display", (d) => ((on ? on.has(d.id) : named.has(d.id)) ? null : "none"));
    link.classed("on", (d) => i != null && (d.source.id === i || d.target.id === i));
  };
  node.on("mouseenter", (e, d) => focus(d.id)).on("mouseleave", () => focus(cur))
    .on("focus", (e, d) => focus(d.id)).on("blur", () => focus(cur));
  // reset view button
  d3.select(el).append("button").attr("class", "chip net-reset").attr("type", "button").text("Reset view")
    .on("click", () => svg.transition().duration(400).call(zoom.transform, t0));
  return (me) => { cur = nodes.some((d) => d.id === me) ? me : null; focus(cur); };
}

export const legendHtml = (net) => `${fmt(net.nodes.length)} attendees shared at least one of ${fmt(net.shared)} shared outings.
  <span class="net-key"><i class="c"></i>size: checklists</span><span class="net-key"><i class="l"></i>width: outings together</span><span class="net-key"><i class="g"></i>colour: birding group</span>`;
