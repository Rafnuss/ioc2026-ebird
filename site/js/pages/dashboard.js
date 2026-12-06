// Dashboard: map and days on one screen. The tiles choose what is counted (checklists,
// species, birders, hours, birds, km) for the map, the days chart and the top locations;
// clicking a day shows only that day. State in the URL: #/dashboard?m=<metric>&d=<date>.
import { D, METRICS, clNSpecies, clTime } from "../store.js";
import { $, $$, esc, fmt, dayLabel, checklistUrl, observerLink } from "../util.js";
import { Plot, theme, base, draw, empty, tipStyle, thinLabels } from "../charts.js";
import { createMap } from "../map.js";

export const title = "Dashboard";

let map = null, cur = null, timer = null, fitted = null;

const NOTE = {
  checklists: (V) => `${fmt(V.kpi.complete)} complete`,
  species: (V) => `${V.kpi.specialties_found} of ${V.kpi.specialties_total} specialities`,
  birders: (V) => `attendees${V.kpi.anonymous ? ` · +${fmt(V.kpi.anonymous)} anonymous lists` : ""}`,
  hours: () => "person-hours in the field",
  birds: () => "once per outing",
  km: () => "walked while birding",
};

function state(ctx) {
  const m = Object.hasOwn(METRICS, ctx.params.get("m") ?? "") ? ctx.params.get("m") : "checklists";
  const di = D.days.indexOf(ctx.params.get("d"));
  return { m, day: ctx.V.days.includes(di) ? di : null };
}
function set(patch) {
  const next = { ...state(cur), ...patch };
  const p = {};
  if (next.m !== "checklists") p.m = next.m;
  if (next.day != null) p.d = D.days[next.day];
  cur.go("dashboard", p);
}
const inCongress = (iso) => iso >= D.meta.event.congress_start && iso <= D.meta.event.congress_end;

export function mount(el, ctx) {
  cur = ctx;
  el.innerHTML = `
  <div class="page-head dash-head">
    <h1>Dashboard</h1>
    <div class="ctrl day-ctrl">
      <select class="day-sel" id="dash-day" aria-label="Day shown"></select>
      <button class="chip" id="dash-all" hidden>All days</button>
      <button class="play" id="dash-play" aria-label="Play day by day" title="Play day by day">▶</button>
    </div>
  </div>
  <div class="dash">
    <div class="kpis" id="dash-kpis" role="group" aria-label="What to count"></div>
    <div class="card map-card">
      <div id="dash-map" class="map" aria-label="Map of attendee checklists"></div>
      <div class="map-legend" id="dash-legend"></div>
    </div>
    <div class="card side">
      <h3>Top locations</h3>
      <ol class="loc-list" id="dash-locs"></ol>
    </div>
    <div class="card when"><h3 id="dash-when-title"></h3><div class="chart fill" id="dash-when"></div></div>
    <div class="card tod"><h3>Time of day</h3><div class="chart fill" id="dash-tod"></div></div>
  </div>`;

  $("#dash-kpis").innerHTML = Object.entries(METRICS).map(([k, m]) =>
    `<button class="kpi" data-m="${k}" aria-pressed="false"><span class="label">${m.label}</span><span class="value">–</span><span class="note"></span></button>`).join("");
  $("#dash-kpis").addEventListener("click", (e) => {
    const b = e.target.closest(".kpi");
    if (b) set({ m: b.dataset.m });
  });
  $("#dash-all").addEventListener("click", () => { stop(); set({ day: null }); });
  $("#dash-day").addEventListener("change", (e) => { stop(); set({ day: e.target.value === "" ? null : Number(e.target.value) }); });
  $("#dash-play").addEventListener("click", () => (timer ? stop() : play()));
  $("#dash-locs").addEventListener("click", (e) => {
    const b = e.target.closest("button[data-l]");
    if (!b) return;
    const l = Number(b.dataset.l);
    map.focus(l, D.locs[l][2], D.locs[l][1]);
  });

  map = createMap($("#dash-map"), { shape: D.host_shape, venue: D.meta.venue, popup: (l) => popup(l) });
}

function play() {
  const days = cur.V.days;
  const { day } = state(cur);
  let k = day == null ? -1 : days.indexOf(day);
  if (k >= days.length - 1) k = -1;
  $("#dash-play").textContent = "❚❚";
  $("#dash-play").setAttribute("aria-label", "Pause");
  const step = () => {
    // left the page while playing: stop instead of pulling the reader back
    if (!/^(#\/?(dashboard)?)?([?]|$)/.test(location.hash)) { stop(); return; }
    k++;
    if (k >= cur.V.days.length) { stop(); set({ day: null }); return; }
    set({ day: cur.V.days[k] });
  };
  step();
  timer = setInterval(step, 1300);
}
function stop() {
  clearInterval(timer);
  timer = null;
  const b = $("#dash-play");
  if (b) { b.textContent = "▶"; b.setAttribute("aria-label", "Play day by day"); }
}

export function render(ctx) {
  cur = ctx;
  const { m, day } = state(ctx);
  if (ctx.changed === "page") stop();
  map.syncTheme();
  if (["mount", "page", "resize"].includes(ctx.changed)) map.resize();

  $("#dash-day").innerHTML = `<option value="">${ctx.scope === "congress" ? "All congress days" : "All days"}</option>` +
    ctx.V.days.map((d) => `<option value="${d}"${d === day ? " selected" : ""}>${dayLabel(D.days[d])}</option>`).join("");
  $("#dash-all").hidden = day == null;

  kpis(ctx, m, day);
  const rows = locRows(ctx, m, day);
  map.update(rows);
  // fit the map to the scope, also when the scope was changed on another page
  if (fitted !== ctx.scope) { map.fit(ctx.scope, locRows(ctx, "checklists", null)); fitted = ctx.scope; }
  legend(m);
  topLocs(rows, m);
  when(ctx, m, day);
  tod(ctx, day);
}

function kpis(ctx, m, day) {
  const V = ctx.V, k = day == null ? -1 : V.days.indexOf(day);
  for (const b of $$("#dash-kpis .kpi")) {
    const key = b.dataset.m;
    b.setAttribute("aria-pressed", String(key === m));
    const v = k < 0 ? V.kpi[key] : V.byDay(key)[k];
    $(".value", b).textContent = fmt(v);
    $(".note", b).textContent = k < 0 ? NOTE[key](V) : `on ${dayLabel(D.days[day], false)}`;
  }
}

function locRows(ctx, m, day) {
  return [...ctx.V.byLoc(m, day)].map(([l, v]) => ({ l, v, lat: D.locs[l][1], lng: D.locs[l][2] }));
}

function legend(m) {
  $("#dash-legend").innerHTML = `
    <span><i class="dot"></i>${esc(METRICS[m].label)} per location</span>
    <span><i class="shape"></i>${esc(D.meta.host_name || "Mérida")} municipality</span>`;
}

function topLocs(rows, m) {
  const top = [...rows].sort((a, b) => b.v - a.v).slice(0, 15);
  const max = top[0]?.v || 1;
  $("#dash-locs").innerHTML = top.length ? top.map((r, k) => `<li><button type="button" data-l="${r.l}" title="${esc(D.locs[r.l][0])}">
      <span class="rk">${k + 1}</span><span class="nm">${esc(D.locs[r.l][0])}</span><span class="ct">${fmt(r.v)}</span>
      <span class="bar"><i style="width:${(100 * r.v) / max}%"></i></span></button></li>`).join("")
    : `<li class="muted small empty">Nothing on this day.</li>`;
}

// popup for one location, in the current scope and day
function popup(l) {
  const V = cur.V, { day } = state(cur);
  const idx = V.idx.filter((i) => D.cl.loc[i] === l && (day == null || D.cl.day[i] === day));
  const sp = new Set(), who = new Set();
  for (const i of idx) {
    for (let k = D.obs.off[i]; k < D.obs.off[i + 1]; k++) sp.add(D.obs.sp[k]);
    if (D.cl.obs[i] !== 0) who.add(D.cl.obs[i]);
  }
  const top = [...idx].sort((a, b) => clNSpecies(b) - clNSpecies(a)).slice(0, 6);
  return `<div class="pop"><h4>${esc(D.locs[l][0])}</h4>
    <div class="row">${fmt(idx.length)} checklists · ${fmt(sp.size)} species · ${fmt(who.size)} birders${day == null ? "" : ` · ${dayLabel(D.days[day], false)}`}</div>
    ${top.map((i) => `<div class="row"><a href="${checklistUrl(D.cl.sub[i])}" target="_blank" rel="noopener">${dayLabel(D.days[D.cl.day[i]], false)}${clTime(i) ? " " + clTime(i) : ""}</a> · ${observerLink(D.cl.obs[i])} · <b>${clNSpecies(i)}</b> spp</div>`).join("")}
    ${idx.length > top.length ? `<div class="row">+${fmt(idx.length - top.length)} more</div>` : ""}</div>`;
}

const boxH = (el, min) => Math.max(min, el.clientHeight || 0);

function when(ctx, m, day) {
  const el = $("#dash-when"), V = ctx.V, t = theme();
  $("#dash-when-title").textContent = `${METRICS[m].label} per day`;
  const vals = V.byDay(m);
  const rows = V.days.map((d, k) => ({ d, iso: D.days[d], label: dayLabel(D.days[d], false), v: vals[k] }));
  if (!rows.some((r) => r.v)) return empty(el);
  const ymax = Math.max(...rows.map((r) => r.v)) * 1.12;
  const band = ctx.scope === "trip" ? rows.filter((r) => inCongress(r.iso)) : [];
  draw(el, base(el, {
    height: boxH(el, 170), marginLeft: 44, marginTop: band.length ? 18 : 8, marginBottom: 26,
    x: { label: null, domain: rows.map((r) => r.label), tickSize: 0, tickFormat: thinLabels(el, rows.length, 46), padding: rows.length < 10 ? 0.45 : 0.18 },
    y: { label: null, grid: false, domain: [0, ymax], ticks: 4, tickFormat: (v) => fmt(v) },
    marks: [
      band.length ? Plot.barY(band, { x: "label", y: ymax, fill: t.congress, insetLeft: -3, insetRight: -3 }) : null,
      band.length ? Plot.text([band[Math.floor(band.length / 2)]], { x: "label", y: ymax, text: () => "CONGRESS", dy: -8, fill: t.ink3, fontSize: 10.5, fontWeight: 700 }) : null,
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1, ticks: 4 }),
      Plot.barY(rows, { x: "label", y: "v", fill: (r) => (r.d === day ? t.hi : t.accent), ry2: 4 }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerX({ x: "label", y: "v", title: (r) => `${dayLabel(r.iso)}\n${fmt(r.v)} ${METRICS[m].unit}\n${r.d === day ? "click: all days" : "click: show this day"}`, ...tipStyle() })),
    ].filter(Boolean),
  }), (r) => { stop(); set({ day: r.d === day ? null : r.d }); });
}

// checklists started per hour, with the programme's talk blocks shaded
function tod(ctx, day) {
  const el = $("#dash-tod"), V = ctx.V, t = theme();
  const h = new Array(24).fill(0);
  for (const i of V.idx) if ((day == null || D.cl.day[i] === day) && D.cl.t[i] >= 0) h[Math.floor(D.cl.t[i] / 60)]++;
  const total = h.reduce((a, b) => a + b, 0);
  if (!total) return empty(el, "No start times for this selection.");
  const rows = h.map((n, k) => ({ k, n }));
  const toH = (s) => Number(s.slice(0, 2)) + Number(s.slice(3, 5)) / 60;
  const iso = day == null ? null : D.days[day];
  const typical = Object.values(D.meta.sessions).find((b) => b.length) || [];
  const blocks = iso ? D.meta.sessions[iso] || [] : typical;
  const talks = blocks.length ? [{ a: Math.min(...blocks.map((b) => toH(b[0]))), b: Math.max(...blocks.map((b) => toH(b[1]))) }] : [];
  const ymax = Math.max(...h) * 1.18;
  draw(el, base(el, {
    height: boxH(el, 170), marginLeft: 34, marginTop: 18, marginBottom: 26, marginRight: 8,
    x: { label: null, domain: [0, 24], ticks: [0, 6, 12, 18, 24], tickFormat: (v) => `${v}h` },
    y: { label: null, grid: false, domain: [0, ymax], ticks: 3 },
    marks: [
      talks.length ? Plot.rectY(talks, { x1: "a", x2: "b", y1: 0, y2: ymax, fill: t.session }) : null,
      talks.length ? Plot.text(talks, { x: (d) => (d.a + d.b) / 2, y: ymax, text: () => "TALKS", dy: -8, fill: t.ink3, fontSize: 10.5, fontWeight: 700 }) : null,
      Plot.gridY({ stroke: t.grid, strokeOpacity: 1, ticks: 3 }),
      Plot.rectY(rows, { x1: "k", x2: (d) => d.k + 1, y: "n", fill: t.accent, insetLeft: 1, insetRight: 1, ry2: 3 }),
      Plot.ruleY([0], { stroke: t.axis }),
      Plot.tip(rows, Plot.pointerX({ x: (d) => d.k + 0.5, y: "n", title: (d) => `${d.k}:00–${d.k + 1}:00\n${fmt(d.n)} checklists started (${Math.round((100 * d.n) / total)}%)`, ...tipStyle() })),
    ].filter(Boolean),
  }));
}

export function info(ctx) {
  const v = D.meta.venue;
  return `
  <h3>What the tiles count</h3>
  <p>Click a tile to choose what the map, the days chart and the top locations show. <b>Checklists</b>: every attendee checklist (complete or not). <b>Species</b>: distinct species (eBird species level; subspecies and "spuhs" fold into their species or are left out). <b>Birders</b>: attendees with at least one checklist; anonymous lists never count as a person. <b>Hours</b>: the duration entered on each checklist, summed over people (person-hours). <b>Birds counted</b>: the individuals counted, once per outing, so a flock on a checklist shared by five people counts once. <b>Kilometres</b>: distance on traveling checklists at a birding pace (at most 10 km/h, so drives are left out), once per outing like the birds.</p>
  <h3>Map</h3>
  <p>One bubble per eBird location (hotspot or personal location), its area proportional to the chosen count there. The dashed outline is the municipality of Mérida (© OpenStreetMap contributors, ODbL): the congress scope only keeps checklists inside it. The IOC logo marks the venue, ${esc(v.name)}. Click a bubble for its best checklists; click a name in Top locations to fly there.</p>
  <h3>Days</h3>
  <p>The chosen count per day (a species counts once per day, a birder once per day). Click a bar (or pick a day in the list at the top) to show only that day on the map, the tiles and the time of day; click it again, or "All days", to go back. ▶ plays the days one after another.</p>
  <h3>Time of day</h3>
  <p>When checklists were started, by hour (Mérida time). The shaded block is the talks, from the first plenary to the last session of the day in the congress programme.</p>`;
}
