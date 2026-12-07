// Data layer: loads data.json (attendee checklists only) and computes every count in the
// browser for the selected scope, so all pages can filter and re-rank freely.
//
//   view(scope)       -> V, memoized per scope ("congress" or "trip")
//   V.idx             checklist indices in scope (sorted by date/time)
//   V.days            day indices in scope (into D.days)
//   V.kpi             totals
//   V.species()       per species index: stats or null (not reported in scope)
//   V.observers()     per observer index: stats or null (index 0 = anonymous lists)
//   V.byDay(metric)   values aligned with V.days
//   V.byLoc(metric)   Map loc index -> value
//   metrics: checklists | species | birders | hours | birds | km

export let D = null;

export const SCOPES = {
  congress: { label: "Congress days", short: "Congress" },
  trip: { label: "Whole trip", short: "Whole trip" },
};
export const METRICS = {
  checklists: { label: "Checklists", unit: "checklists" },
  species: { label: "Species", unit: "species" },
  birders: { label: "Birders", unit: "birders" },
  hours: { label: "Hours", unit: "person-hours" },
  birds: { label: "Birds counted", unit: "birds" },
  km: { label: "Kilometres", unit: "km travelled" },   // once per outing, like birds
};

export async function load() {
  D = await fetch("data/data.json", { cache: "no-cache" }).then((r) => {
    if (!r.ok) throw new Error(`data.json: HTTP ${r.status}`);
    return r.json();
  });
  const m = D.meta;
  D.nCl = D.cl.sub.length;
  const [hh, mm] = (m.event.congress_start_time || "00:00").split(":").map(Number);
  D.congressStartMin = hh * 60 + mm;
  D.congressDays = D.days.map((d, i) => (d >= m.event.congress_start && d <= m.event.congress_end ? i : -1)).filter((i) => i >= 0);
  D.spByCode = new Map(D.species.map((s, i) => [s.c, i]));
  D.obsByName = new Map(D.observers.map((o, i) => [o.n, i]));
  // specialities in display order: endemics, Cozumel, near-endemics, then taxonomy
  const rank = { endemic: 0, cozumel: 1, "near-endemic": 2 };
  D.specialties = D.species.map((s, i) => i).filter((i) => D.species[i].st)
    .sort((a, b) => rank[D.species[a].st] - rank[D.species[b].st] || a - b);
  D.notableSet = new Set(D.notable.map(([c, s]) => c * 10000 + s));
  D.mediaByObs = new Map(D.media.map(([o, ph, au, vi]) => [o, [ph, au, vi]]));
  return D;
}

// ---- per-checklist helpers ------------------------------------------------------------
export const clSpecies = (i) => D.obs.sp.slice(D.obs.off[i], D.obs.off[i + 1]);
export const clNSpecies = (i) => D.obs.off[i + 1] - D.obs.off[i];
export const clBirds = (i) => {
  let s = 0;
  for (let k = D.obs.off[i]; k < D.obs.off[i + 1]; k++) if (D.obs.n[k] > 0) s += D.obs.n[k];
  return s;
};
export const clLoc = (i) => D.locs[D.cl.loc[i]];
export const clDate = (i) => D.days[D.cl.day[i]];
export const clTime = (i) => (D.cl.t[i] < 0 ? null : `${String(Math.floor(D.cl.t[i] / 60)).padStart(2, "0")}:${String(D.cl.t[i] % 60).padStart(2, "0")}`);
export const clHours = (i) => (D.cl.dur[i] > 0 ? D.cl.dur[i] / 60 : 0);
export const protoOf = (i) => D.protocols[D.cl.proto[i]];
// distance at a birding pace only: traveling protocol, at most 10 km/h (no driving lists)
export const clBirdingKm = (i) => (protoOf(i) === "P22" && D.cl.km[i] > 0 && D.cl.dur[i] > 0 && D.cl.km[i] <= (10 * D.cl.dur[i]) / 60 ? D.cl.km[i] : 0);
export const isNotable = (i, s) => D.notableSet.has(i * 10000 + s);
// complete stationary/traveling/area checklist: what records and reporting rates use
export const isProper = (i) => D.cl.comp[i] === 1 && ["P21", "P22", "P23"].includes(protoOf(i));
export const counted = (s) => !D.species[s].nc; // specialities hidden by eBird or possibly extinct are shown, not scored

export function inScope(i, scope) {
  if (scope === "trip") return true;
  const d = D.days[D.cl.day[i]], e = D.meta.event;
  if (d < e.congress_start || d > e.congress_end) return false;
  // the first day counts from the opening only (lists without a start time are left out)
  return d > e.congress_start || D.cl.t[i] >= D.congressStartMin;
}

// rarity in bits: how surprising a species is on these dates, from the share of days it was
// reported in earlier years anywhere in the peninsula (both scopes cover the whole peninsula)
export function histRate(s, scope) {
  const sp = D.species[s];
  return sp.hp;
}
export function rarityBits(s, scope) {
  const r = histRate(s, scope);
  if (r == null) return null;
  const nDays = scope === "congress" ? D.meta.base_days["MX-YUC"] : D.meta.base_days.peninsula;
  return Math.log2(1 / Math.max(r, 0.5 / (nDays || 1)));
}

// eBird rarity: flagged notable by eBird on a checklist in scope AND reported on fewer than
// 1 in 5 of these dates in earlier years (eBird also flags big counts and odd places for
// common birds). x = V.species()[s].
export function isRare(s, x, scope) {
  if (!(x?.notable > 0)) return false;
  const r = histRate(s, scope);
  return r == null || r < 0.2;
}

// ---- views --------------------------------------------------------------------------
const cache = {};
export function view(scope) {
  if (cache[scope]) return cache[scope];
  const idx = [];
  for (let i = 0; i < D.nCl; i++) if (inScope(i, scope)) idx.push(i);
  const days = scope === "congress" ? D.congressDays : D.days.map((_, i) => i);
  const V = { scope, idx, days };
  const memo = (k, f) => () => (V["_" + k] ??= f());

  V.kpi = (() => {
    const birders = new Set(), sp = new Set(), ev = new Map(), evKm = new Map(), locs = new Set();
    let hours = 0, complete = 0;
    for (const i of idx) {
      if (D.cl.obs[i] !== 0) birders.add(D.cl.obs[i]);
      for (const s of clSpecies(i)) sp.add(s);
      hours += clHours(i);
      evKm.set(D.cl.ev[i], Math.max(evKm.get(D.cl.ev[i]) || 0, clBirdingKm(i)));
      complete += D.cl.comp[i];
      locs.add(D.cl.loc[i]);
      const b = clBirds(i), e = D.cl.ev[i];
      ev.set(e, Math.max(ev.get(e) || 0, b));
    }
    let birds = 0, km = 0;
    for (const v of ev.values()) birds += v;
    for (const v of evKm.values()) km += v;
    const specTotal = D.specialties.filter(counted);
    return {
      checklists: idx.length, complete, species: sp.size, birders: birders.size, hours, km, birds,
      events: ev.size, locations: locs.size,
      families: new Set([...sp].map((s) => D.species[s].famSci)).size,
      specialties_found: specTotal.filter((s) => sp.has(s)).length, specialties_total: specTotal.length,
      specialties_all: D.specialties.length,
      anonymous: idx.filter((i) => D.cl.obs[i] === 0).length,
    };
  })();

  // birds and km once per outing: a flock (or a walk) on a shared checklist is not counted
  // once per observer
  function addMax(map, key, i, v) {
    const e = D.cl.ev[i];
    let m = map.get(key);
    if (!m) map.set(key, (m = new Map()));
    m.set(e, Math.max(m.get(e) || 0, v));
  }
  function aggregate(keyOf, metric) {
    const out = new Map();
    const sets = new Map(), birds = new Map();
    for (const i of idx) {
      const k = keyOf(i);
      if (k == null) continue;
      if (metric === "checklists") out.set(k, (out.get(k) || 0) + 1);
      else if (metric === "hours") out.set(k, (out.get(k) || 0) + clHours(i));
      else if (metric === "km") addMax(birds, k, i, clBirdingKm(i));
      else if (metric === "birds") addMax(birds, k, i, clBirds(i));
      else {
        let s = sets.get(k);
        if (!s) sets.set(k, (s = new Set()));
        if (metric === "species") for (const x of clSpecies(i)) s.add(x);
        else if (D.cl.obs[i] !== 0) s.add(D.cl.obs[i]);
      }
    }
    for (const [k, s] of sets) out.set(k, s.size);
    for (const [k, m] of birds) { let t = 0; for (const v of m.values()) t += v; out.set(k, t); }
    return out;
  }
  const dayCache = {}, locCache = {};
  V.byDay = (metric) => (dayCache[metric] ??= (() => {
    const m = aggregate((i) => D.cl.day[i], metric);
    return days.map((d) => m.get(d) || 0);
  })());
  V.byLoc = (metric, day = null) => {
    const key = `${metric}|${day}`;
    return (locCache[key] ??= aggregate((i) => (day == null || D.cl.day[i] === day ? D.cl.loc[i] : null), metric));
  };
  V.hourly = memo("hourly", () => {
    const h = new Array(24).fill(0);
    for (const i of idx) if (D.cl.t[i] >= 0) h[Math.floor(D.cl.t[i] / 60)]++;
    return h;
  });

  V.species = memo("species", () => {
    const st = new Array(D.species.length).fill(null);
    for (const i of idx) {
      const o = D.cl.obs[i];
      for (let k = D.obs.off[i]; k < D.obs.off[i + 1]; k++) {
        const s = D.obs.sp[k];
        let x = st[s];
        if (!x) x = st[s] = { i: s, n: 0, comp: 0, birders: new Set(), ev: new Map(), first: i, days: new Set(), locs: new Set(), ph: 0, au: 0, vi: 0, maxN: 0, notable: 0 };
        x.n++;
        x.comp += D.cl.comp[i];
        if (o !== 0) x.birders.add(o);
        const c = D.obs.n[k];
        if (c > 0) { x.ev.set(D.cl.ev[i], Math.max(x.ev.get(D.cl.ev[i]) || 0, c)); x.maxN = Math.max(x.maxN, c); }
        x.days.add(D.cl.day[i]);
        x.locs.add(D.cl.loc[i]);
        const md = D.mediaByObs.get(k);
        if (md) { x.ph += md[0]; x.au += md[1]; x.vi += md[2]; }
        if (isNotable(i, s)) x.notable++;
      }
    }
    for (const x of st) {
      if (!x) continue;
      x.nb = x.birders.size;
      x.ind = 0;
      for (const v of x.ev.values()) x.ind += v;
      x.rate = V.kpi.complete ? x.comp / V.kpi.complete : 0;
      x.media = x.ph + x.au + x.vi;
      x.bits = rarityBits(x.i, scope);
      x.twitch = x.bits == null ? null : x.nb * x.bits;
    }
    return st;
  });

  V.observers = memo("observers", () => {
    const st = new Array(D.observers.length).fill(null);
    for (const i of idx) {
      const o = D.cl.obs[i];
      let x = st[o];
      if (!x) x = st[o] = { i: o, n: 0, comp: 0, species: new Set(), hours: 0, km: 0, birds: 0, days: new Set(), events: new Set(), media: 0, mediaSp: new Set(), best: i, first: i, last: i, merlin: 0 };
      x.n++;
      x.comp += D.cl.comp[i];
      for (let k = D.obs.off[i]; k < D.obs.off[i + 1]; k++) {
        x.species.add(D.obs.sp[k]);
        const md = D.mediaByObs.get(k);
        if (md && md[0] + md[1] + md[2] > 0) { x.media += md[0] + md[1] + md[2]; x.mediaSp.add(D.obs.sp[k]); }
      }
      x.birds += clBirds(i);
      x.hours += clHours(i);
      x.km += clBirdingKm(i);
      x.days.add(D.cl.day[i]);
      x.events.add(D.cl.ev[i]);
      x.merlin += D.cl.merlin[i];
      if (isProper(i) && clNSpecies(i) > clNSpecies(x.best)) x.best = i;
      x.last = i;
    }
    for (const x of st) {
      if (!x) continue;
      x.nsp = x.species.size;
      x.spec = D.specialties.filter((s) => counted(s) && x.species.has(s));
      x.mediasp = x.mediaSp.size;
      x.ndays = x.days.size;
    }
    return st;
  });
  return (cache[scope] = V);
}

// checklists that shared one outing with checklist i (eBird group or same place/start/effort)
export function outingMates(i) {
  const e = D.cl.ev[i], out = [];
  for (let j = 0; j < D.nCl; j++) if (D.cl.ev[j] === e && j !== i) out.push(j);
  return out;
}
