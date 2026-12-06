# IOC 2026 Mérida · the congress through eBird

A dashboard of every eBird checklist submitted in the Yucatán Peninsula around the
**29th International Ornithological Congress** (Mérida, Yucatán, 30 Nov – 5 Dec 2026):
where people birded, when (and whether they skipped talks), how many species, which
Yucatán endemics, rarities, leaderboards and records.

![preview](docs/preview.png)

## What's on the page

* **The IOC effect**: checklists in Mérida on congress days against the same days in 2019–2025.
* **Map** of every checklist, coloured by birder group, with a day-by-day animation and heat mode.
* **When**: daily checklists vs. earlier years, who was out each day, start times vs. the talk schedule, attendees in the field, species accumulation.
* **Species**: most reported, the logo bird (Turquoise-browed Motmot), eBird-flagged rarities, families, star birds (most photographed and recorded), a searchable list of every species.
* **Endemics scorecard** for the 19 specialities of the peninsula and Cozumel (17 scored: one is hidden by eBird, one possibly extinct), and a lifer-o-meter (species not on the ABA or European lists).
* **Birders**: nine leaderboards (species, complete checklists, hours, km, endemics, media "paparazzi", biggest single list, days, shared checklists), each for IOC attendees or everyone, and a *Find yourself* card.
* **Records** (biggest list, longest outing, dawn patrol, night owl, biggest party, biggest flock...) and **geeky stats** (Merlin Sound ID use, protocols, party sizes, checklist durations, breeding codes).

## How it works

```
eBird API 2.0 ──► pipeline/fetch.py ──► data/ioc2026.sqlite ──► pipeline/build.py (d_* tables)
                                                              └─► pipeline/export.py ──► site/data/*.json ──► site/ (static)
```

* `config.toml`: congress dates, window, venue, session schedule, regions, baseline years.
* `pipeline/`: Python (requests + sqlite3 only). See [docs/data-model.md](docs/data-model.md).
* `site/`: plain HTML/CSS/JS, no build step ([Observable Plot](https://observablehq.com/plot/), [MapLibre](https://maplibre.org), [OpenFreeMap](https://openfreemap.org) tiles).
* `.github/workflows/update.yml`: refreshes the data every 3 hours during the window and deploys to GitHub Pages.

### Who counts as an IOC attendee?

eBird does not know who registered. eBird names are matched to the presenters and authors
of the congress programme and abstract books (`data/reference/ioc_participants.csv`, see
`pipeline/participants.py`): presenters, and co-authors who are not local birders, are
**attendees**. Birders not on the programme were checked one by one from their activity and
the people they shared checklists with (`data/reference/attendee_review.csv`; add a line
there to fix anyone). Names that turn up later fall back on activity: in Mérida on at least
two congress days, or near the venue during the congress (**probable attendees**). A birder
is a **regular** if they submitted checklists in the peninsula in at least two different
months of the year before the window, and everyone else is an **other visitor**.
"Anonymous eBirder" is many people under one name and is left out of per-person figures.

The window starts on 15 Nov, the day the earliest attendee began the trip that took them
to the congress; the build log reports this check (`attendee trips: ...`).

## Run it locally

```bash
export EBIRD_API_KEY=...            # https://ebird.org/api/keygen
uv venv && uv pip install requests  # or: pip install requests (Python ≥ 3.11)
python -m pipeline all              # first run: ~30 min (≈10k API calls), then incremental
python -m http.server -d site 8000  # open http://localhost:8000
```

Steps can be run on their own: `python -m pipeline feed checklists build export`.
API responses are cached in `data/raw/` (git-ignored); recent days are refetched
every 2 hours.

## Deploy (GitHub Pages)

1. Add the repository secret `EBIRD_API_KEY` (Settings → Secrets and variables → Actions).
2. Settings → Pages → Source: **GitHub Actions** (on a free plan the repository must be public).
3. Run the *Update data and deploy* workflow once (Actions tab). It then runs every 3 hours
   until three weeks after the window (late uploads). Each run restores the API cache and the
   database from the previous one, so only recent days are fetched again; the very first run
   downloads everything (about 30 minutes).

Until Pages is enabled the workflow stops after its first check, so nothing fails.

## Data and credits

Data from [eBird](https://ebird.org) (Cornell Lab of Ornithology), used under the
[eBird API terms of use](https://www.birds.cornell.edu/home/ebird-api-terms-of-use/).
Thanks to every birder who shared a checklist. Not an official IOC product.
Code: MIT licence.
