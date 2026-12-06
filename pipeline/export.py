"""Export the JSON files read by the static site (site/data/)."""

from __future__ import annotations

import datetime as dt
import json
import logging
from collections import defaultdict

from .config import (CONFIG, CONGRESS_END, CONGRESS_START, SITE_DATA, STATES, WINDOW_END,
                     WINDOW_START, daterange, today_local)
from .build import ANONYMOUS, BIRDING_KM
from .db import connect

log = logging.getLogger("export")
ROLES = ["attendee", "visitor", "regular"]


def rows(con, sql, params=()):
    return [dict(r) for r in con.execute(sql, params)]


def one(con, sql, params=()):
    r = con.execute(sql, params).fetchone()
    return None if r is None else (r[0] if len(r) == 1 else dict(r))


def r1(x, n=1):
    return None if x is None else round(x, n)


def _kpis(con, where="1=1"):
    k = dict(con.execute(f"""
        SELECT COUNT(*) AS checklists, COALESCE(SUM(all_obs_reported), 0) AS complete,
               COUNT(DISTINCT event_key) AS events,
               COUNT(DISTINCT CASE WHEN user_display_name <> '{ANONYMOUS}' THEN user_display_name END) AS observers,
               COALESCE(ROUND(SUM(COALESCE(duration_hrs,0)),1), 0) AS hours,
               COALESCE(ROUND(SUM({BIRDING_KM}),1), 0) AS km,
               COUNT(DISTINCT loc_id) AS locations,
               COALESCE(SUM(nocturnal), 0) AS nocturnal, COALESCE(SUM(n_photo), 0) AS photos,
               COALESCE(SUM(n_audio), 0) AS audio, COALESCE(SUM(n_video), 0) AS video,
               COALESCE(SUM(merlin_sound), 0) AS merlin,
               COALESCE(SUM(CASE WHEN n_photo + n_audio + n_video > 0 THEN 1 ELSE 0 END), 0) AS media_checklists
        FROM d_checklist c WHERE {where}""").fetchone())
    # Birds once per outing: a flock on a shared checklist is not counted once per observer.
    k["birds"] = one(con, f"""SELECT COALESCE(SUM(mx), 0) FROM (SELECT MAX(n_birds) AS mx
        FROM d_checklist c WHERE {where} GROUP BY event_key)""")
    k["species"] = one(con, f"""SELECT COUNT(DISTINCT d.species_code) FROM d_obs d
        JOIN d_checklist c USING(sub_id) WHERE {where}""")
    k["families"] = one(con, f"""SELECT COUNT(DISTINCT t.family_sci_name) FROM d_obs d
        JOIN d_checklist c USING(sub_id) JOIN taxonomy t ON t.species_code = d.species_code
        WHERE {where}""")
    for role in ROLES:
        k[f"observers_{role}"] = one(con, f"""SELECT COUNT(DISTINCT c.user_display_name)
            FROM d_checklist c JOIN d_observer o ON o.name = c.user_display_name
            WHERE o.role = ? AND {where}""", (role,))
    return k


def export() -> None:
    con = connect()
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    ev, venue = CONFIG["event"], CONFIG["venue"]
    host = CONFIG["regions"]["host_subnational2"]
    cs, ce = CONGRESS_START.isoformat(), CONGRESS_END.isoformat()
    today = today_local()
    last_day = min(WINDOW_END, today)

    # ---- observers (index used by checklists.json) ---------------------------------
    observers = rows(con, """
        SELECT name, role, n_checklists, n_complete, n_events, n_shared, hours, km, n_days,
               first_date, last_date, best_list, n_species, n_specialties, n_near_venue,
               n_merida_congress, n_prior, profile_handle, n_photo, n_audio, n_video, n_media,
               n_merlin, attendee_source
        FROM d_observer ORDER BY n_species DESC, n_checklists DESC, name""")
    obs_idx = {o["name"]: i for i, o in enumerate(observers)}
    # Specialities seen and "Neotropical" species (never recorded in the ABA area
    # nor in Europe) per observer, for the personal card.
    spec_by = {r[0]: r[1].split(",") for r in con.execute("""
        SELECT c.user_display_name, GROUP_CONCAT(DISTINCT d.species_code)
        FROM d_obs d JOIN d_checklist c USING(sub_id)
        JOIN specialty s ON s.species_code = d.species_code AND s.not_counted IS NULL GROUP BY 1""")}
    neo_by = {r[0]: r[1] for r in con.execute("""
        SELECT c.user_display_name, COUNT(DISTINCT d.species_code)
        FROM d_obs d JOIN d_checklist c USING(sub_id)
        JOIN d_species s ON s.species_code = d.species_code
        WHERE s.not_in_aba AND s.not_in_europe GROUP BY 1""")}
    for o in observers:
        o["spec"] = spec_by.get(o["name"], [])
        o["n_neo"] = neo_by.get(o["name"], 0)

    # ---- checklists (columnar, for the map) ------------------------------------------
    cl = rows(con, """
        SELECT c.sub_id, c.lat, c.lng, c.obs_date, c.obs_time, c.n_spp, c.duration_hrs,
               c.effort_distance_km, c.protocol_id, c.all_obs_reported, c.user_display_name,
               c.loc_name, c.loc_id, c.is_hotspot, c.subnational1, c.dist_venue_km,
               c.num_observers, c.nocturnal, c.session_min
        FROM d_checklist c WHERE c.lat IS NOT NULL ORDER BY c.obs_dt""")
    loc_names, loc_idx = [], {}
    for c in cl:
        if c["loc_id"] not in loc_idx:
            loc_idx[c["loc_id"]] = len(loc_names)
            loc_names.append(c["loc_name"])
    checklists = {
        "fields": ["sub", "lat", "lng", "date", "time", "spp", "hrs", "km", "proto",
                   "complete", "obs", "loc", "hotspot", "state", "venue_km", "party",
                   "noct", "session_min"],
        "locs": loc_names,
        "rows": [[c["sub_id"], round(c["lat"], 5), round(c["lng"], 5), c["obs_date"],
                  c["obs_time"], c["n_spp"], r1(c["duration_hrs"], 2),
                  r1(c["effort_distance_km"], 2), c["protocol_id"], c["all_obs_reported"],
                  obs_idx.get(c["user_display_name"]), loc_idx[c["loc_id"]], c["is_hotspot"],
                  c["subnational1"], r1(c["dist_venue_km"], 2), c["num_observers"],
                  c["nocturnal"], c["session_min"]] for c in cl],
    }

    # ---- daily series + baseline -----------------------------------------------------
    stats = defaultdict(dict)  # (region, date) -> row
    for r in rows(con, "SELECT * FROM daily_stats"):
        stats[r["region"]][r["date"]] = r
    years = CONFIG["baseline"]["years"]
    daily = []
    for day in daterange(WINDOW_START, WINDOW_END):
        iso = day.isoformat()
        rec = {"date": iso, "congress": cs <= iso <= ce, "future": day > today,
               "partial": day == today}
        ours = rows(con, """SELECT o.role, COUNT(*) n, COUNT(DISTINCT c.user_display_name) u
                            FROM d_checklist c JOIN d_observer o ON o.name = c.user_display_name
                            WHERE c.obs_date = ? GROUP BY o.role""", (iso,))
        rec["checklists"] = {r["role"]: r["n"] for r in ours}
        rec["observers"] = {r["role"]: r["u"] for r in ours}
        rec["species"] = one(con, """SELECT COUNT(DISTINCT species_code) FROM d_obs
                                     JOIN d_checklist USING(sub_id) WHERE obs_date = ?""", (iso,))
        for reg_key, regs in (("peninsula", STATES), ("merida", [host])):
            cur = [stats[r].get(iso) for r in regs]
            rec[f"ebird_{reg_key}"] = (None if day > today or not all(cur) else
                                       {"checklists": sum(x["num_checklists"] for x in cur),
                                        "contributors": sum(x["num_contributors"] for x in cur)})
            base = []
            for y in years:
                try:
                    bd = day.replace(year=y).isoformat()
                except ValueError:
                    continue
                b = [stats[r].get(bd) for r in regs]
                if all(b):
                    base.append({"year": y, "checklists": sum(x["num_checklists"] for x in b),
                                 "contributors": sum(x["num_contributors"] for x in b)})
            rec[f"baseline_{reg_key}"] = base
        daily.append(rec)

    # Peninsula species per year (same calendar span as this year's data so far)
    span_end = last_day
    has_base = one(con, f"""SELECT COUNT(*) FROM daily_species
                            WHERE substr(date,1,4) <> '{WINDOW_START.year}'""") > 0
    by_year = {}
    for y in (years + [WINDOW_START.year]) if has_base else []:
        a = WINDOW_START.replace(year=y).isoformat()
        b = span_end.replace(year=y).isoformat()
        cum, seen = [], set()
        for day in daterange(WINDOW_START.replace(year=y), span_end.replace(year=y)):
            seen |= {r[0] for r in con.execute(
                "SELECT species_code FROM daily_species WHERE date = ?", (day.isoformat(),))}
            cum.append(len(seen))
        by_year[y] = {"total": len(seen), "cumulative": cum,
                      "checklists": sum(stats[r].get(d.isoformat(), {}).get("num_checklists", 0)
                                        for r in STATES
                                        for d in daterange(dt.date.fromisoformat(a),
                                                           dt.date.fromisoformat(b)))}

    # ---- hourly profile on congress days ---------------------------------------------
    hourly = rows(con, f"""
        SELECT CAST(substr(c.obs_time,1,2) AS INTEGER) AS hour, o.role, COUNT(*) AS n
        FROM d_checklist c JOIN d_observer o ON o.name = c.user_display_name
        WHERE c.obs_time IS NOT NULL AND c.obs_date BETWEEN '{cs}' AND '{ce}'
        GROUP BY 1, 2 ORDER BY 1""")

    # ---- species -----------------------------------------------------------------------
    n_complete = one(con, "SELECT SUM(all_obs_reported) FROM d_checklist") or 1
    base_days = one(con, f"""SELECT COUNT(DISTINCT date) FROM daily_species
                             WHERE substr(date,1,4) <> '{WINDOW_START.year}'""") or 1
    validated = {r[0] for r in con.execute(
        "SELECT DISTINCT species_code FROM daily_species WHERE substr(date,1,4) = ?",
        (str(WINDOW_START.year),))}
    species = rows(con, f"""
        SELECT s.*, (SELECT COUNT(DISTINCT date) FROM daily_species b
                      WHERE b.species_code = s.species_code
                        AND substr(b.date,1,4) <> '{WINDOW_START.year}') * 1.0 / {base_days}
                     AS base_freq
        FROM d_species s ORDER BY s.taxon_order""")
    for s in species:
        s["freq"] = round(s["n_complete"] / n_complete, 4)
        s["base_freq"] = round(s["base_freq"], 3) if has_base else None
        # "Rare" = flagged by eBird AND unusual on these dates: one notable subspecies
        # record must not make Great-tailed Grackle a rarity.
        s["rare"] = bool(s["is_notable"]) and (s["base_freq"] is None or s["base_freq"] < 0.2)
        # Not seen on these dates in earlier years. Earlier years are validated records only,
        # so a 2026 record that is not yet in eBird's validated data is "pending review".
        s["season"] = (None if not has_base or s["base_freq"] > 0 else
                       "new" if s["species_code"] in validated else "pending")
        for k in ("not_in_aba", "not_in_europe", "is_notable"):
            s[k] = bool(s[k])

    specialties = rows(con, """
        SELECT sp.species_code, t.com_name, t.sci_name, sp.status, sp.not_counted,
               COALESCE(s.n_checklists, 0) AS n_checklists, COALESCE(s.n_observers, 0) AS n_observers,
               COALESCE(s.n_attendees, 0) AS n_attendees, s.first_dt, s.first_observer
        FROM specialty sp JOIN taxonomy t USING(species_code)
        LEFT JOIN d_species s USING(species_code)
        ORDER BY CASE sp.status WHEN 'endemic' THEN 0 WHEN 'cozumel' THEN 1 ELSE 2 END, t.taxon_order""")

    families = rows(con, """
        SELECT family_com_name AS family, family_sci_name AS sci, COUNT(*) AS n_species,
               SUM(n_checklists) AS n_records, MIN(taxon_order) AS ord
        FROM d_species GROUP BY 1, 2 ORDER BY n_species DESC""")

    # Species accumulation curve through the window (by checklist start)
    acc, seen = [], set()
    for r in con.execute("""SELECT c.obs_dt, d.species_code FROM d_obs d JOIN d_checklist c USING(sub_id)
                            ORDER BY c.obs_date, c.obs_time IS NULL, c.obs_dt"""):
        if r[1] not in seen:
            seen.add(r[1])
            acc.append([r[0], len(seen)])

    # ---- hotspots / locations ------------------------------------------------------------
    hotspots = rows(con, """
        SELECT c.loc_id, c.loc_name AS name, c.lat, c.lng, c.is_hotspot, c.subnational1,
               COUNT(DISTINCT c.sub_id) AS n_checklists,
               COUNT(DISTINCT c.user_display_name) AS n_observers,
               COUNT(DISTINCT d.species_code) AS n_species,
               ROUND(MIN(c.dist_venue_km), 2) AS venue_km
        FROM d_checklist c LEFT JOIN d_obs d USING(sub_id)
        GROUP BY c.loc_id ORDER BY n_checklists DESC LIMIT 60""")

    # Notable rows can carry subspecies codes: species_code is the rolled-up species.
    notable = rows(con, f"""
        SELECT COALESCE(CASE WHEN t.category = 'species' THEN t.species_code END, t.report_as,
                        n.species_code) AS species_code,
               n.species_code AS taxon_code, n.com_name, n.sci_name, n.loc_name, n.lat, n.lng,
               n.obs_dt, n.how_many, n.obs_valid, n.obs_reviewed, n.has_media,
               n.user_display_name, n.sub_id, n.subnational1
        FROM notable n LEFT JOIN taxonomy t ON t.species_code = n.species_code
        WHERE substr(n.obs_dt,1,10) BETWEEN '{ev['window_start']}' AND '{ev['window_end']}'
        GROUP BY n.sub_id, n.species_code ORDER BY n.obs_dt DESC""")

    # ---- records & fun facts ----------------------------------------------------------
    def best(sql):
        r = con.execute(sql).fetchone()
        return dict(r) if r else None

    base_cols = ("sub_id, user_display_name AS name, obs_date, obs_time, loc_name, n_spp, "
                 "duration_hrs, effort_distance_km, num_observers")
    # Records only count proper outings: complete stationary/traveling/area checklists,
    # so a forgotten-to-stop 21 h list with one species can't win.
    ok = "all_obs_reported = 1 AND protocol_id IN ('P21', 'P22', 'P23') AND n_spp >= 1"
    records = {
        "biggest_list": best(f"SELECT {base_cols} FROM d_checklist WHERE {ok} ORDER BY n_spp DESC, duration_hrs LIMIT 1"),
        # at least 2 species an hour: an all-day list left running in town is not a marathon
        "longest": best(f"""SELECT {base_cols} FROM d_checklist WHERE {ok} AND n_spp >= 10
                            AND duration_hrs <= 24 AND n_spp >= 2 * duration_hrs
                            ORDER BY duration_hrs DESC, n_spp DESC LIMIT 1"""),
        "farthest": best(f"""SELECT {base_cols} FROM d_checklist WHERE {ok} AND n_spp >= 10
                             AND protocol_id = 'P22' ORDER BY effort_distance_km DESC LIMIT 1"""),
        "dawn": best(f"""SELECT {base_cols} FROM d_checklist WHERE {ok} AND n_spp >= 5
                         AND obs_time >= '04:00' AND (nocturnal = 0 OR duration_hrs >= 1)
                         ORDER BY obs_time, n_spp DESC LIMIT 1"""),
        # eBird marks any pre-dawn start "nocturnal", so that flag can't exclude dawn outings.
        # Night owl: the latest start between 19:00 and 02:00 (after midnight counts as later).
        "owl": best(f"""SELECT {base_cols} FROM d_checklist
                        WHERE (obs_time >= '19:00' OR obs_time < '02:00') AND n_spp >= 1
                          AND all_obs_reported = 1
                        ORDER BY (obs_time < '02:00') DESC, obs_time DESC LIMIT 1"""),
        "efficient": best(f"""SELECT {base_cols}, ROUND(n_spp / duration_hrs, 1) AS rate
                              FROM d_checklist WHERE {ok} AND duration_hrs >= 1
                              ORDER BY n_spp / duration_hrs DESC LIMIT 1"""),
        # one 98-observer list nobody shared is a typo: cap at a plausible group size
        "party": best(f"""SELECT {base_cols} FROM d_checklist WHERE n_spp >= 1 AND num_observers <= 30
                          ORDER BY num_observers DESC, event_size DESC LIMIT 1"""),
        "venue_list": best(f"""SELECT {base_cols}, ROUND(dist_venue_km, 2) AS venue_km FROM d_checklist
                               WHERE dist_venue_km <= {venue['near_km']} AND n_spp >= 1
                               ORDER BY n_spp DESC LIMIT 1"""),
        "flock": best("""SELECT c.sub_id, c.user_display_name AS name, c.obs_date, c.loc_name,
                                d.how_many, t.com_name
                         FROM d_obs d JOIN d_checklist c USING(sub_id)
                         JOIN taxonomy t ON t.species_code = d.species_code
                         WHERE d.how_many IS NOT NULL ORDER BY d.how_many DESC LIMIT 1"""),
    }
    # Shared lists: name everyone who shared the record outing.
    for r in records.values():
        if r and r.get("sub_id"):
            r["with"] = [x[0] for x in con.execute(f"""
                SELECT user_display_name FROM d_checklist WHERE event_key =
                  (SELECT event_key FROM d_checklist WHERE sub_id = ?)
                AND user_display_name NOT IN (?, '{ANONYMOUS}') ORDER BY 1""", (r["sub_id"], r["name"]))]
    logo_code = one(con, "SELECT species_code FROM taxonomy WHERE sci_name = ?",
                    (ev["logo_species_sci"],))
    logo = one(con, """SELECT species_code, com_name, sci_name, n_checklists, n_observers,
                              n_attendees, total_count, first_dt, first_observer
                       FROM d_species WHERE species_code = ?""", (logo_code,))
    if logo is None and logo_code:
        logo = {"species_code": logo_code, "n_checklists": 0}
    logo_daily = rows(con, """SELECT c.obs_date AS date, COUNT(*) AS n FROM d_obs d
                              JOIN d_checklist c USING(sub_id) WHERE d.species_code = ?
                              GROUP BY 1 ORDER BY 1""", (logo_code,))

    session = dict(con.execute(f"""
        SELECT COUNT(*) AS checklists, COALESCE(ROUND(SUM(c.session_min)/60.0, 1), 0) AS hours,
               COUNT(DISTINCT c.user_display_name) AS birders
        FROM d_checklist c JOIN d_observer o ON o.name = c.user_display_name
        WHERE o.role = 'attendee' AND c.session_min >= 15""").fetchone())
    session["attendee_checklists_congress"] = one(con, f"""
        SELECT COUNT(*) FROM d_checklist c JOIN d_observer o ON o.name = c.user_display_name
        WHERE o.role = 'attendee' AND c.obs_date BETWEEN '{cs}' AND '{ce}'""")
    session["venue_checklists"] = one(con, f"""SELECT COUNT(*) FROM d_checklist
        WHERE dist_venue_km <= {venue['near_km']}""")

    platforms = rows(con, """SELECT COALESCE(submission_method,'unknown') AS method, COUNT(*) AS n
                             FROM d_checklist GROUP BY 1 ORDER BY 2 DESC""")
    protocols = rows(con, """SELECT COALESCE(protocol_id,'?') AS protocol, COUNT(*) AS n
                             FROM d_checklist GROUP BY 1 ORDER BY 2 DESC""")
    party = rows(con, """SELECT MIN(COALESCE(num_observers,1), 10) AS size, COUNT(*) AS n
                         FROM d_checklist GROUP BY 1 ORDER BY 1""")
    durations = rows(con, """SELECT CASE WHEN duration_hrs IS NULL THEN -1
                                    ELSE MIN(CAST(duration_hrs * 4 AS INTEGER), 24) END AS q,
                                    COUNT(*) AS n FROM d_checklist GROUP BY 1 ORDER BY 1""")
    states = rows(con, """SELECT subnational1 AS state, COUNT(*) AS checklists,
                                 COUNT(DISTINCT user_display_name) AS observers
                          FROM d_checklist GROUP BY 1 ORDER BY 2 DESC""")
    arrivals = rows(con, """SELECT first_date, last_date FROM d_observer WHERE role = 'attendee'""")

    lifers = {
        "not_in_aba": sum(1 for s in species if s["not_in_aba"]),
        "not_in_europe": sum(1 for s in species if s["not_in_europe"]),
        "neither": sum(1 for s in species if s["not_in_aba"] and s["not_in_europe"]),
        # without the baseline download every species would look unusual
        "unusual": sum(1 for s in species if s["season"] == "new") if has_base else None,
    }

    star = rows(con, """SELECT species_code, com_name, sci_name, n_photo, n_audio, n_video,
                               n_media_checklists, n_checklists, specialty
                        FROM d_species WHERE n_photo + n_audio + n_video > 0
                        ORDER BY n_photo + n_audio + n_video DESC LIMIT 15""")
    breeding = rows(con, """SELECT d.breeding_code AS code, COUNT(*) AS n FROM d_obs d
                            JOIN d_checklist c USING(sub_id) WHERE d.breeding_code IS NOT NULL
                            AND d.breeding_code <> 'FO' GROUP BY 1 ORDER BY 2 DESC""")
    exotic = rows(con, """SELECT o.exotic AS cat, t.com_name, COUNT(*) AS n FROM observation o
                          JOIN d_checklist c USING(sub_id) JOIN taxonomy t ON t.species_code = o.species_code
                          WHERE o.exotic IS NOT NULL GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 10""")
    groups = dict(con.execute("""SELECT COUNT(*) AS events, COALESCE(SUM(CASE WHEN event_size > 1 THEN 1 ELSE 0 END), 0) AS shared,
                                        COALESCE(MAX(event_size), 0) AS biggest FROM (SELECT event_key, MAX(event_size) AS event_size
                                        FROM d_checklist GROUP BY event_key)""").fetchone())
    kpi = _kpis(con)
    kpi_congress = _kpis(con, f"c.obs_date BETWEEN '{cs}' AND '{ce}'")
    kpi_attendee = _kpis(con, "c.user_display_name IN (SELECT name FROM d_observer WHERE role='attendee')")
    # Species eBird hides (sensitive) or that are possibly extinct are shown but not scored.
    kpi["specialties_found"] = sum(1 for s in specialties if s["n_checklists"] and not s["not_counted"])
    kpi["specialties_total"] = sum(1 for s in specialties if not s["not_counted"])
    kpi["notable_species"] = sum(1 for s in species if s["rare"])
    # how each attendee was identified: programme match, hand review, or activity only
    kpi["attendee_source"] = dict(con.execute(
        "SELECT attendee_source, COUNT(*) FROM d_observer WHERE role = 'attendee' GROUP BY 1").fetchall())

    meta = {
        "event": ev, "venue": venue, "schedule": CONFIG["schedule"], "states": STATES,
        "host": host, "baseline_years": years,
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "fetched_at": one(con, "SELECT value FROM meta WHERE key='fetched_at'"),
        "today": today.isoformat(), "last_day": last_day.isoformat(),
        "region_names": {r["code"]: r["name"] for r in rows(con, "SELECT code, name FROM region")},
        "coverage": _coverage(con, stats),
        # data-completeness flags: the site hides what a missing step would distort
        "has_history": one(con, "SELECT value FROM meta WHERE key='has_history'") == "1",
        "has_baseline": has_base,
        "lifer_lists_complete": one(con, "SELECT value FROM meta WHERE key='lifer_lists_complete'") == "1",
    }

    out = {
        "meta": meta, "kpi": kpi, "kpi_congress": kpi_congress, "kpi_attendee": kpi_attendee,
        "daily": daily, "by_year": by_year, "hourly": hourly, "species": species,
        "specialties": specialties, "families": families, "accumulation": acc,
        "hotspots": hotspots, "notable": notable, "records": records, "logo": logo,
        "logo_daily": logo_daily, "session": session, "platforms": platforms,
        "protocols": protocols, "party": party, "durations": durations, "states": states,
        "arrivals": arrivals, "lifers": lifers, "observers": observers,
        "star": star, "breeding": breeding, "exotic": exotic, "groups": groups,
    }
    _dump(SITE_DATA / "dashboard.json", out)
    _dump(SITE_DATA / "checklists.json", checklists)
    log.info("exported %d checklists, %d observers, %d species", len(cl), len(observers),
             len(species))


def _coverage(con, stats):
    """Our checklist count vs eBird's official contributor count, per state and day."""
    out = []
    for r in rows(con, """SELECT c.obs_date AS date, c.subnational1 AS region,
                                 COUNT(DISTINCT c.user_display_name) AS ours
                          FROM d_checklist c GROUP BY 1, 2"""):
        s = stats.get(r["region"], {}).get(r["date"])
        if s:
            out.append({**r, "ebird_contributors": s["num_contributors"]})
    return out


def _dump(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":"), default=str))
    log.info("wrote %s (%.0f kB)", path.name, path.stat().st_size / 1024)
