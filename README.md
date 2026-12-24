# IOC 2026 × eBird

What the attendees of the **29th International Ornithological Congress** (Mérida, Yucatán,
30 Nov – 5 Dec 2026) saw, from their eBird checklists, anywhere in the Yucatán Peninsula.
Everything counts the **whole trip** (15 Nov to the end) by default; a **Congress days only**
switch keeps the congress itself (30 Nov from the 18:00 opening to 5 Dec).

![preview](docs/preview.png)

## Pages

* **Dashboard**: map and days on one screen. Tiles choose what is counted (checklists, species,
  birders, hours, birds, km) for the map bubbles, the per-day chart and the top locations;
  click a day to see only that day; time of day against the talk blocks.
* **Species**: a ranking you can sort (checklists, reporting rate, birders, individuals, twitch
  score, rarity, media) and filter (specialities, eBird rarities); a species card with an
  illustration; the 19 endemics and specialities; the most twitched species (rarity in earlier
  years × birders who saw it); a phylogeny of everything seen (clootl). Click any species name
  anywhere to open its card.
* **Birders**: leaderboards, *Find yourself*, records, and a network of who birded with whom.
* **Data**: geeky statistics, the full species table (CSV), who is counted, credits.

The "i" button explains how the current page is counted.

## How it works

```
eBird API 2.0 ──► pipeline/fetch.py ──► data/ioc2026.sqlite ──► pipeline/build.py (d_* tables)
                                                              └─► pipeline/export.py ──► site/data/data.json ──► site/ (static)
```

* `config.toml`: congress dates, window, venue, session schedule, regions, baseline years.
* `pipeline/`: Python (requests + sqlite3 only). See [docs/data-model.md](docs/data-model.md).
* `site/`: plain HTML/CSS/JS modules, no build step ([Observable Plot](https://observablehq.com/plot/),
  [d3](https://d3js.org), [MapLibre](https://maplibre.org), [OpenFreeMap](https://openfreemap.org) tiles).
  Pages are hash routes (`#/dashboard`, `#/species?sp=ocetur1`, `#/birders`, `#/data`).
* `update.sh`: refreshes the data on your machine and pushes it.
* `.github/workflows/deploy.yml`: publishes `site/` to GitHub Pages on every push that changes it (no eBird requests).

### Who counts as an IOC attendee?

eBird does not know who registered. eBird names are matched to the presenters and authors
of the congress programme and abstract books (`data/reference/ioc_participants.csv`, see
`pipeline/participants.py`). Birders not on the programme were checked one by one from their
activity and the people they shared checklists with (`data/reference/attendee_review.csv`;
add a line there to fix anyone). Names that turn up later fall back on activity: in Mérida on
at least two congress days, or near the venue during the congress. Only attendees are shown.
"Anonymous eBirder" checklists are kept when they are a shared copy of an attendee's outing
or were made by the venue during the congress; they count for checklists and species, never
as a person.

Single doubtful sightings can be left out in `data/reference/excluded_records.csv`; the rest
of the checklist still counts.

The window starts on 15 Nov, the day the earliest attendee began the trip that took them
to the congress; the build log reports this check (`attendee trips: ...`).

## Run it locally

```bash
export EBIRD_API_KEY=...            # https://ebird.org/api/keygen
uv venv && uv pip install requests  # or: pip install requests (Python ≥ 3.11)
python -m pipeline all              # first run: ~30 min (≈10k API calls), then incremental
python -m http.server -d site 8000  # open http://localhost:8000
```

To look at the site, serve the `site` folder as above: opening `site/index.html` straight
from disk does not work, because browsers block the scripts and data of a page opened as a
file (the page then says so).

Steps can be run on their own: `python -m pipeline feed checklists build export`.
API responses are cached in `data/raw/` (git-ignored); recent days are refetched
every 2 hours.

## Update and publish

The data is built on your machine and committed; GitHub only serves it.

```bash
./update.sh             # fetch what changed, rebuild, test, commit the data, push
./update.sh --no-push   # the same without committing, to look at it first
```

The push triggers the *Deploy* workflow, which publishes `site/` to GitHub Pages in about a
minute (Settings → Pages → Source: **GitHub Actions**; on a free plan the repository must be
public). Only recent days are fetched again, thanks to the cache in `data/raw/`; keep that
folder, or the next run downloads everything again (about 30 minutes). Late uploads keep
arriving for about three weeks after a day, so run it now and then until then. eBird serves
notable sightings for the last 30 days only: they are kept in `data/notable_archive.csv`
(committed), so run the update at least once a month while the window is recent.

## Data and credits

Data from [eBird](https://ebird.org) (Cornell Lab of Ornithology), used under the
[eBird API terms of use](https://www.birds.cornell.edu/home/ebird-api-terms-of-use/).
Thanks to every birder who shared a checklist.

* Bird illustrations: [Bird Album / huashu-bird-sticker](https://github.com/alchaincyf/huashu-bird-sticker), CC BY 4.0 (AI-drawn).
* Phylogeny: [clootl](https://github.com/eliotmiller/clootl), AvesData synthesis tree v1.7 and
  eBird/Clements taxonomy 2025 (McTavish et al. 2025).
* Base map data: © OpenStreetMap contributors (ODbL); tiles by OpenFreeMap.
* The eBird logo is a trademark of the Cornell Lab of Ornithology; the IOC 2026 logo belongs to
  the congress organisers. Not an official IOC or eBird product.

Code: MIT licence.
