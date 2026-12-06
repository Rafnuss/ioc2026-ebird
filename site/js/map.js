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
  let data = { type: "FeatureCollection", features: [] };
  let pop = null, applied = theme();
  const hostBounds = shape ? bounds(shape.coordinates[0]) : PENINSULA;

  const map = new maplibregl.Map({
    container: el, style: STYLE[theme()], bounds: hostBounds,
    fitBoundsOptions: { padding: 24 }, attributionControl: { compact: true }, cooperativeGestures: true,
  });
  map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  map.scrollZoom.setWheelZoomRate(1 / 300);
  map.on("error", (e) => console.warn("map:", e?.error?.message || e));

  // venue marker (HTML, survives style changes)
  const vEl = document.createElement("div");
  vEl.className = "venue-marker";
  vEl.innerHTML = `<img src="img/ioc2026-mark.png" alt="">`;
  vEl.title = venue.name;
  new maplibregl.Marker({ element: vEl }).setLngLat([venue.lng, venue.lat])
    .setPopup(new maplibregl.Popup({ offset: 18 }).setHTML(`<div class="pop"><h4>${esc(venue.name)}</h4><div class="row">Congress venue</div></div>`))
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
      layout: { "circle-sort-key": ["-", 0, ["get", "v"]] },   // small bubbles on top
      paint: {
        "circle-color": ["case", ["boolean", ["get", "sel"], false], hi, series],
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, ["*", 0.55, ["get", "r"]], 10, ["get", "r"], 14, ["*", 1.7, ["get", "r"]]],
        "circle-opacity": 0.78, "circle-stroke-color": surface, "circle-stroke-width": 1.2,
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

  function open(l, lngLat) {
    pop?.remove();
    pop = new maplibregl.Popup({ maxWidth: "360px" }).setLngLat(lngLat).setHTML(popup(l)).addTo(map);
  }

  return {
    // features: [{l, lng, lat, v}] -> bubbles with radius ~ sqrt(v / max)
    update(rows) {
      const max = Math.max(1, ...rows.map((r) => r.v));
      data = {
        type: "FeatureCollection",
        features: rows.filter((r) => r.v > 0).map((r) => ({
          type: "Feature", geometry: { type: "Point", coordinates: [r.lng, r.lat] },
          properties: { l: r.l, v: r.v, r: 2.5 + 20 * Math.sqrt(r.v / max) },
        })),
      };
      map.getSource("locs")?.setData(data);
    },
    fit(scope, rows) {
      if (scope === "congress" || !rows.length) map.fitBounds(hostBounds, { padding: 24, duration: 600 });
      else map.fitBounds(bounds(rows.map((r) => [r.lng, r.lat])), { padding: 30, duration: 600, maxZoom: 11 });
    },
    focus(l, lng, lat) {
      map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 13), speed: 1.4 });
      open(l, [lng, lat]);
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
