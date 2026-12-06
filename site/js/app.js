// Entry point: loads the data, routes between pages (#/dashboard, #/species, #/birders,
// #/data), keeps the scope switch (whole trip, or congress days only) and the info dialog.
import { D, load, view, SCOPES } from "./store.js";
import { $, $$, esc, fmt, dayLabel } from "./util.js";
import * as dashboard from "./pages/dashboard.js";
import * as species from "./pages/species.js";
import * as birders from "./pages/birders.js";
import * as data from "./pages/data.js";

const PAGES = { dashboard, species, birders, data };
const mounted = new Set();
// storage can be blocked (privacy settings): the site then just forgets the choices
const saved = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* not stored */ } },
};
// the whole trip is the default view; "congress days only" is the secondary one
let current = null, scope = saved.get("congressOnly") === "1" ? "congress" : "trip";

function parseHash() {
  const h = location.hash.replace(/^#\/?/, "");
  const [path, q = ""] = h.split("?");
  return { page: Object.hasOwn(PAGES, path) ? path : "dashboard", params: new URLSearchParams(q) };
}
export function go(page, params = {}) {
  const q = new URLSearchParams(params).toString();
  location.hash = `#/${page}${q ? "?" + q : ""}`;
}

function ctx(changed) {
  const { page, params } = parseHash();
  return { D, V: view(scope), scope, params, page, changed, go };
}

function show(changed) {
  const { page } = parseHash();
  const mod = PAGES[page];
  const el = $(`#page-${page}`);
  if (current !== page) {
    $$(".page").forEach((p) => (p.hidden = p !== el));
    $$(".topbar nav a").forEach((a) => a.setAttribute("aria-current", a.dataset.page === page ? "page" : "false"));
    document.body.dataset.page = page;
    document.title = `${mod.title} · IOC 2026 × eBird`;
    window.scrollTo(0, 0);
  }
  try {
    if (!mounted.has(page)) { mod.mount(el, ctx("mount")); mounted.add(page); changed = "mount"; }
    mod.render(ctx(current !== page && changed !== "mount" ? "page" : changed));
  } catch (e) {
    console.error(`${page} failed`, e);
    mounted.delete(page);   // mount again on the next visit
    el.innerHTML = `<p class="err">This page could not be drawn (${esc(e.message)}).</p>`;
  }
  current = page;
}

function setScope(s) {
  scope = s;
  saved.set("congressOnly", s === "congress" ? "1" : "0");
  $("#congress-only").checked = s === "congress";
  document.body.dataset.scope = s;
  show("scope");
}

// ---- info dialog: what the current page shows and how it is counted -------------------
function openInfo() {
  const { page } = parseHash();
  const c = ctx("info");
  $("#info-title").textContent = `About: ${PAGES[page].title}`;
  $("#info-body").innerHTML = (PAGES[page].info?.(c) || "") + common(c);
  $("#info").showModal();
}
function common({ D }) {
  const m = D.meta, a = m.attendees, e = m.event;
  const gen = new Date(m.generated_at).toLocaleString("en-GB", { timeZone: e.timezone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return `
  <h3>Whose data?</h3>
  <p>Only IOC attendees. eBird does not know who registered for the congress, so eBird display names are matched to the ${fmt(a.participants)} presenters and authors in the congress programme and abstract books (allowing for accents, middle names, double surnames, nicknames and initials): <b>${fmt(a.programme)}</b> attendees. <b>${fmt(a.review)}</b> more were checked one by one from their activity and the people they shared checklists with${a.activity ? `, and ${fmt(a.activity)} come from activity alone (in Mérida on two congress days, or birding by the venue)` : ""}. Partners and friends who only joined a trip are left out. "Anonymous eBirder" lists (people who hide their name) are kept when they are a shared copy of an attendee's outing or were made by the venue during the congress (${fmt(a.anonymous_lists)} lists); they count for checklists and species, never for a person.</p>
  <h3>Whole trip, or congress days only</h3>
  <p>By default everything counts the <b>whole trip</b>: from ${dayLabel(e.window_start, false)}, the start of the earliest attendee's trip, to ${dayLabel(m.last_day, false)}. The <b>Congress days only</b> switch (top right) keeps the congress itself: ${dayLabel(e.congress_start, false)} from ${esc(e.congress_start_time)} (the evening opening; earlier lists that day, and lists without a start time, are left out) to ${dayLabel(e.congress_end, false)}. Both cover every attendee checklist in Yucatán, Quintana Roo and Campeche.</p>
  <h3>Data</h3>
  <p>From the <a href="https://documenter.getpostman.com/view/664302/S1ENwy59" target="_blank" rel="noopener">eBird API 2.0</a> (Cornell Lab of Ornithology): every checklist of the window, its content, and eBird's notable sightings. Data generated ${esc(gen)} (Mérida time). Code: <a href="https://github.com/Rafnuss/ioc2026-ebird" target="_blank" rel="noopener">github.com/Rafnuss/ioc2026-ebird</a>. Built for fun during the congress; not an official IOC or eBird product.</p>
  <p>Species that eBird marks as sensitive are left out of its public data, so they are missing here and a birder's total can be a species or two below eBird's.</p>
  <p>Illustrations: <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener">Bird Album / huashu-bird-sticker</a>, CC BY 4.0. Maps: © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors, OpenFreeMap.</p>`;
}

function setupTheme() {
  $("#theme-toggle").addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    saved.set("theme", next);
    show("theme");
  });
}

async function main() {
  try {
    await load();
  } catch (e) {
    $("#loading").innerHTML = `<p class="err">Could not load the data (${esc(e.message)}). Run <code>python -m pipeline</code> first.</p>`;
    return;
  }
  $("#loading").hidden = true;
  const e = D.meta.event;
  $("#scope").title = `Off: the whole trip, ${dayLabel(e.window_start, false)} – ${dayLabel(D.meta.last_day, false)}. On: the congress only, ${dayLabel(e.congress_start, false)} from ${e.congress_start_time} (the opening) to ${dayLabel(e.congress_end, false)}. Both anywhere in the Yucatán Peninsula.`;
  // sticky offsets follow the real top-bar height (it wraps on narrow screens, and scrolls
  // away on phones)
  const bar = $(".topbar");
  new ResizeObserver(() => {
    const h = getComputedStyle(bar).position === "sticky" ? bar.offsetHeight : 0;
    document.documentElement.style.setProperty("--topbar-h", `${h}px`);
  }).observe(bar);
  $("#congress-only").checked = scope === "congress";
  document.body.dataset.scope = scope;
  $("#congress-only").addEventListener("change", (e) => setScope(e.target.checked ? "congress" : "trip"));
  $("#info-btn").addEventListener("click", openInfo);
  $("#info-close").addEventListener("click", () => $("#info").close());
  $("#info").addEventListener("click", (e) => { if (e.target === $("#info")) $("#info").close(); });
  setupTheme();
  window.addEventListener("hashchange", () => show("params"));
  let t;
  window.addEventListener("resize", () => { clearTimeout(t); t = setTimeout(() => show("resize"), 200); });
  show("mount");
}

main();
