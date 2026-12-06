// MapLibre map of every checklist, with a day slider, role filter and heat mode.
import { ROLES, ROLE_SHORT, cssVar, roleColor, dayLabel, dtLabel, esc, fmt, fmt1, checklistUrl, $, chipGroup, roleDot } from "./util.js";

const STYLE = { dark: "https://tiles.openfreemap.org/styles/dark", light: "https://tiles.openfreemap.org/styles/positron" };
const PENINSULA = [[-92.6, 17.7], [-86.6, 21.75]];

export function createMap({ checklists, observers, days, venue, hotspots }) {
  const F = Object.fromEntries(checklists.fields.map((f, i) => [f, i]));
  const dayIndex = Object.fromEntries(days.map((d, i) => [d, i + 1]));
  const features = checklists.rows.map((r, i) => {
    const o = observers[r[F.obs]] || {};
    return {
      type: "Feature", id: i,
      geometry: { type: "Point", coordinates: [r[F.lng], r[F.lat]] },
      properties: { i, role: o.role || "unknown", spp: r[F.spp] || 0, d: dayIndex[r[F.date]] || 0 },
    };
  });
  const geo = { type: "FeatureCollection", features };

  // ---- busiest locations ---------------------------------------------------------
  // Buttons, so the list also works from the keyboard.
  $("#loc-list").innerHTML = hotspots.slice(0, 25).map((h, k) =>
    `<li><button type="button" data-k="${k}" aria-label="Zoom to ${esc(h.name)}"><span class="rk">${k + 1}</span><span class="nm" title="${esc(h.name)}">${esc(h.name)}</span><span class="ct">${fmt(h.n_checklists)} · ${h.n_species} spp</span></button></li>`).join("");
  $("#loc-list").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-k]");
    if (!btn) return;
    const h = hotspots[Number(btn.dataset.k)];
    map?.flyTo({ center: [h.lng, h.lat], zoom: 13.5, speed: 1.4 });
  });

  let map = null;
  const state = { day: 0, roles: new Set(ROLES), mode: "points", timer: null };
  const theme = () => document.documentElement.getAttribute("data-theme") || "dark";

  map = new maplibregl.Map({
    container: "map", style: STYLE[theme()], bounds: PENINSULA,
    fitBoundsOptions: { padding: 30 }, attributionControl: { compact: true }, cooperativeGestures: true,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  map.scrollZoom.setWheelZoomRate(1 / 300);

  // Venue marker (HTML, survives style changes)
  const vEl = document.createElement("div");
  vEl.className = "venue-marker";
  vEl.innerHTML = `<img src="img/ioc2026-mark.png" alt="">`;
  vEl.title = venue.name;
  new maplibregl.Marker({ element: vEl }).setLngLat([venue.lng, venue.lat])
    .setPopup(new maplibregl.Popup({ offset: 18 }).setHTML(`<div class="pop"><h4>${esc(venue.name)}</h4><div class="row">Congress venue · the ring is ${venue.near_km} km</div></div>`))
    .addTo(map);

  function circle(lng, lat, km, n = 72) {
    const pts = [];
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * 2 * Math.PI;
      pts.push([lng + (km / (111.32 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (km / 110.57) * Math.sin(a)]);
    }
    return { type: "Feature", geometry: { type: "Polygon", coordinates: [pts] } };
  }

  function filter() {
    // Anonymous eBirder lists (role "unknown") stay visible in grey whatever the chips say.
    const f = ["all", ["any", ["==", ["get", "role"], "unknown"], ["in", ["get", "role"], ["literal", [...state.roles]]]]];
    if (state.day > 0) f.push(["==", ["get", "d"], state.day]);
    return f;
  }

  function addLayers() {
    const surface = cssVar("--surface");
    if (!map.getSource("cl")) map.addSource("cl", { type: "geojson", data: geo });
    if (!map.getSource("venue")) map.addSource("venue", { type: "geojson", data: circle(venue.lng, venue.lat, venue.near_km) });
    map.addLayer({ id: "venue-ring", type: "line", source: "venue", paint: { "line-color": cssVar("--accent"), "line-width": 1.5, "line-opacity": 0.8 } });
    map.addLayer({
      id: "cl-heat", type: "heatmap", source: "cl", filter: filter(),
      layout: { visibility: state.mode === "heat" ? "visible" : "none" },
      paint: {
        "heatmap-weight": ["interpolate", ["linear"], ["get", "spp"], 0, 0.3, 60, 1],
        "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 12, 2],
        "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 5, 8, 12, 26],
        "heatmap-opacity": 0.85,
        // dark map: glow to near-white; light map: deepen to dark red so peaks stay visible
        "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"],
          0, "rgba(19,163,182,0)", 0.15, "rgba(19,163,182,0.35)", 0.4, "#13a3b6", 0.7, "#e0814f",
          1, theme() === "light" ? "#8f1d0e" : "#fff3d6"],
      },
    });
    map.addLayer({
      id: "cl-dots", type: "circle", source: "cl", filter: filter(),
      layout: { visibility: state.mode === "points" ? "visible" : "none", "circle-sort-key": ["get", "spp"] },
      paint: {
        "circle-color": ["match", ["get", "role"], ...ROLES.flatMap((r) => [r, roleColor(r)]), "#888"],
        "circle-radius": ["interpolate", ["linear"], ["zoom"],
          5, ["interpolate", ["linear"], ["sqrt", ["get", "spp"]], 0, 2, 10, 6],
          12, ["interpolate", ["linear"], ["sqrt", ["get", "spp"]], 0, 4, 10, 13]],
        "circle-stroke-color": surface, "circle-stroke-width": 1, "circle-opacity": 0.85,
      },
    });
  }

  map.on("load", addLayers);

  map.on("click", "cl-dots", (e) => {
    const feats = map.queryRenderedFeatures(e.point, { layers: ["cl-dots"] });
    const items = feats.slice(0, 6).map((f) => checklists.rows[f.properties.i]);
    const first = items[0];
    const loc = checklists.locs[first[F.loc]];
    const html = `<div class="pop"><h4>${esc(loc)}</h4>${items.map((r) => {
      const o = observers[r[F.obs]] || {};
      return `<div class="row">${roleDot(o.role)} <a href="${checklistUrl(r[F.sub])}" target="_blank" rel="noopener">${dtLabel(r[F.date], r[F.time])}</a> · ${esc(o.name || "?")} · <b>${r[F.spp]}</b> spp${r[F.hrs] ? ` · ${fmt1(r[F.hrs])} h` : ""}</div>`;
    }).join("")}${feats.length > 6 ? `<div class="row">+${feats.length - 6} more here</div>` : ""}</div>`;
    new maplibregl.Popup({ maxWidth: "360px" }).setLngLat(e.lngLat).setHTML(html).addTo(map);
  });
  map.on("mouseenter", "cl-dots", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "cl-dots", () => (map.getCanvas().style.cursor = ""));

  function apply() {
    for (const id of ["cl-dots", "cl-heat"]) if (map.getLayer(id)) map.setFilter(id, filter());
    if (map.getLayer("cl-dots")) {
      map.setLayoutProperty("cl-dots", "visibility", state.mode === "points" ? "visible" : "none");
      map.setLayoutProperty("cl-heat", "visibility", state.mode === "heat" ? "visible" : "none");
    }
    const n = features.filter((f) => (f.properties.role === "unknown" || state.roles.has(f.properties.role)) && (state.day === 0 || f.properties.d === state.day)).length;
    const lbl = state.day === 0 ? "All days" : dayLabel(days[state.day - 1]);
    $("#day-label").textContent = `${lbl} · ${fmt(n)}`;
    slider.setAttribute("aria-valuetext", `${lbl}, ${fmt(n)} checklists`);
  }

  // ---- controls -------------------------------------------------------------
  const slider = $("#day-slider");
  slider.max = String(days.length);
  slider.addEventListener("input", () => { state.day = Number(slider.value); apply(); });
  const play = $("#play");
  play.addEventListener("click", () => {
    if (state.timer) { stop(); return; }
    play.textContent = "❚❚";
    play.setAttribute("aria-label", "Pause");
    if (state.day === 0 || state.day >= days.length) state.day = 0;
    state.timer = setInterval(() => {
      state.day = state.day >= days.length ? 0 : state.day + 1;
      slider.value = String(state.day);
      apply();
      if (state.day === 0) stop();
    }, 1100);
  });
  function stop() {
    clearInterval(state.timer);
    state.timer = null;
    play.textContent = "▶";
    play.setAttribute("aria-label", "Play day by day");
  }
  for (const [id, mode] of [["#mode-points", "points"], ["#mode-heat", "heat"]]) {
    $(id).addEventListener("click", () => {
      state.mode = mode;
      $("#mode-points").setAttribute("aria-pressed", String(mode === "points"));
      $("#mode-heat").setAttribute("aria-pressed", String(mode === "heat"));
      apply();
    });
  }
  const chips = $("#role-chips");
  chips.innerHTML = ROLES.map((r) => `<button class="chip" data-role="${r}" aria-pressed="true"><span class="sw" style="background:var(--role-${r})"></span>${ROLE_SHORT[r]}</button>`).join("");
  chipGroup(chips, { multi: true, onChange: (sel) => { state.roles = new Set(sel.map((s) => s.role)); apply(); } });

  apply();
  return {
    setTheme() {
      map.setStyle(STYLE[theme()]);
      map.once("style.load", () => { addLayers(); apply(); });
    },
    resize() { map.resize(); },
  };
}
