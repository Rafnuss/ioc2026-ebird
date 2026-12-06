// Shared Observable Plot helpers. Every chart function takes a container and data and
// (re)draws into it, reading theme colours from CSS variables at draw time, so a theme
// switch is just a redraw. Pages build their own specific charts on top of these.
import * as Plot from "https://cdn.jsdelivr.net/npm/@observablehq/plot@0.6.19/+esm";
import { cssVar, fmt } from "./util.js";

export { Plot };

export function theme() {
  return {
    ink: cssVar("--ink"), ink2: cssVar("--ink-2"), ink3: cssVar("--ink-3"),
    grid: cssVar("--grid"), axis: cssVar("--axis"), surface: cssVar("--surface"), surface2: cssVar("--surface-2"),
    accent: cssVar("--series"), gold: cssVar("--gold"), blue: cssVar("--blue"), rufous: cssVar("--rufous"),
    base: cssVar("--base"), band: cssVar("--base-band"), congress: cssVar("--congress-band"), session: cssVar("--session-band"),
    hi: cssVar("--highlight"),
  };
}

// Fewer date ticks on narrow charts, so labels never overlap.
export const nTicks = (el) => Math.max(3, Math.min(7, Math.floor((el.clientWidth || 600) / 95)));
// Every n-th label on a band axis when the bands don't fit.
export const thinLabels = (el, n, px = 30) => {
  const step = Math.ceil(n / Math.max(4, Math.floor((el.clientWidth || 600) / px)));
  return (lbl, i) => (i % step ? "" : lbl);
};

export function base(el, opts) {
  const t = theme();
  return {
    width: Math.max(260, el.clientWidth || 600),
    height: 260, marginLeft: 44, marginRight: 16, marginBottom: 30, marginTop: 12,
    style: { background: "transparent", color: t.ink2, fontSize: "12px", fontFamily: "Inter, system-ui, sans-serif", overflow: "visible" },
    ...opts,
  };
}

// Draw, and when onClick is given, call it with the datum under the pointer on click
// (any mark using a pointer transform sets figure.value). Returns the figure.
export function draw(el, spec, onClick) {
  const fig = Plot.plot(spec);
  if (onClick) {
    fig.style.cursor = "pointer";
    fig.addEventListener("click", () => { if (fig.value != null) onClick(fig.value); });
  }
  el.replaceChildren(fig);
  return fig;
}

// Placeholder when a chart has nothing to show.
export function empty(el, msg = "Nothing to show for this selection.") {
  const p = document.createElement("p");
  p.className = "muted small empty";
  p.textContent = msg;
  el.replaceChildren(p);
  return true;
}

export const tipStyle = () => {
  const t = theme();
  return { fill: t.surface, stroke: t.grid, textPadding: 8, fontSize: 12.5 };
};

// Horizontal bars, one row per item, value label at the bar end. Clicking a row calls
// onClick(row). `selected(row)` highlights rows (e.g. the species on the card).
export function rankBars(el, rows, { label, value, format = fmt, title, marginLeft = 170, color, selected, onClick, rowH = 22 }) {
  if (!rows.length) return empty(el);
  const t = theme();
  const fill = (d) => (selected?.(d) ? t.hi : color ? color(d) : t.accent);
  return draw(el, base(el, {
    height: Math.max(120, rows.length * rowH + 24), marginLeft, marginRight: 52, marginBottom: 8, marginTop: 4,
    x: { label: null, axis: null, grid: false },
    y: { label: null, domain: rows.map(label), tickSize: 0, tickFormat: (s) => (s.length > 26 ? s.slice(0, 25) + "…" : s) },
    marks: [
      Plot.barX(rows, { y: label, x: value, fill, rx2: 4, insetTop: 3, insetBottom: 3 }),
      Plot.text(rows, { y: label, x: value, text: (d) => format(value(d)), dx: 6, textAnchor: "start", fill: t.ink2 }),
      Plot.ruleX([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerY({ y: label, x: value, title: title || ((d) => `${label(d)}: ${format(value(d))}`), ...tipStyle() })),
    ],
  }), onClick);
}

// Vertical bars on a band axis (small histograms).
export function columns(el, rows, { x, y, xLabel, title, height = 190, domain, tickFormat, color, onClick }) {
  if (!rows.length) return empty(el);
  const t = theme();
  return draw(el, base(el, {
    height, marginLeft: 38,
    x: { label: xLabel ?? null, domain: domain ?? rows.map(x), tickSize: 0, ...(tickFormat ? { tickFormat } : {}) },
    y: { label: null, grid: false },
    marks: [
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1, ticks: 4 }),
      Plot.barY(rows, { x, y, fill: color || t.accent, ry2: 4, insetLeft: 1, insetRight: 1 }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerX({ x, y, title: title || ((d) => `${x(d)}: ${fmt(y(d))}`), ...tipStyle() })),
    ],
  }), onClick);
}

// Tiny bar sparkline: rows [{key, n, title, on}] (on = highlighted bar).
export function spark(el, rows, { height = 64 } = {}) {
  const t = theme();
  return draw(el, base(el, {
    height, marginLeft: 2, marginRight: 2, marginBottom: 2, marginTop: 4,
    x: { axis: null, domain: rows.map((d) => d.key) }, y: { axis: null },
    marks: [
      Plot.barY(rows, { x: "key", y: "n", fill: (d) => (d.on ? t.accent : t.base), ry2: 2, insetLeft: 1, insetRight: 1 }),
      Plot.tip(rows, Plot.pointerX({ x: "key", y: "n", title: "title", ...tipStyle() })),
    ],
  }));
}
