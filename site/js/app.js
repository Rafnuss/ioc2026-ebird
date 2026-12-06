// Entry point: load the exported JSON, render every section.
import { ROLES, ROLE_ONE, ROLE_SHORT, $, $$, cssVar, roleColor, fmt, fmt1, pct, dayLabel, dtLabel, esc,
  checklistUrl, speciesUrl, observerLink, roleDot, chipGroup, legend, parseDate } from "./util.js";
import * as C from "./charts.js";
import { createMap } from "./map.js";

const PROTOCOLS = { P20: "Incidental", P21: "Stationary", P22: "Traveling", P23: "Area", P33: "Banding", P62: "Historical", P54: "Nocturnal flight call" };
// submission method codes vary in case (EBIRD_iOS, EBIRD_android...): match lower-cased
const METHODS = { ebird_ios: "eBird app (iOS)", ebird_android: "eBird app (Android)", ebird_web: "Website", ebird: "Website", merlin_ios: "Merlin (iOS)", merlin_android: "Merlin (Android)" };

let D, CL, mapApi;
const charts = []; // functions that redraw a chart (theme change / resize)
// One chart that throws (missing key in a stale JSON...) must not abort its whole section.
const chart = (fn) => {
  const safe = () => { try { fn(); } catch (e) { console.error("chart failed", e); } };
  charts.push(safe);
  safe();
};
// Organisation accounts (tour companies) share their clients' lists: keep them off leaderboards.
const ORG = /\b(tours?|birding|birdwatching|excursions?|adventures?|expeditions?|safaris?|travel)\b/i;
const ranked = (o) => o.role !== "unknown" && !ORG.test(o.name);
// Names typed without accents or with single spaces still match.
const norm = (x) => String(x || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

async function main() {
  try {
    [D, CL] = await Promise.all([
      fetch("data/dashboard.json", { cache: "no-cache" }).then((r) => r.json()),
      fetch("data/checklists.json", { cache: "no-cache" }).then((r) => r.json()),
    ]);
  } catch (e) {
    $("#loading").innerHTML = `<p class="err">Could not load the data (${esc(e.message)}). Run <code>python -m pipeline</code> first.</p>`;
    return;
  }
  $("#loading").hidden = true;
  $("#app").hidden = false;
  // One failing section (e.g. no WebGL for the map) must not blank the page.
  for (const f of [renderHeader, renderHero, renderMap, renderWhen, renderSpecies, renderEndemics,
    renderLeaderboards, renderRecords, renderGeeky, renderMethods, setupTheme, setupNav]) {
    try { f(); } catch (e) { console.error(`${f.name} failed`, e); }
  }
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => charts.forEach((f) => f()), 200); });
}

// ---------------------------------------------------------------- header -----
function renderHeader() {
  const ts = D.meta.fetched_at || D.meta.generated_at;
  const when = new Date(ts).toLocaleString("en-GB", { timeZone: D.meta.event.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  $("#updated").innerHTML = `<span class="dot"></span><span>eBird data as of ${when} (Mérida time)</span>`;
}

// ------------------------------------------------------------------ hero -----
function renderHero() {
  const k = D.kpi, m = D.meta;
  const span = `${dayLabel(m.event.window_start, false)} – ${dayLabel(m.last_day, false)} 2026`;
  $("#lede").innerHTML = `<strong>${fmt(k.observers)} birders</strong> shared <strong>${fmt(k.checklists)} eBird checklists</strong> with <strong>${fmt(k.species)} species</strong> in the Yucatán Peninsula around the congress (${span}).${k.observers_attendee ? ` Among them, <strong>${fmt(k.observers_attendee)} IOC attendees</strong>.` : ""}`;

  // IOC effect in Mérida during congress days
  const cs = m.event.congress_start, ce = m.event.congress_end;
  const cdays = D.daily.filter((d) => d.date >= cs && d.date <= ce && !d.future && d.ebird_merida);
  const now = cdays.reduce((a, d) => a + d.ebird_merida.checklists, 0);
  const years = m.baseline_years;
  const perYear = years.map((y) => cdays.reduce((a, d) => a + ((d.baseline_merida.find((b) => b.year === y) || {}).checklists || 0), 0));
  const baseMean = perYear.reduce((a, c) => a + c, 0) / perYear.length;
  const ratio = baseMean ? now / baseMean : null;
  const partial = cdays.some((d) => d.partial);
  $("#effect").innerHTML = `
    <div class="kicker">The IOC effect</div>
    <div class="big num">×${ratio ? fmt1(ratio) : "–"}<small>checklists</small></div>
    <p>Mérida municipality logged <strong>${fmt(now)} complete checklists</strong> on congress days${partial ? " so far" : ""}, against <strong>${fmt(baseMean)}</strong> on average for the same days in ${years[0]}–${years[years.length - 1]} (eBird region statistics, which count complete checklists only).</p>`;

  const tiles = [
    ["Checklists", fmt(k.checklists), `${fmt(k.complete)} complete`],
    ["Birders", fmt(k.observers), `${fmt(k.observers_attendee)} IOC attendees`],
    ["Species", fmt(k.species), `in ${fmt(k.families)} families`],
    ["Hours in the field", fmt(k.hours), `person-hours: ${fmt1(k.hours / 24)} days non-stop`],
    ["Kilometres walked", fmt(k.km), "person-km on traveling lists at a birding pace (≤ 10 km/h)"],
    ["Birds counted", fmt(k.birds), "individuals with a number, once per outing"],
    ["Specialities", `${k.specialties_found}/${k.specialties_total}`, "Yucatán endemics found"],
  ];
  $("#kpis").innerHTML = tiles.map(([l, v, n]) => `<div class="kpi"><div class="label">${l}</div><div class="value num">${v}</div><div class="note">${n}</div></div>`).join("");
}

// ------------------------------------------------------------------- map -----
function renderMap() {
  const days = D.daily.filter((d) => !d.future).map((d) => d.date);
  try {
    mapApi = createMap({ checklists: CL, observers: D.observers, days, venue: D.meta.venue, hotspots: D.hotspots });
  } catch (e) {
    $("#map").insertAdjacentHTML("afterbegin", `<p class="muted" style="padding:24px">The map needs WebGL, which this browser does not provide.</p>`);
    throw e;
  }
}

// ------------------------------------------------------------------ when -----
function renderWhen() {
  const m = D.meta;
  const congress = [m.event.congress_start, m.event.congress_end];
  let region = "merida";
  const years = m.baseline_years;
  const bumpLegend = () => legend($("#bump-legend"), [
    { label: "2026", color: cssVar("--role-attendee") },
    { label: `${years[0]}–${years[years.length - 1]} average`, color: cssVar("--base"), kind: "line" },
    { label: "range of earlier years", kind: "band" },
  ]);
  const drawBump = () => {
    bumpLegend();
    $("#bump-sub").textContent = region === "merida" ? "Mérida municipality (the host city)" : "Yucatán, Quintana Roo and Campeche";
    C.bump($("#chart-bump"), D.daily, region, congress);
  };
  chart(drawBump);
  chipGroup($("#effect-region"), { onChange: ([s]) => { region = s.region; drawBump(); } });

  const roleLegend = (el) => legend(el, ROLES.map((r) => ({ label: ROLE_SHORT[r], color: roleColor(r) })));
  chart(() => { roleLegend($("#who-legend")); C.whoPerDay($("#chart-who"), D.daily); });
  chart(() => { roleLegend($("#hour-legend")); C.hourly($("#chart-hour"), D.hourly, m.schedule); });

  const s = D.session;
  $("#skip-n").textContent = fmt(s.checklists);
  $("#skip-label").innerHTML = `attendee checklists overlapped talk sessions by 15 min or more, about <b>${fmt(s.hours)} hours</b> of birding by ${fmt(s.birders)} people while the talks were on. We won't tell.`;
  $("#venue-n").textContent = fmt(s.venue_checklists);
  $("#venue-label").textContent = `checklists within ${m.venue.near_km} km of the congress centre: coffee-break birding counts.`;
  const F = Object.fromEntries(CL.fields.map((f, i) => [f, i]));
  const att = CL.rows.filter((r) => D.observers[r[F.obs]]?.role === "attendee" && r[F.date] >= congress[0] && r[F.date] <= congress[1] && r[F.time]);
  const early = att.filter((r) => r[F.time] < "08:30");
  $("#dawn-n").textContent = pct(att.length ? early.length / att.length : null);
  $("#dawn-label").textContent = `of attendee checklists on congress days started before the 08:30 plenary.`;

  // attendees present per day
  const days = D.daily.filter((d) => !d.future);
  const present = days.map((d) => ({ date: d.date, congress: d.congress, n: D.arrivals.filter((a) => a.first_date <= d.date && a.last_date >= d.date).length }));
  chart(() => C.present($("#chart-present"), present));

  chart(() => {
    legend($("#acc-legend"), [{ label: "2026", color: cssVar("--role-attendee") }, { label: "earlier years, one line each", color: cssVar("--base"), kind: "line" }]);
    C.accumulation($("#chart-acc"), D.by_year, m.event.window_start);
  });
  const ty = D.by_year[String(parseDate(m.event.window_start).getUTCFullYear())];
  const past = Object.entries(D.by_year).filter(([y]) => y !== String(parseDate(m.event.window_start).getUTCFullYear())).map(([, v]) => v.total);
  if (ty && past.length) {
    $("#acc-sub").textContent = `${ty.total} species in the peninsula from ${dayLabel(m.event.window_start, false)} to ${dayLabel(m.last_day, false)}; earlier years: ${Math.min(...past)}–${Math.max(...past)} (validated eBird records; recent sightings still under review are not in yet).`;
  }
}

// --------------------------------------------------------------- species -----
function renderSpecies() {
  const sp = D.species;
  const isNew = sp.filter((s) => s.season === "new").length;
  const pending = sp.filter((s) => s.season === "pending").length;
  const yrs = `${D.meta.baseline_years[0]}–${D.meta.baseline_years.at(-1)}`;
  const tiles = [
    [fmt(D.kpi.species), "species reported", `${fmt(D.kpi.families)} families`],
    [fmt(D.kpi.notable_species), "rarities", "flagged by eBird and reported on fewer than 1 in 5 of these days in earlier years"],
    [D.meta.has_baseline === false ? "–" : fmt(isNew), "species new for the season", `validated records not reported on these dates in ${yrs}${pending ? `; ${pending} more under review` : ""}`],
    [fmt(sp.filter((s) => (s.n_events ?? s.n_checklists) === 1).length), "one-outing wonders", "reported on a single outing (shared copies count once)"],
  ];
  $("#species-tiles").innerHTML = tiles.map(([v, l, n]) => `<div class="card stat"><span class="value num">${v}</span><span class="label">${l}</span><span class="foot" style="margin:0">${n}</span></div>`).join("");

  const top = [...sp].sort((a, b) => b.freq - a.freq).slice(0, 25);
  chart(() => C.rankBars($("#chart-top"), top, {
    label: (d) => d.com_name, value: (d) => d.freq, format: (x) => pct(x),
    title: (d) => `${d.com_name}\n${pct(d.freq, 1)} of complete checklists\n${fmt(d.n_checklists)} checklists · ${fmt(d.n_observers)} birders`,
  }));

  // logo bird
  const L = D.logo || {};
  $("#logo-card").innerHTML = `
    <div class="logo-card">
      <img src="img/motmot.png" alt="Turquoise-browed Motmot, from the congress logo">
      <div>
        <div class="kicker">The logo bird</div>
        <h3><a href="${speciesUrl(L.species_code)}" target="_blank" rel="noopener">${esc(L.com_name || "Turquoise-browed Motmot")}</a></h3>
        <p class="sub"><i>${esc(L.sci_name || "Eumomota superciliosa")}</i></p>
        <div class="stat"><span class="value accent num">${fmt(L.n_checklists || 0)}</span><span class="label">checklists by ${fmt(L.n_observers || 0)} birders (${fmt(L.n_attendees || 0)} attendees), ${fmt(L.total_count || 0)} individuals counted</span></div>
      </div>
    </div>
    <div class="chart" id="chart-logo" style="min-height:70px;margin-top:10px"></div>
    <p class="foot">${L.first_dt ? `First of the window: ${dtLabel(L.first_dt.slice(0, 10), L.first_dt.slice(11, 16))} by ${esc(L.first_observer)}.` : ""} Bars: checklists per day.</p>`;
  const days = D.daily.filter((d) => !d.future);
  chart(() => C.spark($("#chart-logo"), D.logo_daily, days));

  // rarities: one line per species, location and day
  const seen = new Set();
  const rare = D.notable.filter((n) => {
    const k = `${n.species_code}|${n.loc_name}|${n.obs_dt.slice(0, 10)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  $("#rare-list").innerHTML = rare.length ? rare.map((n) => `
    <li><span class="sp"><a href="${speciesUrl(n.species_code)}" target="_blank" rel="noopener">${esc(n.com_name)}</a>${n.how_many > 1 ? ` <span class="muted">×${n.how_many}</span>` : ""}${n.obs_reviewed && n.obs_valid ? ` <span class="flag end" title="Reviewed and accepted by eBird reviewers">✓ accepted</span>` : ""}${n.has_media ? ` <span class="flag" title="With photo or audio">📷</span>` : ""}</span>
    <span class="when"><a href="${checklistUrl(n.sub_id)}" target="_blank" rel="noopener">${dtLabel(n.obs_dt.slice(0, 10), n.obs_dt.slice(11, 16))}</a></span>
    <span class="where">${esc(n.loc_name)} · ${esc(n.user_display_name)}</span></li>`).join("") : `<li class="muted">No eBird-flagged rarities yet.</li>`;

  // star birds: stacked photo / audio / video
  const kinds = [["n_photo", "Photos", "--media-photo"], ["n_audio", "Sound recordings", "--media-audio"], ["n_video", "Videos", "--media-video"]];
  chart(() => {
    legend($("#star-legend"), kinds.map(([, l, c]) => ({ label: l, color: cssVar(c) })));
    C.stackedRank($("#chart-star"), D.star || [], { label: (d) => d.com_name, kinds });
  });
  const k = D.kpi;
  $("#media-tiles").innerHTML = [
    [fmt(k.photos), "photos", `on ${fmt(k.media_checklists)} checklists`],
    [fmt(k.audio), "sound recordings", k.video ? `and ${fmt(k.video)} videos` : ""],
    [pct(k.checklists ? k.merlin / k.checklists : null), "of checklists ran Merlin Sound ID", `${fmt(k.merlin)} checklists`],
  ].map(([v, l, n]) => `<div class="stat"><span class="value num">${v}</span><span class="label">${l}</span><span class="foot" style="margin:0">${n}</span></div>`).join("");

  const fam = D.families.slice(0, 20);
  chart(() => C.rankBars($("#chart-fam"), fam, {
    label: (d) => (innerWidth < 520 && d.family.length > 24 ? `${d.family.slice(0, 23)}…` : d.family),
    value: (d) => d.n_species, marginLeft: innerWidth < 520 ? 150 : 190,
    title: (d) => `${d.family} (${d.sci})\n${d.n_species} species, ${fmt(d.n_records)} records`,
  }));
}

// -------------------------------------------------------------- endemics -----
function renderEndemics() {
  const nAtt = D.kpi.observers_attendee || 1;
  const sp = D.specialties;
  const counted = sp.filter((s) => !s.not_counted);
  $("#spec-score").textContent = `${counted.filter((s) => s.n_checklists).length} / ${counted.length}`;
  const status = { endemic: "Peninsula endemic", "near-endemic": "Near-endemic", cozumel: "Cozumel endemic" };
  // Shown but left out of the score (see Methods).
  const why = {
    sensitive: "hidden by eBird in Mexico (sensitive species): not counted",
    "possibly extinct": "possibly extinct, no confirmed record since 2004: not counted",
  };
  $("#spec-grid").innerHTML = sp.map((s) => `
    <div class="spec ${s.n_checklists ? "" : "miss"}${s.not_counted ? " hidden" : ""}">
      <span class="badge ${s.status === "cozumel" ? "cozumel" : s.status === "endemic" ? "endemic" : ""}">${status[s.status] || s.status}</span>
      <a class="nm" href="${speciesUrl(s.species_code)}" target="_blank" rel="noopener" style="color:var(--ink)">${esc(s.com_name)}</a>
      <span class="sci">${esc(s.sci_name)}</span>
      <span class="meta">${s.n_checklists ? `${fmt(s.n_checklists)} checklists · ${fmt(s.n_observers)} birders · ${fmt(s.n_attendees)} attendees${s.not_counted ? " · not counted" : ""}` : s.not_counted ? why[s.not_counted] || `${esc(s.not_counted)}: not counted` : "not reported yet"}</span>
      <div class="bar" title="${pct(s.n_attendees / nAtt)} of IOC attendees"><i style="width:${Math.min(100, (100 * s.n_attendees) / nAtt).toFixed(1)}%"></i></div>
    </div>`).join("");

  const L = D.lifers;
  const tiles = [
    [L.not_in_aba, "species never recorded in the USA or Canada", "near-certain lifers for North American birders"],
    [L.not_in_europe, "species never recorded in Europe", "near-certain lifers for European birders"],
    [L.neither, "species on neither list", "the Neotropical core of the congress list"],
  ];
  $("#lifer-tiles").innerHTML = tiles.map(([v, l, n]) => `<div class="card stat"><span class="value accent num">${fmt(v)}</span><span class="label">${l}</span><span class="foot" style="margin:0">${n}</span></div>`).join("");
}

// ----------------------------------------------------------- leaderboards ----
function renderLeaderboards() {
  const boards = [
    { key: "n_species", title: "Most species", unit: "species", fmt },
    { key: "n_complete", title: "Most complete checklists", unit: "checklists", fmt },
    { key: "hours", title: "Most hours in the field", unit: "hours", fmt: fmt1 },
    { key: "km", title: "Most kilometres", unit: "km", fmt: fmt1 },
    { key: "n_specialties", title: "Endemic hunters", unit: `of ${D.kpi.specialties_total ?? D.specialties.length} specialities`, fmt },
    { key: "n_media", title: "Paparazzi", unit: "photos, recordings and videos", fmt },
    { key: "best_list", title: "Big list", unit: "species on a single checklist", fmt },
    { key: "n_days", title: "Iron birders", unit: "days with a checklist", fmt },
    { key: "n_shared", title: "Social birders", unit: "shared checklists", fmt },
  ];
  let scope = "attendee";
  const draw = () => {
    const pool = D.observers.filter((o) => ranked(o) && (scope === "all" || o.role === "attendee"));
    $("#leaderboards").innerHTML = boards.map((b) => {
      const top = [...pool].sort((x, y) => (y[b.key] || 0) - (x[b.key] || 0) || (y.n_species - x.n_species)).slice(0, 10);
      const max = top[0]?.[b.key] || 1;
      if (!top.length || !top[0][b.key]) return `<div class="card"><h3>${b.title}</h3><p class="sub">${b.unit}</p><p class="muted small">Nobody yet.</p></div>`;
      return `<div class="card"><h3>${b.title}</h3><p class="sub">${b.unit}</p><ol class="lb">${top.map((o, i) => `
        <li><span class="rk">${i + 1}</span><span class="who">${roleDot(o.role)}${observerLink(o)}</span>
        <span class="barcell"><i style="width:${((100 * (o[b.key] || 0)) / max).toFixed(1)}%"></i></span>
        <span class="val num">${b.fmt(o[b.key] || 0)}</span></li>`).join("")}</ol></div>`;
    }).join("");
  };
  draw();
  chipGroup($("#lb-scope"), { onChange: ([s]) => { scope = s.scope; draw(); } });
  personalCard();
}

function personalCard() {
  const obs = D.observers.filter((o) => o.role !== "unknown");
  $("#me-names").innerHTML = obs.map((o) => `<option value="${esc(o.name)}"></option>`).join("");
  const rankOf = (o, key) => {
    const pool = obs.filter((x) => x.role === o.role);
    return 1 + pool.filter((x) => (x[key] || 0) > (o[key] || 0)).length;
  };
  const show = (name, final = false) => {
    const q = norm(name);
    const o = obs.find((x) => norm(x.name) === q);
    if (!o) {
      // Only complain once the name is finished, not after the first keystroke.
      $("#me-out").innerHTML = q && (final || q.length >= 4) && !obs.some((x) => norm(x.name).startsWith(q))
        ? `<p class="muted small">No checklist under that name in the window. Use your eBird display name.</p>` : "";
      return;
    }
    const pool = obs.filter((x) => x.role === o.role).length;
    const got = new Set(o.spec || []);
    const stat = (v, l) => `<div class="stat"><span class="value num">${v}</span><span class="label">${l}</span></div>`;
    $("#me-out").innerHTML = `
      <div class="me-name">${observerLink(o)} <span class="badge" style="color:var(--role-${o.role});border-color:var(--role-${o.role})">${o.attendee_source === "programme" ? "On the IOC programme" : o.attendee_source === "activity" ? "Probable IOC attendee" : ROLE_ONE[o.role]}</span></div>
      <p class="sub">${dayLabel(o.first_date, false)} – ${dayLabel(o.last_date, false)} · #${rankOf(o, "n_species")} of ${fmt(pool)} ${ROLE_SHORT[o.role].toLowerCase()} by species</p>
      <div class="me-grid">
        ${stat(fmt(o.n_species), "species")}
        ${stat(fmt(o.n_checklists), `checklists (${fmt(o.n_complete)} complete)`)}
        ${stat(fmt1(o.hours), "hours in the field")}
        ${stat(fmt1(o.km), "km walked at a birding pace")}
        ${stat(fmt(o.n_days), "days with a checklist")}
        ${stat(fmt(o.best_list), "species on your best list")}
        ${stat(`${got.size}/${D.kpi.specialties_total ?? D.specialties.length}`, "Yucatán specialities")}
        ${stat(fmt(o.n_neo), "species never recorded in the USA, Canada or Europe")}
      </div>
      <div class="me-spec">${D.specialties.filter((s) => !s.not_counted).map((s) => `<span class="${got.has(s.species_code) ? "got" : ""}">${got.has(s.species_code) ? "✓ " : ""}${esc(s.com_name)}</span>`).join("")}</div>`;
  };
  $("#me-search").addEventListener("input", (e) => show(e.target.value));
  $("#me-search").addEventListener("change", (e) => show(e.target.value, true));
}

// ---------------------------------------------------------------- records ----
function renderRecords() {
  const R = D.records;
  const obs = Object.fromEntries(D.observers.map((o) => [o.name, o]));
  const card = (ico, ttl, val, r, extra = "") => !r ? "" : `
    <div class="record"><div class="ttl"><span class="ico">${ico}</span>${ttl}</div>
      <div class="val num">${val}</div>
      <div class="who">${roleDot(obs[r.name]?.role)} ${observerLink(obs[r.name] || { name: r.name })}${r.with?.length ? ` <span class="muted small">with ${r.with.slice(0, 2).map(esc).join(", ")}${r.with.length > 2 ? ` +${r.with.length - 2}` : ""}</span>` : ""}</div>
      <div class="where"><a href="${checklistUrl(r.sub_id)}" target="_blank" rel="noopener">${dtLabel(r.obs_date, r.obs_time)}</a> · ${esc(r.loc_name)}${extra}</div></div>`;
  $("#records-grid").innerHTML = [
    card("📋", "Biggest list", `${R.biggest_list?.n_spp} species`, R.biggest_list, R.biggest_list?.duration_hrs ? ` · ${fmt1(R.biggest_list.duration_hrs)} h` : ""),
    card("⏱", "Marathon checklist", `${fmt1(R.longest?.duration_hrs)} hours`, R.longest, ` · ${R.longest?.n_spp} spp`),
    card("🥾", "Longest route", `${fmt1(R.farthest?.effort_distance_km)} km`, R.farthest, ` · ${R.farthest?.n_spp} spp`),
    card("⚡", "Fastest lister", `${fmt1(R.efficient?.rate)} spp/hour`, R.efficient, ` · ${R.efficient?.n_spp} spp in ${fmt1(R.efficient?.duration_hrs)} h`),
    card("🌅", "Dawn patrol", R.dawn?.obs_time, R.dawn, ` · ${R.dawn?.n_spp} spp`),
    card("🦉", "Night owl", R.owl?.obs_time, R.owl, ` · ${R.owl?.n_spp} spp`),
    card("👥", "Biggest party", `${R.party?.num_observers} observers`, R.party, ` · ${R.party?.n_spp} spp`),
    card("🏛", "Best venue-side list", `${R.venue_list?.n_spp} species`, R.venue_list, ` · ${fmt1(R.venue_list?.venue_km)} km from the venue`),
    R.flock ? `<div class="record"><div class="ttl"><span class="ico">🦩</span>Biggest flock</div><div class="val num">${fmt(R.flock.how_many)}</div>
      <div class="who">${esc(R.flock.com_name)} · ${roleDot(obs[R.flock.name]?.role)} ${observerLink(obs[R.flock.name] || { name: R.flock.name })}</div>
      <div class="where"><a href="${checklistUrl(R.flock.sub_id)}" target="_blank" rel="noopener">${dayLabel(R.flock.obs_date)}</a> · ${esc(R.flock.loc_name)}</div></div>` : "",
  ].join("");
}

// ------------------------------------------------------------------ geeky ----
function renderGeeky() {
  const k = D.kpi, g = D.groups || {};
  const breedN = (D.breeding || []).reduce((a, b) => a + b.n, 0);
  $("#geek-tiles").innerHTML = [
    [fmt(g.shared), "birding outings shared between several birders", `largest: ${fmt(g.biggest)} birders on one checklist`],
    [fmt(k.nocturnal), "nocturnal checklists", "owling and night listening"],
    [fmt(breedN), "breeding codes reported", (D.breeding || []).slice(0, 3).map((b) => `${b.code} ×${b.n}`).join(" · ")],
    [fmt(k.locations), "distinct locations", `${fmt(D.hotspots.filter((h) => h.is_hotspot).length)}+ hotspots among the busiest`],
  ].map(([v, l, n]) => `<div class="card stat"><span class="value num">${v}</span><span class="label">${l}</span><span class="foot" style="margin:0">${esc(n)}</span></div>`).join("");
  const platN = {};
  for (const p of D.platforms) { const l = METHODS[String(p.method).toLowerCase()] || p.method; platN[l] = (platN[l] || 0) + p.n; }
  const plat = Object.entries(platN).map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
  chart(() => C.rankBars($("#chart-platform"), plat, { label: (d) => d.label, value: (d) => d.n, marginLeft: 130 }));
  const prot = D.protocols.map((p) => ({ label: PROTOCOLS[p.protocol] || p.protocol, n: p.n }));
  chart(() => C.rankBars($("#chart-protocol"), prot, { label: (d) => d.label, value: (d) => d.n, marginLeft: 130 }));
  const party = D.party.map((p) => ({ label: p.size >= 10 ? "10+" : String(p.size), n: p.n }));
  chart(() => C.columns($("#chart-party"), party, { x: (d) => d.label, y: (d) => d.n, xLabel: "observers", title: (d) => `${d.label} observer(s): ${fmt(d.n)} checklists` }));
  const dur = D.durations.filter((d) => d.q >= 0).map((d) => ({ label: d.q >= 24 ? "6h+" : `${(d.q / 4).toFixed(2).replace(/\.?0+$/, "")}`, q: d.q, n: d.n }));
  chart(() => C.columns($("#chart-dur"), dur, { x: (d) => d.label, y: (d) => d.n, xLabel: "hours",
    tickFormat: (l) => (l === "6h+" || /^\d+$/.test(l) ? l : ""),
    title: (d) => `${d.q >= 24 ? "6 h or more" : `${d.q * 15}–${d.q * 15 + 15} min`}: ${fmt(d.n)} checklists` }));
  speciesTable();
}

function speciesTable() {
  const cols = [
    { key: "taxon_order", label: "#", n: true, render: (s, i) => i + 1 },
    { key: "com_name", label: "Species", render: (s) => `<a href="${speciesUrl(s.species_code)}" target="_blank" rel="noopener">${esc(s.com_name)}</a>${s.specialty ? '<span class="flag end" title="Yucatán speciality">E</span>' : ""}${s.rare ? '<span class="flag rare" title="Rarity: flagged by eBird and unusual on these dates">R</span>' : ""}${s.season === "new" ? '<span class="flag" title="New for the season: not reported on these dates in earlier years">★</span>' : s.season === "pending" ? '<span class="flag" title="Not reported on these dates in earlier years, and not yet validated by eBird reviewers">?</span>' : ""}<div class="sci">${esc(s.sci_name)}</div>` },
    { key: "family_com_name", label: "Family" },
    { key: "n_checklists", label: "Checklists", n: true, render: (s) => fmt(s.n_checklists) },
    { key: "freq", label: "Freq.", n: true, render: (s) => pct(s.freq, 1) },
    { key: "n_observers", label: "Birders", n: true, render: (s) => fmt(s.n_observers) },
    { key: "max_count", label: "Max count", n: true, render: (s) => fmt(s.max_count) },
    { key: "base_freq", label: "Usual?", n: true, render: (s) => pct(s.base_freq), title: "Share of days in the same window of earlier years with at least one report in the peninsula" },
    { key: "first_dt", label: "First reported", render: (s) => `${s.first_dt ? dayLabel(s.first_dt.slice(0, 10), false) : ""}<div class="sci" style="font-style:normal">${esc(s.first_observer || "")}</div>` },
  ];
  let sortKey = "taxon_order", dir = 1, q = "";
  const table = $("#sp-table");
  const draw = () => {
    const rows = D.species.filter((s) => !q || `${s.com_name} ${s.sci_name} ${s.family_com_name}`.toLowerCase().includes(q))
      .sort((a, b) => {
        const x = a[sortKey], y = b[sortKey];
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === "string" ? x.localeCompare(y) : x - y) * dir;
      });
    table.innerHTML = `<thead><tr>${cols.map((c) => `<th class="${c.n ? "n" : ""}" data-k="${c.key}" ${c.title ? `title="${c.title}"` : ""} ${sortKey === c.key ? `aria-sort="${dir > 0 ? "ascending" : "descending"}"` : ""}><button type="button" class="th-sort">${c.label}</button></th>`).join("")}</tr></thead>
      <tbody>${rows.map((s, i) => `<tr>${cols.map((c) => `<td class="${c.n ? "n num" : ""}">${c.render ? c.render(s, i) : esc(s[c.key])}</td>`).join("")}</tr>`).join("")}</tbody>`;
  };
  table.addEventListener("click", (e) => {
    const th = e.target.closest("th");
    if (!th) return;
    const k = th.dataset.k;
    if (k === sortKey) dir = -dir; else { sortKey = k; dir = ["com_name", "family_com_name", "taxon_order", "first_dt"].includes(k) ? 1 : -1; }
    draw();
  });
  $("#sp-search").addEventListener("input", (e) => { q = e.target.value.trim().toLowerCase(); draw(); });
  draw();
}

// ---------------------------------------------------------------- methods ----
function renderMethods() {
  const y = D.meta.baseline_years;
  $("#m-years").textContent = `${y[0]}–${y[y.length - 1]}`;
  const cov = D.meta.coverage || [];
  const ours = cov.reduce((a, c) => a + c.ours, 0), theirs = cov.reduce((a, c) => a + c.ebird_contributors, 0);
  $("#m-coverage").textContent = theirs
    ? `Summed over states and days, the checklists collected here come from ${fmt(ours)} birder-days, against ${fmt(theirs)} contributor-days in eBird's own statistics (${pct(ours / theirs)}). The gap comes from eBird's cap on the checklist feed and from checklists shared with people who have not yet accepted them.`
    : "";
  const src = D.kpi.attendee_source || {};
  $("#m-att").textContent = `now ${fmt(src.programme || 0)} from the programme, ${fmt(src.review || 0)} checked by hand and ${fmt(src.activity || 0)} from activity only`;
  const gen = new Date(D.meta.generated_at).toLocaleString("en-GB", { timeZone: D.meta.event.timezone });
  $("#m-generated").textContent = `Page data generated ${gen} (Mérida time).`;
}

// ------------------------------------------------------------- nav tabs -----
// The tab of the section in view is marked, so the top bar follows the page.
function setupNav() {
  const links = new Map([...document.querySelectorAll(".topbar nav a")].map((a) => [a.getAttribute("href").slice(1), a]));
  const targets = [...links.keys()].map((id) => document.getElementById(id)).filter(Boolean);
  const mark = (id) => links.forEach((a, k) => (k === id ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
  const update = () => {
    const y = window.scrollY + 120;
    let cur = null;
    for (const t of targets) if (t.offsetTop <= y) cur = t.id;
    if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 4) cur = targets[targets.length - 1]?.id;
    mark(cur);
  };
  window.addEventListener("scroll", update, { passive: true });
  update();
}

// ------------------------------------------------------------------ theme ----
function setupTheme() {
  $("#theme-toggle").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("theme", next);
    charts.forEach((f) => f());
    mapApi?.setTheme();
  });
}

main();
