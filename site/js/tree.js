// Radial phylogeny (d3): a Newick tree with eBird species codes as tips, drawn as a
// time-scaled cladogram with order arcs around the rim. Tips are clickable.
import * as d3 from "https://cdn.jsdelivr.net/npm/d3@7/+esm";

// ---- Newick -> {name, length, children} ----------------------------------------------
export function parseNewick(s) {
  const root = { children: [] };
  let node = root, i = 0;
  const stack = [];
  const read = () => {
    const m = /^[^(),:;]*/.exec(s.slice(i))[0];
    i += m.length;
    return m.trim();
  };
  while (i < s.length) {
    const c = s[i];
    if (c === "(") {
      const child = { children: [] };
      node.children.push(child);
      stack.push(node);
      node = child;
      i++;
    } else if (c === ",") {
      const sib = { children: [] };
      stack[stack.length - 1].children.push(sib);
      node = sib;
      i++;
    } else if (c === ")") {
      node = stack.pop();
      i++;
    } else if (c === ":") {
      i++;
      const m = /^[-+0-9.eE]+/.exec(s.slice(i))[0];
      node.length = Number(m);
      i += m.length;
    } else if (c === ";") {
      break;
    } else {
      const name = read();
      if (name) node.name = name;
      else i++;
    }
  }
  // the outer wrapper holds the real root as its only child
  return root.children.length === 1 && !root.name ? root.children[0] : root;
}

// keep only tips that pass `keep`, collapsing nodes left with a single child
function prune(n, keep) {
  if (!n.children?.length) return keep(n.name) ? { name: n.name, length: n.length || 0 } : null;
  const kids = n.children.map((c) => prune(c, keep)).filter(Boolean);
  if (!kids.length) return null;
  if (kids.length === 1) return { ...kids[0], length: (kids[0].length || 0) + (n.length || 0) };
  return { children: kids, length: n.length || 0 };
}

function linkStep(a0, r0, a1, r1) {
  const c0 = Math.cos((a0 = ((a0 - 90) / 180) * Math.PI)), s0 = Math.sin(a0);
  const c1 = Math.cos((a1 = ((a1 - 90) / 180) * Math.PI)), s1 = Math.sin(a1);
  return `M${r0 * c0},${r0 * s0}` +
    (a1 === a0 ? "" : `A${r0},${r0} 0 0 ${a1 > a0 ? 1 : 0} ${r0 * c1},${r0 * s1}`) +
    `L${r1 * c1},${r1 * s1}`;
}
const polar = (a, r) => [r * Math.cos(((a - 90) / 180) * Math.PI), r * Math.sin(((a - 90) / 180) * Math.PI)];
function arcPath(a0, a1, r, reverse) {
  const [x0, y0] = polar(reverse ? a1 : a0, r), [x1, y1] = polar(reverse ? a0 : a1, r);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${x0},${y0}A${r},${r} 0 ${large} ${reverse ? 0 : 1} ${x1},${y1}`;
}

let parsed = null, parsedFrom = null;

// el: container. opts: newick, has(code) -> species exists, nameOf(code), orderOf(code),
// on(code) -> reported in scope, onSelect(code). Returns { select(code) }.
export function drawTree(el, { newick, has, nameOf, orderOf, on, onSelect, uid = "tr" }) {
  if (parsedFrom !== newick) { parsed = parseNewick(newick.trim()); parsedFrom = newick; }
  const data = prune(parsed, has);
  el.replaceChildren();
  if (!data) return { select() {} };

  const width = Math.min(900, Math.max(300, el.clientWidth || 600));
  const orderBand = width < 520 ? 16 : 26;
  const outer = width / 2 - 4;
  const R = outer - orderBand - 6;           // tip radius
  const root = d3.hierarchy(data, (d) => d.children);
  d3.cluster().size([360, 1]).separation(() => 1)(root);
  root.each((d) => { d.len = (d.parent ? d.parent.len : 0) + (d.parent ? d.data.length || 0 : 0); });
  const maxLen = d3.max(root.leaves(), (d) => d.len) || 1;
  root.each((d) => { d.r = (d.len / maxLen) * R; });
  const leaves = root.leaves();
  const byCode = new Map(leaves.map((d) => [d.data.name, d]));

  const svg = d3.create("svg")
    .attr("viewBox", [-width / 2, -width / 2, width, width])
    .attr("width", width).attr("height", width)
    .attr("class", "phylo")
    .attr("role", "img")
    .attr("aria-label", `Phylogeny of ${leaves.length} species; click a tip to open its card`);

  // order arcs: contiguous runs of tips of the same order
  const runs = [];
  for (const d of leaves) {
    const o = orderOf(d.data.name);
    const last = runs[runs.length - 1];
    if (last && last.o === o) { last.a1 = d.x; last.n++; } else runs.push({ o, a0: d.x, a1: d.x, n: 1 });
  }
  const step = 360 / leaves.length;
  const gO = svg.append("g").attr("class", "orders");
  runs.forEach((r, k) => {
    const a0 = r.a0 - step / 2 + 0.3, a1 = r.a1 + step / 2 - 0.3;
    gO.append("path").attr("class", `oarc ${k % 2 ? "alt" : ""}`).attr("d", arcPath(a0, a1, R + 6, false));
    const span = ((a1 - a0) / 360) * 2 * Math.PI * (R + 14);
    const textW = r.o.length * 6.2;
    if (span < textW + 6 || width < 420) return;
    const mid = (a0 + a1) / 2, bottom = mid > 90 && mid < 270;
    const id = `${uid}-o${k}`;
    gO.append("path").attr("id", id).attr("fill", "none").attr("stroke", "none")
      .attr("d", arcPath(a0, a1, bottom ? R + 20 : R + 13, bottom));
    gO.append("text").attr("class", "olabel")
      .append("textPath").attr("href", `#${id}`).attr("startOffset", "50%").attr("text-anchor", "middle")
      .text(r.o);
  });

  const gL = svg.append("g").attr("class", "links");
  const links = gL.selectAll("path").data(root.links()).join("path")
    .attr("d", (l) => linkStep(l.source.x, l.source.r, l.target.x, l.target.r));

  const gT = svg.append("g").attr("class", "tips");
  const tip = gT.selectAll("g").data(leaves).join("g")
    .attr("class", (d) => `tip ${on(d.data.name) ? "on" : "off"}`)
    .attr("transform", (d) => `rotate(${d.x - 90}) translate(${d.r},0)`);
  tip.append("circle").attr("class", "dot").attr("r", width < 520 ? 1.8 : 2.4);

  // selected label, along the radius
  const sel = svg.append("g").attr("class", "sel-label").attr("pointer-events", "none");

  // tips are a few pixels apart, too small to aim at: a ring over the tips and the order
  // band picks the tip nearest to the pointer's angle instead
  const ring = svg.append("path").attr("class", "tip-ring")
    .attr("d", d3.arc()({ innerRadius: Math.max(0, R - 28), outerRadius: outer, startAngle: 0, endAngle: 2 * Math.PI }));
  const tipEl = document.createElement("div");
  tipEl.className = "tree-tip";
  tipEl.hidden = true;
  let hover = null;
  const nearest = (e) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.node().getScreenCTM().inverse());
    const a = ((Math.atan2(p.y, p.x) * 180) / Math.PI + 90 + 360) % 360;
    const k = Math.round((a - leaves[0].x) / step);
    return leaves[((k % leaves.length) + leaves.length) % leaves.length];
  };
  ring.on("pointermove", (e) => {
    const d = nearest(e);
    if (d !== hover) { hover = d; tip.classed("hover", (t) => t === d); }
    tipEl.textContent = `${nameOf(d.data.name)}${on(d.data.name) ? "" : " (not in this scope)"}`;
    tipEl.hidden = false;
    const b = el.getBoundingClientRect();
    // right half: the label goes left of the pointer, so it stays over the tree
    const x = e.clientX - b.left, right = x > b.width / 2;
    tipEl.style.left = right ? "" : `${x + 12}px`;
    tipEl.style.right = right ? `${b.width - x + 12}px` : "";
    tipEl.style.top = `${e.clientY - b.top - 10}px`;
  }).on("pointerleave", () => { hover = null; tip.classed("hover", false); tipEl.hidden = true; })
    .on("click", (e) => onSelect(nearest(e).data.name));

  el.append(svg.node(), tipEl);

  function select(code) {
    const leaf = byCode.get(code);
    const path = new Set(leaf ? leaf.ancestors() : []);
    links.classed("hl", (l) => path.has(l.target));
    links.filter((l) => path.has(l.target)).raise();
    tip.classed("sel", (d) => d === leaf);
    tip.filter((d) => d === leaf).raise();
    sel.selectAll("*").remove();
    if (!leaf) return;
    const flip = leaf.x > 180;
    sel.append("text")
      .attr("transform", `rotate(${leaf.x - 90}) translate(${leaf.r - 8},0) rotate(${flip ? 180 : 0})`)
      .attr("text-anchor", flip ? "start" : "end").attr("dy", "0.32em")
      .text(nameOf(code));
  }
  return { select };
}
