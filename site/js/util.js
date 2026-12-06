// Small helpers shared by the dashboard modules.

export const ROLES = ["attendee", "visitor", "regular"];
export const ROLE_LABEL = {
  attendee: "Probable IOC attendees",
  visitor: "Other visitors",
  regular: "Regular local birders",
};
export const ROLE_SHORT = { attendee: "Attendees", visitor: "Visitors", regular: "Regulars" };
// one person (badges, tooltips on a single dot)
export const ROLE_ONE = { attendee: "Probable IOC attendee", visitor: "Other visitor", regular: "Regular local birder" };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
export function roleColor(role) {
  return cssVar(`--role-${role}`);
}

const nf = new Intl.NumberFormat("en-US");
export const fmt = (x) => (x == null || Number.isNaN(x) ? "–" : nf.format(Math.round(x)));
export const fmt1 = (x) => (x == null ? "–" : new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(x));
export const pct = (x, d = 0) => (x == null ? "–" : `${(x * 100).toFixed(d)}%`);

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function parseDate(iso) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
export function dayLabel(iso, withDow = true) {
  const d = parseDate(iso);
  const s = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return withDow ? `${DAYS[d.getUTCDay()]} ${s}` : s;
}
export function dtLabel(date, time) {
  return `${dayLabel(date)}${time ? ` · ${time}` : ""}`;
}

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export const checklistUrl = (sub) => `https://ebird.org/checklist/${encodeURIComponent(sub)}`;
export const speciesUrl = (code) => `https://ebird.org/species/${encodeURIComponent(code ?? "")}`;
export const profileUrl = (handle) => (handle ? `https://ebird.org/profile/${encodeURIComponent(handle)}` : null);

export function observerLink(o) {
  if (!o) return "–";
  const url = profileUrl(o.profile_handle);
  return url
    ? `<a href="${url}" target="_blank" rel="noopener">${esc(o.name)}</a>`
    : `<span class="nm">${esc(o.name)}</span>`;
}

export function roleDot(role) {
  if (!ROLE_ONE[role]) return `<span class="role-dot" style="background:var(--ink-3)" role="img" aria-label="Anonymous" title="Anonymous"></span>`;
  return `<span class="role-dot" style="background:var(--role-${role})" role="img" aria-label="${ROLE_ONE[role]}" title="${ROLE_ONE[role]}"></span>`;
}

// Chip group behaving like radio buttons (single) or toggles (multi).
export function chipGroup(el, { multi = false, onChange }) {
  el.addEventListener("click", (e) => {
    const b = e.target.closest(".chip");
    if (!b || !el.contains(b)) return;
    if (multi) {
      b.setAttribute("aria-pressed", b.getAttribute("aria-pressed") === "true" ? "false" : "true");
      if (!$$(".chip[aria-pressed=true]", el).length) b.setAttribute("aria-pressed", "true");
    } else {
      $$(".chip", el).forEach((c) => c.setAttribute("aria-pressed", c === b ? "true" : "false"));
    }
    onChange($$(".chip[aria-pressed=true]", el).map((c) => c.dataset));
  });
}

export function legend(el, items) {
  el.innerHTML = items
    .map((it) => `<span><i class="${it.kind || ""}" style="${it.kind === "band" ? "" : `background:${it.color}`}"></i>${esc(it.label)}</span>`)
    .join("");
}
