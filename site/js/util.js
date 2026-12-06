// Small helpers shared by every page.
import { D } from "./store.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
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

// Bird illustrations: huashu-bird-sticker on jsDelivr, raw GitHub as fallback.
const CDN = "https://cdn.jsdelivr.net/gh/alchaincyf/huashu-bird-sticker@main/";
const RAW = "https://raw.githubusercontent.com/alchaincyf/huashu-bird-sticker/main/";
export function stickerImg(s, cls = "sticker") {
  const sp = D.species[s];
  if (!sp?.img) return `<div class="${cls} none" aria-hidden="true"></div>`;
  return `<img class="${cls}" src="${CDN}${sp.img}" alt="${esc(sp.en)}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='${RAW}${sp.img}'">`;
}
export function stickerCredit(s) {
  const sp = D.species[s];
  if (!sp?.img) return "";
  return `Illustration: <a href="${sp.page}" target="_blank" rel="noopener">Bird Album</a> / <a href="https://github.com/alchaincyf/huashu-bird-sticker" target="_blank" rel="noopener">huashu-bird-sticker</a>, CC BY 4.0 (AI-drawn)`;
}

// A species name that opens its card on the Species page (any page, any chart label).
export function spLink(s, text) {
  const sp = D.species[s];
  return `<a class="sp-link" href="#/species?sp=${encodeURIComponent(sp.c)}" data-sp="${sp.c}">${esc(text ?? sp.en)}</a>`;
}
export function observerLink(o) {
  const ob = D.observers[o];
  if (!ob) return "–";
  if (o === 0) return `<span class="nm anon" title="Lists shared with attendees or made at the venue, by people who hide their name">Anonymous eBirder</span>`;
  const url = profileUrl(ob.h);
  return url ? `<a href="${url}" target="_blank" rel="noopener">${esc(ob.n)}</a>` : `<span class="nm">${esc(ob.n)}</span>`;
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
// chips HTML from [[value, label], ...]
export const chips = (key, items, cur) => items.map(([v, l]) => `<button class="chip" data-${key}="${v}" aria-pressed="${v === cur}">${l}</button>`).join("");

export function legend(el, items) {
  el.innerHTML = items
    .map(({ label, color, kind = "sq" }) => `<span><i class="${kind}" style="background:${color}"></i>${esc(label)}</span>`)
    .join("");
}

export function downloadCsv(name, header, rows) {
  const q = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const blob = new Blob([[header, ...rows].map((r) => r.map(q).join(",")).join("\n")], { type: "text/csv" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// Switch the scope from any page (the switch in the top bar does the rest).
export function setScope(s) {
  const box = document.getElementById("congress-only");
  if (!box || box.checked === (s === "congress")) return;
  box.checked = s === "congress";
  box.dispatchEvent(new Event("change"));
}
