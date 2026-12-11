"""Download everything the dashboard needs from the eBird API into SQLite.

Steps (each can be run alone, see ``python -m pipeline --help``):

* reference  taxonomy, sub-regions, hotspots, regional species lists, specialties
* stats      eBird daily region stats for the window, this year and baseline years
* top100     eBird daily top-100 contributors (gives stable user ids and profiles)
* feed       every checklist submitted in the window (checklist feed, split by
             municipality and location when eBird's 200-per-request cap is hit)
* checklists full content of every checklist in the feed
* history    checklist feed of the year before the window (who is a "regular")
* notable    eBird's notable (rare) sightings: the API only gives the last 30 days, so
             every sighting is also kept in data/notable_archive.csv (committed)
"""

from __future__ import annotations

import csv
import datetime as dt
import logging
import os
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed

from .config import (CONFIG, DATA_DIR, REF_DIR, STATES, TZ, WINDOW_START, daterange,
                     today_local, window_dates)
from .db import connect, set_meta, upsert
from .ebird import EBird, EBirdError

log = logging.getLogger("fetch")
CAP = 200  # eBird checklist feed returns at most 200 rows per request

# Recent days keep changing as people upload late: refetch them if older than this.
RECENT_DAYS = 4
RECENT_MAX_AGE = 2 * 3600
# Attendees upload their backlog after flying home: days keep being refetched once a
# day until SETTLE_DAYS after them, then one last time, then never again.
SETTLE_DAYS = 21


def _max_age(day: dt.date) -> float:
    age = (today_local() - day).days
    if age <= RECENT_DAYS:
        return RECENT_MAX_AGE
    if age <= SETTLE_DAYS:
        return 24 * 3600
    # Anything cached before the day settled is refetched once; after that it is kept.
    settled = dt.datetime.combine(day + dt.timedelta(days=SETTLE_DAYS), dt.time(), TZ)
    return max(RECENT_MAX_AGE, (_now() - settled).total_seconds())


def _now() -> dt.datetime:
    return dt.datetime.now(TZ)


# ------------------------------------------------------------------- reference --
def reference(api: EBird) -> None:
    con = connect()
    tax = api.taxonomy() or []
    rows = [{
        "species_code": t["speciesCode"], "com_name": t.get("comName"),
        "sci_name": t.get("sciName"), "category": t.get("category"),
        "taxon_order": t.get("taxonOrder"), "order_name": t.get("order"),
        "family_code": t.get("familyCode"), "family_com_name": t.get("familyComName"),
        "family_sci_name": t.get("familySciName"), "report_as": t.get("reportAs"),
    } for t in tax]
    con.execute("DELETE FROM taxonomy")
    upsert(con, "taxonomy", rows)
    log.info("taxonomy: %d taxa", len(rows))

    regs = []
    for st in STATES:
        regs.append({"code": st, "name": None, "level": "subnational1", "parent": "MX"})
        for r in api.subregions("subnational2", st) or []:
            regs.append({"code": r["code"], "name": r["name"], "level": "subnational2",
                         "parent": st})
    for r in api.subregions("subnational1", "MX") or []:
        for x in regs:
            if x["code"] == r["code"]:
                x["name"] = r["name"]
    upsert(con, "region", regs)
    log.info("regions: %d", len(regs))

    hs = []
    for st in STATES:
        for h in api.hotspots(st) or []:
            hs.append({
                "loc_id": h["locId"], "name": h.get("locName"), "lat": h.get("lat"),
                "lng": h.get("lng"), "subnational1": h.get("subnational1Code"),
                "subnational2": h.get("subnational2Code"),
                "latest_obs_dt": h.get("latestObsDt"),
                "num_species_all_time": h.get("numSpeciesAllTime"),
            })
    upsert(con, "hotspot", hs)
    log.info("hotspots: %d", len(hs))

    spp_regions = STATES + ["MX"]
    for reg in spp_regions:
        codes = api.spplist(reg) or []
        if not codes:
            log.warning("species list of %s is empty: keeping the previous one", reg)
            continue
        con.execute("DELETE FROM region_species WHERE region = ?", (reg,))
        upsert(con, "region_species", [{"region": reg, "species_code": c} for c in codes])
    log.info("species lists: %d regions", len(spp_regions))

    # Specialties: matched on scientific name, falling back to common name.
    by_sci = {r["sci_name"]: r["species_code"] for r in rows if r["category"] == "species"}
    by_com = {r["com_name"]: r["species_code"] for r in rows if r["category"] == "species"}
    spec = []
    with open(REF_DIR / "yucatan_specialties.csv", newline="") as f:
        for r in csv.DictReader(f):
            code = by_sci.get(r["sci_name"]) or by_com.get(r["com_name"])
            if not code:
                log.warning("specialty not in taxonomy: %s / %s", r["sci_name"], r["com_name"])
                continue
            spec.append({"species_code": code, "sci_name": r["sci_name"], "status": r["status"],
                         "not_counted": (r.get("not_counted") or "").strip() or None})
    con.execute("DELETE FROM specialty")
    upsert(con, "specialty", spec)
    log.info("specialties: %d", len(spec))
    con.commit()


# ----------------------------------------------------------------------- stats --
def stats(api: EBird) -> None:
    con = connect()
    host = CONFIG["regions"]["host_subnational2"]
    regions = STATES + [host]
    jobs = []
    for day in window_dates():
        for reg in regions:
            jobs.append((reg, day, _max_age(day)))
    for year in CONFIG["baseline"]["years"]:
        for day in daterange(WINDOW_START.replace(year=year),
                             WINDOW_START.replace(year=year) + (window_dates(False)[-1] - WINDOW_START)):
            for reg in regions:
                jobs.append((reg, day, None))

    def one(job):
        reg, day, age = job
        s = api.stats(reg, day.year, day.month, day.day, max_age_s=age)
        return reg, day, s

    rows = []
    with ThreadPoolExecutor(CONFIG["api"]["max_workers"]) as ex:
        for reg, day, s in ex.map(one, jobs):
            if s:
                rows.append({"region": reg, "date": day.isoformat(),
                             "num_checklists": s.get("numChecklists"),
                             "num_contributors": s.get("numContributors"),
                             "num_species": s.get("numSpecies")})
    upsert(con, "daily_stats", rows)
    con.commit()
    log.info("daily stats: %d rows", len(rows))


# ---------------------------------------------------------------------- top100 --
def top100(api: EBird) -> None:
    con = connect()
    # top100 only works for countries and states (municipalities give HTTP 500).
    jobs = [(reg, day, rb) for day in window_dates() for reg in STATES
            for rb in ("spp", "cl")]

    def one(job):
        reg, day, rb = job
        try:
            res = api.top100(reg, day.year, day.month, day.day, rb, max_age_s=_max_age(day))
        except EBirdError as e:
            log.warning("top100 skipped: %s", e)
            res = None
        return reg, day, rb, res

    rows = []
    with ThreadPoolExecutor(CONFIG["api"]["max_workers"]) as ex:
        for reg, day, rb, res in ex.map(one, jobs):
            con.execute("DELETE FROM top100 WHERE region=? AND date=? AND ranked_by=?",
                        (reg, day.isoformat(), rb))
            for t in res or []:
                rows.append({"region": reg, "date": day.isoformat(), "ranked_by": rb,
                             "row_num": t.get("rowNum"), "user_id": t.get("userId"),
                             "profile_handle": t.get("profileHandle"),
                             "user_display_name": t.get("userDisplayName"),
                             "num_species": t.get("numSpecies"),
                             "num_complete_checklists": t.get("numCompleteChecklists")})
    upsert(con, "top100", rows)
    con.commit()
    log.info("top100: %d rows", len(rows))


# ------------------------------------------------------------------------ feed --
def _feed_rows(entries, query_region, in_window):
    rows, locs = [], []
    for e in entries or []:
        iso = e.get("isoObsDate") or ""
        loc = e.get("loc") or {}
        rows.append({
            "sub_id": e["subId"], "loc_id": e.get("locId"),
            "user_display_name": e.get("userDisplayName"),
            "num_species": e.get("numSpecies"), "obs_dt": iso,
            "obs_date": iso[:10], "query_region": query_region, "in_window": in_window,
        })
        if loc:
            locs.append({
                "loc_id": loc.get("locId") or e.get("locId"), "name": loc.get("name"),
                "lat": loc.get("latitude", loc.get("lat")),
                "lng": loc.get("longitude", loc.get("lng")),
                "subnational1": loc.get("subnational1Code"),
                "subnational2": loc.get("subnational2Code"),
                "is_hotspot": int(bool(loc.get("isHotspot"))),
            })
    return rows, locs


def _munis(con, state):
    return [r["code"] for r in con.execute(
        "SELECT code FROM region WHERE parent = ? AND level = 'subnational2'", (state,))]


def _collect_day(api: EBird, con, day: dt.date, in_window: int, deep: bool):
    """All feed entries of one day in the Peninsula, splitting capped requests."""
    age = _max_age(day) if in_window else None
    y, mo, dd = day.year, day.month, day.day
    out, locs, capped = [], [], []
    missing = []  # requests that returned nothing at all (HTTP 400/404)

    def grab(region):
        res = api.lists(region, y, mo, dd, max_age_s=age)
        if res is None:
            missing.append(region)
        r, l = _feed_rows(res, region, in_window)
        return region, len(res or []), r, l

    def grab_many(regions):
        with ThreadPoolExecutor(CONFIG["api"]["max_workers"]) as ex:
            for region, n, r, l in ex.map(grab, regions):
                out.extend(r)
                locs.extend(l)
                yield region, n

    split = [st for st, n in grab_many(STATES) if n >= CAP]
    munis = []
    for st in split:
        sub = _munis(con, st)
        if not sub:
            log.warning("%s capped on %s but no municipalities known: run 'reference'", st, day)
        munis += sub
    capped = [mu for mu, n in grab_many(munis) if n >= CAP]

    if deep and capped:
        # Capped municipality: also ask every location known there (hotspots
        # visited lately + any location that shows up in the window feed).
        known = set()
        for mu in capped:
            known |= {r["loc_id"] for r in con.execute(
                "SELECT loc_id FROM hotspot WHERE subnational2 = ? AND latest_obs_dt >= ?",
                (mu, (WINDOW_START - dt.timedelta(days=7)).isoformat()))}
            # Locations seen in the window feed, or lately in the look-back feed
            # (locals' personal locations).
            known |= {r["loc_id"] for r in con.execute(
                "SELECT DISTINCT f.loc_id FROM feed f JOIN location l USING(loc_id) "
                "WHERE l.subnational2 = ? AND (f.in_window = 1 OR f.obs_date >= ?)",
                (mu, (WINDOW_START - dt.timedelta(days=90)).isoformat()))}
            known |= {l["loc_id"] for l in locs if l["subnational2"] == mu}
        for loc, n in grab_many(sorted(known)):
            if n >= CAP:
                log.warning("location %s still capped on %s", loc, day)
    return out, locs, capped, not missing


def feed(api: EBird, deep: bool = True) -> None:
    con = connect()
    days = window_dates()
    total = 0
    # Two passes so that locations discovered on later days are also asked for
    # earlier capped days.
    for pass_no in (1, 2) if deep else (1,):
        for day in days:
            rows, locs, capped, complete = _collect_day(api, con, day, 1, deep and pass_no == 2)
            upsert(con, "location", locs)
            upsert(con, "feed", rows)
            final = pass_no == (2 if deep else 1)
            if final and complete and (deep or not capped) and rows:
                # The complete feed of the day: drop entries eBird no longer lists.
                keep = {r["sub_id"] for r in rows}
                gone = [s for (s,) in con.execute(
                    "SELECT sub_id FROM feed WHERE obs_date = ? AND in_window = 1",
                    (day.isoformat(),)) if s not in keep]
                if gone:
                    log.info("feed %s: %d checklists no longer listed, dropped", day, len(gone))
                    con.executemany("DELETE FROM feed WHERE sub_id = ?", [(s,) for s in gone])
            con.commit()
            if pass_no == (2 if deep else 1):
                n = con.execute("SELECT COUNT(*) FROM feed WHERE obs_date=? AND in_window=1",
                                (day.isoformat(),)).fetchone()[0]
                total += n
                log.info("feed %s: %d checklists%s", day, n,
                         f" (capped: {', '.join(capped)})" if capped else "")
    log.info("feed: %d window checklists, %d API calls so far", total, api.n_requests)


# ------------------------------------------------------------------ checklists --
def _parse_checklist(c: dict):
    obs_dt = c.get("obsDt") or ""
    noct = any(a.get("fieldName") == "nocturnal" and str(a.get("auxCode")) == "1"
               for a in c.get("subAux") or [])
    row = {
        "sub_id": c["subId"], "loc_id": c.get("locId"),
        "user_display_name": c.get("userDisplayName"), "obs_dt": obs_dt,
        "obs_date": obs_dt[:10],
        "obs_time": obs_dt[11:16] if c.get("obsTimeValid") else None,
        "protocol_id": c.get("protocolId"), "duration_hrs": c.get("durationHrs"),
        "effort_distance_km": c.get("effortDistanceKm"),
        "num_observers": c.get("numObservers"),
        "all_obs_reported": int(bool(c.get("allObsReported"))),
        "num_species": c.get("numSpecies"),
        "submission_method": c.get("submissionMethodCode"),
        "submission_version": c.get("submissionMethodVersionDisp"),
        "creation_dt": c.get("creationDt"), "last_edited_dt": c.get("lastEditedDt"),
        "nocturnal": int(noct), "subnational1": c.get("subnational1Code"),
        "checklist_comments": c.get("comments"),
        "group_id": c.get("groupId"),
        "merlin_sound": int(any(a.get("source") == "merlin" and a.get("aiType") == "sound"
                                for a in c.get("subAuxAi") or [])),
    }
    obs = []
    for o in c.get("obs") or []:
        hm = o.get("howManyStr")
        obs.append({
            "obs_id": o.get("obsId") or f"{c['subId']}-{o.get('speciesCode')}",
            "sub_id": c["subId"], "species_code": o.get("speciesCode"),
            "how_many": None if o.get("present") or hm == "X" else o.get("howManyAtleast"),
            "how_many_str": hm, "present": int(bool(o.get("present")) or hm == "X"),
            "n_photo": (o.get("mediaCounts") or {}).get("P", 0),
            "n_audio": (o.get("mediaCounts") or {}).get("A", 0),
            "n_video": (o.get("mediaCounts") or {}).get("V", 0),
            "breeding_code": next((a.get("auxCode") for a in o.get("obsAux") or []
                                   if a.get("fieldName") == "breeding_code"), None),
            "exotic": o.get("exoticCategory"),
        })
    return row, obs


PARSE_VERSION = "2"  # bump when _parse_checklist changes: cached JSON is re-parsed


def checklists(api: EBird) -> None:
    con = connect()
    pv = con.execute("SELECT value FROM meta WHERE key = 'parse_version'").fetchone()
    # Checklists no longer in the window feed (deleted or moved out of the window).
    stale = con.execute("DELETE FROM checklist WHERE sub_id NOT IN "
                        "(SELECT sub_id FROM feed WHERE in_window = 1)").rowcount
    con.execute("DELETE FROM observation WHERE sub_id NOT IN (SELECT sub_id FROM checklist)")
    if stale:
        log.info("checklists: %d no longer in the feed, dropped", stale)
    if not pv or pv[0] != PARSE_VERSION:
        # Parser changed: every checklist is parsed again (from the cache, no API call).
        log.info("parser changed: re-parsing every cached checklist")
        have = set()
    else:
        have = {r[0] for r in con.execute("SELECT sub_id FROM checklist")}
    # Checklists of the last days can still be edited: refresh those too.
    # REFRESH_ALL=1 downloads every checklist again (photos and sounds are often added
    # weeks later, and observers edit old lists): about one API call per checklist.
    recent = (WINDOW_START if os.environ.get("REFRESH_ALL")
              else today_local() - dt.timedelta(days=RECENT_DAYS)).isoformat()
    todo = [r["sub_id"] for r in con.execute(
        "SELECT sub_id, obs_date FROM feed WHERE in_window = 1")
        if r["sub_id"] not in have]
    refresh = [r["sub_id"] for r in con.execute(
        "SELECT sub_id FROM feed WHERE in_window = 1 AND obs_date >= ?", (recent,))
        if r["sub_id"] in have]
    log.info("checklists: %d new, %d to refresh", len(todo), len(refresh))

    def one(sub, ref):
        return api.checklist(sub, refresh=ref)

    done = 0
    with ThreadPoolExecutor(CONFIG["api"]["max_workers"]) as ex:
        futs = {ex.submit(one, s, False): s for s in todo}
        futs |= {ex.submit(one, s, True): s for s in refresh}
        batch_c, batch_o = [], []
        for f in as_completed(futs):
            sub = futs[f]
            try:
                c = f.result()
            except EBirdError as e:
                log.warning("checklist %s skipped: %s", sub, e)
                continue
            if not c:  # 400/404: deleted or hidden
                con.execute("DELETE FROM checklist WHERE sub_id = ?", (sub,))
                con.execute("DELETE FROM observation WHERE sub_id = ?", (sub,))
                continue
            row, obs = _parse_checklist(c)
            batch_c.append(row)
            batch_o.extend(obs)
            done += 1
            if len(batch_c) >= 200:
                _flush(con, batch_c, batch_o)
                batch_c, batch_o = [], []
                log.info("  %d / %d checklists", done, len(futs))
        _flush(con, batch_c, batch_o)
    set_meta(con, "parse_version", PARSE_VERSION)
    con.commit()
    log.info("checklists: %d parsed (%d API calls so far)", done, api.n_requests)


def _flush(con, cl, ob):
    if not cl:
        return
    subs = [(c["sub_id"],) for c in cl]
    con.executemany("DELETE FROM observation WHERE sub_id = ?", subs)
    upsert(con, "checklist", cl)
    upsert(con, "observation", ob)
    con.commit()


# --------------------------------------------------------------------- history --
def history(api: EBird) -> None:
    con = connect()
    days = list(daterange(WINDOW_START - dt.timedelta(days=CONFIG["history"]["lookback_days"]),
                          WINDOW_START - dt.timedelta(days=1)))

    def one(day):
        try:
            return _collect_day(api, con_thread(), day, 0, False)
        except EBirdError as e:
            log.warning("history %s skipped: %s", day, e)
            return [], [], [], False

    # sqlite connections are not shared across threads: each worker opens its own.
    import threading
    local = threading.local()

    def con_thread():
        c = getattr(local, "con", None)
        if c is None:
            c = connect()
            local.con = c
        return c

    n = 0
    with ThreadPoolExecutor(CONFIG["api"]["max_workers"]) as ex:
        for rows, locs, _capped, _complete in ex.map(one, days):
            # Do not overwrite window rows with history rows.
            con.executemany(
                "INSERT OR IGNORE INTO feed (sub_id, loc_id, user_display_name, num_species,"
                " obs_dt, obs_date, query_region, in_window) VALUES (?,?,?,?,?,?,?,?)",
                [(r["sub_id"], r["loc_id"], r["user_display_name"], r["num_species"],
                  r["obs_dt"], r["obs_date"], r["query_region"], 0) for r in rows])
            con.executemany(
                "INSERT OR IGNORE INTO location (loc_id, name, lat, lng, subnational1,"
                " subnational2, is_hotspot) VALUES (?,?,?,?,?,?,?)",
                [(l["loc_id"], l["name"], l["lat"], l["lng"], l["subnational1"],
                  l["subnational2"], l["is_hotspot"]) for l in locs])
            n += len(rows)
            con.commit()  # one day at a time: short write locks, nothing lost on error
    log.info("history: %d checklists over %d days", n, len(days))


# --------------------------------------------------------------------- notable --
NOTABLE_ARCHIVE = DATA_DIR / "notable_archive.csv"
NOTABLE_COLS = ["obs_id", "sub_id", "species_code", "com_name", "sci_name", "loc_id", "loc_name",
                "lat", "lng", "obs_dt", "how_many", "obs_valid", "obs_reviewed", "has_media",
                "user_display_name", "subnational1"]


def notable(api: EBird) -> None:
    """eBird only serves the last 30 days of notable sightings. Older ones come from the
    archive file, which this step rewrites from the database after each fetch, so a fresh
    machine (or a lost CI cache) still has the whole window."""
    con = connect()
    if NOTABLE_ARCHIVE.exists():
        with open(NOTABLE_ARCHIVE, newline="") as f:
            old = [{k: (v if v != "" else None) for k, v in r.items()} for r in csv.DictReader(f)]
        upsert(con, "notable", old)
        log.info("notable: %d sightings from the archive", len(old))
    rows, ok = [], True
    for st in STATES:
        res = api.notable(st, back=30)
        ok = ok and res is not None
        for o in res or []:
            rows.append({
                "obs_id": o.get("obsId") or f"{o.get('subId')}-{o.get('speciesCode')}",
                "sub_id": o.get("subId"), "species_code": o.get("speciesCode"),
                "com_name": o.get("comName"), "sci_name": o.get("sciName"),
                "loc_id": o.get("locId"), "loc_name": o.get("locName"),
                "lat": o.get("lat"), "lng": o.get("lng"), "obs_dt": o.get("obsDt"),
                "how_many": o.get("howMany"), "obs_valid": int(bool(o.get("obsValid"))),
                "obs_reviewed": int(bool(o.get("obsReviewed"))),
                "has_media": int(bool(o.get("hasRichMedia"))),
                "user_display_name": o.get("userDisplayName"),
                "subnational1": o.get("subnational1Code"),
            })
    if ok:
        # eBird drops sightings that turn out invalid: replace the span it still returns.
        con.execute("DELETE FROM notable WHERE substr(obs_dt, 1, 10) >= ?",
                    ((today_local() - dt.timedelta(days=29)).isoformat(),))
    upsert(con, "notable", rows)
    con.commit()
    log.info("notable: %d sightings", len(rows))
    keep = con.execute(f"SELECT {','.join(NOTABLE_COLS)} FROM notable WHERE substr(obs_dt, 1, 10) >= ? "
                       "ORDER BY obs_dt, obs_id", (WINDOW_START.isoformat(),)).fetchall()
    with open(NOTABLE_ARCHIVE, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(NOTABLE_COLS)
        w.writerows(keep)
    log.info("notable: archive holds %d sightings since %s", len(keep), WINDOW_START)


def stamp() -> None:
    con = connect()
    set_meta(con, "fetched_at", dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"))
    con.commit()


# ------------------------------------------------------------- daily species --
def daily_species(api: EBird) -> None:
    """Species detected per state and day: this year's window and baseline years."""
    con = connect()
    length = window_dates(False)[-1] - WINDOW_START
    jobs = [(st, day, _max_age(day)) for day in window_dates() for st in STATES]
    for year in CONFIG["baseline"]["years"]:
        start = WINDOW_START.replace(year=year)
        jobs += [(st, day, None) for day in daterange(start, start + length) for st in STATES]

    def one(job):
        st, day, age = job
        res = api.get(f"data/obs/{st}/historic/{day.year}/{day.month}/{day.day}",
                      {"rank": "create", "detail": "simple", "cat": "species"},
                      max_age_s=age)
        return st, day, res

    rows = []
    with ThreadPoolExecutor(CONFIG["api"]["max_workers"]) as ex:
        for st, day, res in ex.map(one, jobs):
            con.execute("DELETE FROM daily_species WHERE region=? AND date=?",
                        (st, day.isoformat()))
            rows += [{"region": st, "date": day.isoformat(), "species_code": o["speciesCode"]}
                     for o in res or [] if o.get("speciesCode")]
    upsert(con, "daily_species", rows)
    con.commit()
    log.info("daily species: %d rows from %d region-days", len(rows), len(jobs))
