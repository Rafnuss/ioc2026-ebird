// Charts (Observable Plot). Every function takes a container and data and
// (re)draws into it, reading theme colours from CSS variables at draw time.
import * as Plot from "https://cdn.jsdelivr.net/npm/@observablehq/plot@0.6.19/+esm";
import { ROLES, ROLE_SHORT, cssVar, roleColor, parseDate, dayLabel, fmt, pct } from "./util.js";

function theme() {
  return {
    ink: cssVar("--ink"), ink2: cssVar("--ink-2"), ink3: cssVar("--ink-3"),
    grid: cssVar("--grid"), axis: cssVar("--axis"), surface: cssVar("--surface"),
    accent: cssVar("--role-attendee"), base: cssVar("--base"), band: cssVar("--base-band"),
    congress: cssVar("--congress-band"), session: cssVar("--session-band"),
  };
}

// Fewer date ticks on narrow charts, so labels never overlap.
const nTicks = (el) => Math.max(3, Math.min(7, Math.floor((el.clientWidth || 600) / 95)));
// Every n-th day label on a day-per-band axis when the days don't fit.
const thinDays = (el, n) => {
  const step = Math.ceil(n / Math.max(4, Math.floor((el.clientWidth || 600) / 30)));
  return (lbl, i) => (i % step ? "" : lbl);
};

function base(el, opts) {
  const t = theme();
  const width = Math.max(260, el.clientWidth || 600);
  return {
    width,
    height: opts.height ?? 260,
    marginLeft: opts.marginLeft ?? 44,
    marginRight: opts.marginRight ?? 16,
    marginBottom: opts.marginBottom ?? 30,
    marginTop: opts.marginTop ?? 12,
    style: { background: "transparent", color: t.ink2, fontSize: "12px", fontFamily: "Inter, system-ui, sans-serif", overflow: "visible" },
    ...opts,
  };
}

function draw(el, spec) {
  el.replaceChildren(Plot.plot(spec));
}

// Placeholder when a chart has nothing to show yet.
function empty(el, msg = "No data yet.") {
  const p = document.createElement("p");
  p.className = "muted small";
  p.style.padding = "40px 0";
  p.style.textAlign = "center";
  p.textContent = msg;
  el.replaceChildren(p);
  return true;
}
const allZero = (rows, key) => !rows.length || rows.every((r) => !r[key]);

const tipStyle = () => {
  const t = theme();
  return { fill: t.surface, stroke: t.grid, textPadding: 8, fontSize: 12.5 };
};

const roleScale = () => ({ domain: ROLES, range: ROLES.map(roleColor) });

// ------------------------------------------------------------- IOC bump -----
export function bump(el, daily, region, congress) {
  const t = theme();
  const rows = daily.map((d) => {
    const b = d[`baseline_${region}`] || [];
    const vals = b.map((x) => x.checklists);
    const cur = d[`ebird_${region}`];
    return {
      date: parseDate(d.date), iso: d.date, partial: d.partial, future: d.future,
      now: cur ? cur.checklists : null,
      mean: vals.length ? vals.reduce((a, c) => a + c, 0) / vals.length : null,
      min: vals.length ? Math.min(...vals) : null,
      max: vals.length ? Math.max(...vals) : null,
      years: b,
    };
  });
  const cs = parseDate(congress[0]), ce = parseDate(congress[1]);
  const day = 864e5;
  const ymax = Math.max(...rows.map((r) => Math.max(r.now ?? 0, r.max ?? 0))) * 1.12;
  const nowRows = rows.filter((r) => r.now != null);
  draw(el, base(el, {
    height: 300,
    x: { type: "utc", label: null, tickFormat: (d) => dayLabel(d.toISOString(), false), ticks: nTicks(el) },
    y: { label: "complete checklists / day", grid: false, domain: [0, ymax], nice: true },
    marks: [
      Plot.rectY([1], { x1: new Date(+cs - day / 2), x2: new Date(+ce + day / 2), y1: 0, y2: ymax, fill: t.congress }),
      Plot.text([1], { x: new Date((+cs + +ce) / 2), y: ymax, text: () => "CONGRESS", dy: 10, fill: t.ink3, fontSize: 10.5, fontWeight: 700, letterSpacing: 1 }),
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1 }),
      Plot.areaY(rows.filter((r) => r.min != null), { x: "date", y1: "min", y2: "max", fill: t.band, curve: "monotone-x" }),
      Plot.lineY(rows.filter((r) => r.mean != null), { x: "date", y: "mean", stroke: t.base, strokeWidth: 2, curve: "monotone-x" }),
      Plot.lineY(nowRows, { x: "date", y: "now", stroke: t.accent, strokeWidth: 2.5, curve: "monotone-x" }),
      Plot.dot(nowRows, { x: "date", y: "now", r: 4, fill: (d) => (d.partial ? t.surface : t.accent), stroke: t.accent, strokeWidth: 2 }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.ruleX(rows, Plot.pointerX({ x: "date", stroke: t.ink3, strokeOpacity: 0.6 })),
      Plot.tip(rows, Plot.pointerX({
        x: "date", y: (d) => d.now ?? d.mean,
        title: (d) => `${dayLabel(d.iso)}${d.partial ? " (so far)" : ""}\n2026: ${d.now == null ? "–" : fmt(d.now)} complete checklists\n` +
          `${d.years.length ? `Earlier years: ${fmt(d.mean)} on average (${fmt(d.min)}–${fmt(d.max)})` : "no baseline"}`,
        ...tipStyle(),
      })),
    ],
  }));
}

// ------------------------------------------------------ who, stacked by role ---
export function whoPerDay(el, daily) {
  const t = theme();
  const rows = daily.filter((d) => !d.future).flatMap((d) =>
    ROLES.map((role) => ({ date: d.date, label: dayLabel(d.date, false), role, n: (d.checklists || {})[role] || 0, congress: d.congress })));
  draw(el, base(el, {
    height: 310, marginLeft: 40, marginTop: 22, marginBottom: 44,
    x: { label: null, domain: daily.filter((d) => !d.future).map((d) => dayLabel(d.date, false)), tickRotate: -45, tickSize: 0,
         tickFormat: thinDays(el, daily.filter((d) => !d.future).length) },
    y: { label: "checklists", grid: false },
    color: roleScale(),
    marks: [
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1 }),
      Plot.barY(rows, { x: "label", y: "n", fill: "role", order: ROLES, insetTop: 1, insetBottom: 1, insetLeft: 1, insetRight: 1 }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerX(Plot.stackY({
        x: "label", y: "n", z: "role", order: ROLES,
        title: (d) => `${d.label}: ${fmt(d.n)} checklists\n${ROLE_SHORT[d.role]}`, ...tipStyle(),
      }))),
    ],
  }));
}

// --------------------------------------------------------- talks vs birds ----
export function hourly(el, hourly, schedule) {
  if (!hourly.length) return empty(el, "No checklists on congress days yet.");
  const t = theme();
  const totals = {};
  for (const r of hourly) totals[r.role] = (totals[r.role] || 0) + r.n;
  const rows = [];
  for (const role of ROLES) {
    for (let h = 0; h < 24; h++) {
      const r = hourly.find((x) => x.hour === h && x.role === role);
      rows.push({ hour: h, role, n: r ? r.n : 0, share: totals[role] ? (r ? r.n : 0) / totals[role] : 0 });
    }
  }
  const ymax = Math.max(...rows.map((r) => r.share)) * 1.15;
  // Talks band from the programme: earliest start to latest end of the talk blocks
  // (icebreaker, posters and other evening blocks don't count).
  const toH = (t) => Number(t.slice(0, 2)) + Number(t.slice(3, 5)) / 60;
  const talks = (schedule || []).flatMap((d) => d.blocks || [])
    .filter((b) => !/icebreaker|poster|social|dinner|reception|excursion/i.test(b.label || "") && toH(b.start) < 18);
  const band = talks.length ? { a: Math.min(...talks.map((b) => toH(b.start))), b: Math.max(...talks.map((b) => toH(b.end))) } : { a: 8.5, b: 17 };
  const hm = (h) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;
  draw(el, base(el, {
    height: 280,
    x: { label: null, domain: [0, 24], ticks: [0, 3, 6, 9, 12, 15, 18, 21, 24], tickFormat: (h) => `${h}:00` },
    y: { label: "share of checklists", tickFormat: (d) => pct(d), domain: [0, ymax] },
    color: roleScale(),
    marks: [
      Plot.rectY([band], { x1: "a", x2: "b", y1: 0, y2: ymax, fill: t.session }),
      Plot.text([1], { x: (band.a + band.b) / 2, y: ymax, text: () => `TALKS ${hm(band.a)}–${hm(band.b)}`, dy: 10, fill: t.ink3, fontSize: 10.5, fontWeight: 700 }),
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1 }),
      Plot.lineY(rows, { x: (d) => d.hour + 0.5, y: "share", stroke: "role", strokeWidth: 2, curve: "monotone-x" }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.ruleX(rows, Plot.pointerX({ x: (d) => d.hour + 0.5, stroke: t.ink3, strokeOpacity: 0.6 })),
      Plot.dot(rows, Plot.pointerX({ x: (d) => d.hour + 0.5, y: "share", fill: "role", r: 4, stroke: t.surface, strokeWidth: 2 })),
      Plot.tip(rows, Plot.pointerX({
        x: (d) => d.hour + 0.5, y: "share",
        title: (d) => `${d.hour}:00–${d.hour + 1}:00\n${ROLE_SHORT[d.role]}: ${pct(d.share, 1)} (${fmt(d.n)} checklists)`, ...tipStyle(),
      })),
    ],
  }));
}

// ------------------------------------------------------- attendees present ---
export function present(el, days) {
  if (allZero(days, "n")) return empty(el, "No IOC attendees identified yet.");
  const t = theme();
  draw(el, base(el, {
    height: 250, marginLeft: 40, marginTop: 22, marginBottom: 44,
    x: { label: null, domain: days.map((d) => dayLabel(d.date, false)), tickRotate: -45, tickSize: 0, tickFormat: thinDays(el, days.length) },
    y: { label: "attendees", grid: false },
    marks: [
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1 }),
      Plot.barY(days, { x: (d) => dayLabel(d.date, false), y: "n", fill: (d) => (d.congress ? t.accent : t.base), ry2: 4, insetLeft: 1, insetRight: 1, tip: false }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.tip(days, Plot.pointerX({ x: (d) => dayLabel(d.date, false), y: "n", title: (d) => `${dayLabel(d.date)}\n${fmt(d.n)} IOC attendees in the field`, ...tipStyle() })),
    ],
  }));
}

// -------------------------------------------------- species accumulation -----
export function accumulation(el, byYear, startIso) {
  if (!Object.values(byYear).some((v) => v.total)) return empty(el, "Species history not downloaded yet.");
  const t = theme();
  const thisYear = Number(startIso.slice(0, 4));
  const rows = [];
  for (const [y, v] of Object.entries(byYear)) {
    v.cumulative.forEach((n, i) => rows.push({ year: Number(y), i, n }));
  }
  const start = parseDate(startIso);
  const toDate = (i) => new Date(+start + i * 864e5);
  const past = rows.filter((r) => r.year !== thisYear);
  const cur = rows.filter((r) => r.year === thisYear);
  const lastCur = cur[cur.length - 1];
  const ends = Object.keys(byYear).map(Number).filter((y) => y !== thisYear)
    .map((y) => { const rr = past.filter((r) => r.year === y); return rr[rr.length - 1]; }).filter(Boolean);
  const bestPast = ends.sort((a, b) => b.n - a.n)[0];
  // keep the two end labels apart when the curves finish close together
  const ys = rows.map((r) => r.n);
  const span = Math.max(1, Math.max(...ys) - Math.min(...ys));
  const close = lastCur && bestPast && Math.abs(lastCur.n - bestPast.n) / span < 0.08;
  draw(el, base(el, {
    height: 260, marginRight: 70, marginTop: 22,
    x: { type: "utc", label: null, tickFormat: (d) => dayLabel(d.toISOString(), false), ticks: nTicks(el) },
    y: { label: "species (cumulative)", grid: false },
    marks: [
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1 }),
      Plot.lineY(past, { x: (d) => toDate(d.i), y: "n", z: "year", stroke: t.base, strokeWidth: 1.2, strokeOpacity: 0.8 }),
      Plot.lineY(cur, { x: (d) => toDate(d.i), y: "n", stroke: t.accent, strokeWidth: 2.5 }),
      lastCur ? Plot.dot([lastCur], { x: (d) => toDate(d.i), y: "n", r: 4, fill: t.accent }) : null,
      lastCur ? Plot.text([lastCur], { x: (d) => toDate(d.i), y: "n", text: (d) => `${thisYear}: ${d.n}`, dx: 8, dy: close && lastCur.n >= bestPast.n ? -7 : close ? 7 : 0, textAnchor: "start", fill: t.ink, fontWeight: 650 }) : null,
      bestPast ? Plot.text([bestPast], { x: (d) => toDate(d.i), y: "n", text: (d) => `${d.year}: ${d.n}`, dx: 8, dy: close && lastCur.n >= bestPast.n ? 7 : close ? -7 : 0, textAnchor: "start", fill: t.ink2 }) : null,
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointer({ x: (d) => toDate(d.i), y: "n", title: (d) => `${d.year}, day ${d.i + 1}: ${d.n} species`, ...tipStyle() })),
    ].filter(Boolean),
  }));
}

// ------------------------------------------------------- horizontal ranks ----
export function rankBars(el, rows, { label, value, format = fmt, title, height, marginLeft = 170, color }) {
  if (!rows.length) return empty(el);
  const t = theme();
  const h = height ?? Math.max(140, rows.length * 22 + 30);
  draw(el, base(el, {
    height: h, marginLeft, marginRight: 46, marginBottom: 20,
    x: { label: null, axis: null, grid: false },
    y: { label: null, domain: rows.map(label), tickSize: 0 },
    marks: [
      Plot.barX(rows, { y: label, x: value, fill: color || t.accent, rx2: 4, insetTop: 3, insetBottom: 3 }),
      Plot.text(rows, { y: label, x: value, text: (d) => format(value(d)), dx: 6, textAnchor: "start", fill: t.ink2 }),
      Plot.ruleX([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerY({ y: label, x: value, title: title || ((d) => `${label(d)}: ${format(value(d))}`), ...tipStyle() })),
    ],
  }));
}

// ------------------------------------------------------- small histograms ----
export function columns(el, rows, { x, y, xLabel, title, height = 190, domain, tickFormat }) {
  if (!rows.length) return empty(el);
  const t = theme();
  draw(el, base(el, {
    height, marginLeft: 38,
    x: { label: xLabel ?? null, domain: domain ?? rows.map(x), tickSize: 0, ...(tickFormat ? { tickFormat } : {}) },
    y: { label: null, grid: false },
    marks: [
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1, ticks: 4 }),
      Plot.barY(rows, { x, y, fill: t.accent, ry2: 4, insetLeft: 1, insetRight: 1 }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerX({ x, y, title: title || ((d) => `${x(d)}: ${fmt(y(d))}`), ...tipStyle() })),
    ],
  }));
}

// ------------------------------------------------------------- sparkline -----
export function spark(el, rows, days) {
  const t = theme();
  const map = Object.fromEntries(rows.map((r) => [r.date, r.n]));
  const data = days.map((d) => ({ date: d.date, n: map[d.date] || 0, congress: d.congress }));
  draw(el, base(el, {
    height: 70, marginLeft: 4, marginRight: 4, marginBottom: 4, marginTop: 4,
    x: { axis: null, domain: data.map((d) => d.date) }, y: { axis: null },
    marks: [
      Plot.barY(data, { x: "date", y: "n", fill: (d) => (d.congress ? t.accent : t.base), ry2: 2, insetLeft: 1, insetRight: 1 }),
      Plot.tip(data, Plot.pointerX({ x: "date", y: "n", title: (d) => `${dayLabel(d.date)}: ${d.n} checklists`, ...tipStyle() })),
    ],
  }));
}

// ------------------------------------------------- stacked horizontal ranks ---
export function stackedRank(el, rows, { label, kinds }) {
  if (!rows.length) return empty(el, "No photos or recordings yet.");
  const t = theme();
  const long = rows.flatMap((r) => kinds.map(([k, name]) => ({ name: label(r), kind: name, n: r[k] || 0, row: r })));
  const total = (r) => kinds.reduce((a, [k]) => a + (r[k] || 0), 0);
  draw(el, base(el, {
    height: Math.max(160, rows.length * 24 + 30), marginLeft: 190, marginRight: 46, marginBottom: 20,
    x: { label: null, axis: null }, y: { label: null, domain: rows.map(label), tickSize: 0 },
    color: { domain: kinds.map(([, n]) => n), range: kinds.map(([, , c]) => cssVar(c)) },
    marks: [
      Plot.barX(long, { y: "name", x: "n", fill: "kind", order: kinds.map(([, n]) => n), insetTop: 3, insetBottom: 3, insetLeft: 1, insetRight: 1 }),
      Plot.text(rows, { y: label, x: total, text: (d) => fmt(total(d)), dx: 6, textAnchor: "start", fill: t.ink2 }),
      Plot.ruleX([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerY({ y: label, x: total, title: (d) => `${label(d)}\n${kinds.map(([k, n]) => `${n}: ${fmt(d[k] || 0)}`).join("\n")}\non ${fmt(d.n_media_checklists)} checklists`, ...tipStyle() })),
    ],
  }));
}
