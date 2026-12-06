// MapLibre map for the dashboard: one bubble per location sized by the chosen metric,
// the Mérida municipality outline (the congress scope) and the venue.
import { cssVar, esc } from "./util.js";

const STYLE = { dark: "https://tiles.openfreemap.org/styles/dark", light: "https://tiles.openfreemap.org/styles/positron" };
const PENINSULA = [[-92.6, 17.7], [-86.6, 21.75]];
const theme = () => document.documentElement.getAttribute("data-theme") || "dark";

function bounds(coords) {
  let a = [180, 90], b = [-180, -90];
  for (const [x, y] of coords) { a = [Math.min(a[0], x), Math.min(a[1], y)]; b = [Math.max(b[0], x), Math.max(b[1], y)]; }
  return [a, b];
}

// el: container; shape: GeoJSON geometry of the host municipality; venue: {name, lat, lng, near_km};
// popup(locIndex) -> HTML; onPick(locIndex) when a bubble is clicked.
export function createMap(el, { shape, venue, popup }) {
  let rows = [], data = { type: "FeatureCollection", features: [] };
  let pop = null, selL = null, applied = theme(), lastFit = null;
  const hostBounds = shape ? bounds(shape.coordinates[0]) : PENINSULA;

  const map = new maplibregl.Map({
    container: el, style: STYLE[theme()], bounds: hostBounds,
    fitBoundsOptions: { padding: 24 }, attributionControl: { compact: true }, cooperativeGestures: true,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  // back to the whole scope after zooming around
  map.addControl({
    onAdd() {
      const box = document.createElement("div");
      box.className = "maplibregl-ctrl maplibregl-ctrl-group";
      box.innerHTML = `<button type="button" class="map-reset" title="Show the whole area" aria-label="Show the whole area"><svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7V3h4M13 3h4v4M17 13v4h-4M7 17H3v-4"/></svg></button>`;
      box.firstChild.addEventListener("click", () => { pop?.remove(); lastFit?.(); });
      return box;
    },
    onRemove() {},
  }, "top-right");
  map.scrollZoom.setWheelZoomRate(1 / 300);
  map.on("error", (e) => console.warn("map:", e?.error?.message || e));

  // venue marker (HTML, survives style changes)
  const vEl = document.createElement("div");
  vEl.className = "venue-marker";
  vEl.innerHTML = `<img src="img/ioc2026-mark.png" alt="">`;
  vEl.title = venue.name;
  new maplibregl.Marker({ element: vEl }).setLngLat([venue.lng, venue.lat])
    .setPopup(new maplibregl.Popup({ offset: 14 }).setHTML(`<div class="pop"><h4>${esc(venue.name)}</h4><div class="row">Congress venue</div></div>`))
    .addTo(map);

  function addLayers() {
    const surface = cssVar("--surface"), series = cssVar("--series"), gold = cssVar("--gold"), hi = cssVar("--highlight");
    if (shape && !map.getSource("host")) map.addSource("host", { type: "geojson", data: { type: "Feature", geometry: shape, properties: {} } });
    if (!map.getSource("locs")) map.addSource("locs", { type: "geojson", data });
    if (shape) {
      map.addLayer({ id: "host-fill", type: "fill", source: "host", paint: { "fill-color": gold, "fill-opacity": 0.06 } });
      map.addLayer({ id: "host-line", type: "line", source: "host", paint: { "line-color": gold, "line-width": 1.6, "line-dasharray": [3, 2], "line-opacity": 0.9 } });
    }
    map.addLayer({
      id: "locs", type: "circle", source: "locs",
      // small bubbles on top of big ones, the open place on top of all
      layout: { "circle-sort-key": ["case", ["boolean", ["get", "sel"], false], 1e9, ["-", 0, ["get", "v"]]] },
      paint: {
        "circle-color": ["case", ["boolean", ["get", "sel"], false], hi, series],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, ["*", 0.55, ["get", "r"]], 10, ["get", "r"], 14, ["*", 1.7, ["get", "r"]]],
        "circle-opacity": ["case", ["boolean", ["get", "sel"], false], 0.95, 0.78],
        "circle-stroke-color": ["case", ["boolean", ["get", "sel"], false], cssVar("--ink"), surface],
        "circle-stroke-width": ["case", ["boolean", ["get", "sel"], false], 2, 1.2],
      },
    });
  }
  map.on("load", addLayers);

  map.on("click", "locs", (e) => {
    const f = e.features?.[0];
    if (f) open(f.properties.l, f.geometry.coordinates);
  });
  map.on("mouseenter", "locs", () => (map.getCanvas().style.cursor = "pointer"));
  map.on("mouseleave", "locs", () => (map.getCanvas().style.cursor = ""));

  // the open location is drawn highlighted; its popup follows the day and scope
  function paint() {
    const max = Math.max(1, ...rows.map((r) => r.v));
    data = {
      type: "FeatureCollection",
      features: rows.filter((r) => r.v > 0).map((r) => ({
        type: "Feature", geometry: { type: "Point", coordinates: [r.lng, r.lat] },
        properties: { l: r.l, v: r.v, r: 2.5 + 20 * Math.sqrt(r.v / max), sel: r.l === selL },
      })),
    };
    map.getSource("locs")?.setData(data);
  }
  // the popup goes on the side of the point with more room, and scrolls within it; on a
  // short map the view first shifts a little so the popup has room at all
  const MIN_ROOM = 150, POP_W = 330;
  function open(l, lngLat) {
    pop?.remove();
    selL = l;
    const h = el.clientHeight, w = el.clientWidth, pt = map.project(lngLat);
    const above = pt.y > h / 2;
    let room = (above ? pt.y : h - pt.y) - 30;
    if (room < MIN_ROOM) { map.panBy([0, above ? room - MIN_ROOM : MIN_ROOM - room], { duration: 250 }); room = MIN_ROOM; }
    const side = pt.x < POP_W / 2 + 10 ? "-left" : pt.x > w - POP_W / 2 - 10 ? "-right" : "";
    const p = new maplibregl.Popup({ maxWidth: `${POP_W}px`, className: "loc-pop", focusAfterOpen: false, anchor: (above ? "bottom" : "top") + side })
      .setLngLat(lngLat).setHTML(popup(l)).addTo(map);
    const fit = () => { const box = p.getElement()?.querySelector(".pop"); if (box) box.style.maxHeight = `${room - 22}px`; };
    fit();
    p.on("close", () => { if (pop === p) { pop = null; selL = null; paint(); } });
    pop = p;
    pop.fit = fit;
    paint();
  }

  return {
    // rows: [{l, lng, lat, v}] -> bubbles with radius ~ sqrt(v / max)
    update(next) {
      rows = next;
      // an open popup shows the new day/scope, or closes when its place has nothing left
      if (pop && selL != null) {
        if (rows.some((r) => r.l === selL && r.v > 0)) { pop.setHTML(popup(selL)); pop.fit(); }
        else pop.remove();
      }
      paint();
    },
    fit(scope, rows) {
      lastFit = () => {
        if (scope === "congress" || !rows.length) map.fitBounds(hostBounds, { padding: 24, duration: 600 });
        else map.fitBounds(bounds(rows.map((r) => [r.lng, r.lat])), { padding: 30, duration: 600, maxZoom: 11 });
      };
      lastFit();
    },
    // fly to a place, then open its popup (opened earlier it would be placed for the old
    // view and end up cut off)
    focus(l, lng, lat) {
      pop?.remove();
      selL = l;
      paint();
      // the place lands low in the view, so its popup opens above it with room to spare
      map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 13), speed: 1.6, offset: [0, Math.round(el.clientHeight * 0.25)] });
      map.once("moveend", () => { if (selL === l) open(l, [lng, lat]); });
    },
    // switch the basemap when the theme changed (here or while another page was shown)
    syncTheme() {
      if (applied === theme()) return;
      applied = theme();
      pop?.remove();
      map.setStyle(STYLE[applied]);
      map.once("style.load", addLayers);
    },
    resize() { map.resize(); },
  };
}
