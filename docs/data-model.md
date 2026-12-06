# Data model

Everything lives in one SQLite file, `data/ioc2026.sqlite` (not committed, rebuilt by
`python -m pipeline`). The schema is in [`pipeline/schema.sql`](../pipeline/schema.sql).

## Raw tables (mirror the eBird API)

| Table | One row per | Source endpoint |
|---|---|---|
| `taxonomy` | eBird taxon | `ref/taxonomy/ebird` |
| `region` | state / municipality of the peninsula | `ref/region/list/subnational2/{state}` |
| `location` | location seen in a checklist feed | `product/lists` (embedded `loc`) |
| `hotspot` | eBird hotspot in the peninsula | `ref/hotspot/{state}` |
| `region_species` | species ever recorded in a region (peninsula states, MX, US, CA, every European country) | `product/spplist/{region}` |
| `specialty` | Yucatán Peninsula / Cozumel speciality (from `data/reference/yucatan_specialties.csv`) | matched on the taxonomy |
| `feed` | checklist submission listed in the daily feed. `in_window = 1` for the congress window, `0` for the 12-month look-back | `product/lists/{region}/{y}/{m}/{d}` |
| `checklist` | full checklist of the window, incl. eBird `group_id` of shared checklists and whether Merlin Sound ID ran (`merlin_sound`) | `product/checklist/view/{subId}` |
| `observation` | taxon on a checklist, incl. photo / audio / video counts, breeding code, exotic category | idem |
| `daily_stats` | region × day (window of this year and of every baseline year) | `product/stats/{region}/{y}/{m}/{d}` |
| `daily_species` | species detected in a state on a day (this year and baseline years) | `data/obs/{region}/historic/{y}/{m}/{d}` |
| `top100` | contributor in eBird's daily top 100 (gives `user_id` and profile handle) | `product/top100/{region}/{y}/{m}/{d}` |
| `notable` | sighting flagged by eBird's regional filters (last 30 days) | `data/obs/{region}/recent/notable` |
| `meta` | key/value: `fetched_at`, `built_at`, `parse_version`, data-completeness flags (`has_history`, `has_baseline`, `lifer_lists_complete`) | |

### Refresh policy

API responses are cached in `data/raw/`. A day is refetched every 2 hours for 4 days,
then once a day until 21 days after it (attendees upload their backlog after flying
home), then one last time. Checklists that disappear from the feed (deleted, or moved
to another date) are dropped. Notable sightings of the last 29 days are replaced on every
run, so records eBird rejects drop out.

### Working around the 200-checklist cap

`product/lists` returns at most 200 checklists per request. The pipeline asks for each
state; when a state hits 200 it asks for every municipality, and when a municipality
hits 200 (Mérida on the busiest days) it asks for every location known there (recently
visited hotspots plus every location that appears in the window feed). The methods
footer of the site reports coverage against eBird's own daily contributor counts.

## Derived tables (`pipeline/build.py`, rebuilt every run)

| Table | Content |
|---|---|
| `d_obs` | one row per checklist and species: subspecies groups, forms, intergrades and domestic types count for their species; spuhs, slashes and hybrids are dropped; an explicit count of 0 (looked for, not found) and escapees (exotic category `X`) are left out |
| `d_checklist` | checklist + location, distance to the venue, species and bird counts, `event_key` (eBird group id of shared checklists, else location + start + protocol + duration + distance), `event_size`, minutes overlapping talk sessions, congress-day flag |
| `d_observer` | per observer: checklists, complete checklists, unique events, shared checklists, hours, km, days, species, specialities, checklists near the venue, look-back checklists, photos / recordings / videos, Merlin checklists, eBird profile, **role** |
| `d_species` | per species: checklists, complete checklists, observers, attendees, max/total count, photos / recordings / videos, breeding records, first record and observer, speciality status, lifer flags (`not_in_aba`, `not_in_europe`), eBird notable flag |

### Roles

* **regular**: checklists in the peninsula in at least two different months of the year
  before the window (the last two weeks before the window are ignored, so a pre-congress
  trip or a single earlier holiday does not make someone a regular).
* **attendee** (probable IOC attendee): not a regular, and at least one checklist in
  Mérida municipality during the congress days.
* **visitor**: everyone else.

## Site data (`pipeline/export.py`)

* `site/data/dashboard.json`: KPIs, daily series with baselines, hourly profile,
  species, specialities, families, accumulation curves, hotspots, rarities, records,
  observers (leaderboards).
* `site/data/checklists.json`: one row per checklist for the map (columnar: `fields`,
  `rows`, and a `locs` lookup of location names).
