"""Derived tables (d_*) built from the raw eBird tables.

* d_obs        observations rolled up to species (subspecies groups, forms and
               domestic types count for their species; spuhs, slashes and hybrids drop)
* d_checklist  checklists with location, distance to the venue, species count,
               shared-checklist key and session overlap
* d_observer   one row per observer: effort totals and role
               (regular / attendee / visitor)
* d_species    one row per species: how often, by whom, first record, flags
"""

from __future__ import annotations

import collections
import csv
import datetime as dt
import logging
import math
import re

from .config import CONFIG, CONGRESS_END, CONGRESS_START, REF_DIR, WINDOW_START
from .db import connect, set_meta
from .participants import match as match_participants

# Tour companies and guiding accounts: never counted as attendees by the fallback rule.
ORG = re.compile(r"\b(tours?|birding|birdwatching|excursions?|adventures?|expeditions?|safaris?|travel)\b", re.I)

log = logging.getLogger("build")

# eBird shows hidden users under one name: many people, never one observer.
ANONYMOUS = "Anonymous eBirder"
# Distance that counts as birding: traveling protocol at a walking/birding pace (≤ 10 km/h).
BIRDING_KM = ("CASE WHEN protocol_id = 'P22' AND effort_distance_km <= 10 * duration_hrs "
              "THEN effort_distance_km ELSE 0 END")


def haversine_km(lat1, lng1, lat2, lng2):
    if None in (lat1, lng1, lat2, lng2):
        return None
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _minutes(hhmm: str) -> int:
    h, m = hhmm.split(":")
    return int(h) * 60 + int(m)


def _session_blocks():
    """{date: [(start_min, end_min, label)]} for scientific-session blocks only."""
    social = ("Icebreaker", "Banquet", "Round tables", "IOU members meeting", "Workshops",
              "Poster")
    out = {}
    for day in CONFIG["schedule"]:
        out[day["date"]] = [(_minutes(b["start"]), _minutes(b["end"]), b["label"])
                            for b in day["blocks"] if not b["label"].startswith(social)]
    return out


def session_overlap_min(obs_date, obs_time, duration_hrs, blocks=None):
    """Minutes of a checklist that fall inside talk sessions of that day."""
    if not obs_time or not duration_hrs:
        return 0
    blocks = blocks if blocks is not None else _session_blocks()
    day = blocks.get(obs_date)
    if not day:
        return 0
    a = _minutes(obs_time)
    b = a + duration_hrs * 60
    return int(sum(max(0, min(b, e) - max(a, s)) for s, e, _ in day))


def _participants(con) -> None:
    """Programme matches (participant_match) and hand-checked decisions (attendee_review)."""
    con.execute("DROP TABLE IF EXISTS attendee_review")
    con.execute("CREATE TABLE attendee_review (ebird_name TEXT PRIMARY KEY, decision TEXT, note TEXT)")
    with open(REF_DIR / "attendee_review.csv", newline="") as f:
        review = [(r["ebird_name"], r["decision"], r["note"]) for r in csv.DictReader(f)]
    con.executemany("INSERT OR REPLACE INTO attendee_review VALUES (?, ?, ?)", review)
    unlisted = {n for n, d, _ in review if d == "not_listed"}
    with open(REF_DIR / "ioc_participants.csv", newline="") as f:
        parts = [(r["name"], r["role"]) for r in csv.DictReader(f)]
    names = [r[0] for r in con.execute("SELECT DISTINCT user_display_name FROM checklist")]
    hits = match_participants(names, parts)
    con.execute("DROP TABLE IF EXISTS participant_match")
    con.execute("CREATE TABLE participant_match (ebird_name TEXT, participant TEXT, p_role TEXT)")
    con.executemany("INSERT INTO participant_match VALUES (?, ?, ?)",
                    [(n, p, r) for n, ps in hits.items() if n not in unlisted for p, r in ps])
    log.info("programme: %d participants, %d eBird names matched, %d reviewed by hand",
             len(parts), len(hits) - len(unlisted & set(hits)), len(review))


def _attendee_trips(con) -> None:
    """When did attendees start the trip that took them to the congress?

    A trip is a run of days with checklists in the peninsula, gaps of at most 4 days,
    that reaches the week before the congress. Uses the look-back feed as well as the
    window, so it tells whether window_start is early enough.
    """
    att = {r[0] for r in con.execute(
        "SELECT name FROM d_observer WHERE role = 'attendee' AND attendee_source = 'programme'")}
    anchor = CONGRESS_START - dt.timedelta(days=7)
    days = collections.defaultdict(set)
    for u, d in con.execute("SELECT user_display_name, obs_date FROM feed WHERE obs_date >= ?",
                            ((CONGRESS_START - dt.timedelta(days=90)).isoformat(),)):
        if u in att:
            days[u].add(dt.date.fromisoformat(d))
    starts = []
    for ds in days.values():
        ds = sorted(ds)
        start = None
        for i, d in enumerate(ds):
            if start is None or (d - ds[i - 1]).days > 4:
                start = d
            if d >= anchor:
                starts.append(start)
                break
    if not starts:
        return
    covered = sum(1 for d in starts if d >= WINDOW_START) / len(starts)
    set_meta(con, "earliest_attendee_trip", min(starts).isoformat())
    set_meta(con, "attendee_trips_in_window", round(covered, 3))
    log.info("attendee trips: %d, earliest start %s, %.0f%% start on or after window_start %s",
             len(starts), min(starts), 100 * covered, WINDOW_START)
    if min(starts) < WINDOW_START:
        log.warning("some attendees started their trip before window_start: consider %s", min(starts))


def build() -> None:
    con = connect()
    v = CONFIG["venue"]
    con.create_function("haversine_km", 4, haversine_km, deterministic=True)
    blocks = _session_blocks()
    con.create_function("session_overlap_min", 3,
                        lambda d_, t, h: session_overlap_min(d_, t, h, blocks),
                        deterministic=True)
    cs, ce = CONGRESS_START.isoformat(), CONGRESS_END.isoformat()
    host = CONFIG["regions"]["host_subnational2"]

    con.executescript("""
    DROP TABLE IF EXISTS d_obs;
    -- One row per checklist and species. Subspecies groups, forms, intergrades and
    -- domestic types count for their species; spuhs, slashes and hybrids are dropped.
    -- An explicit count of 0 means "looked for, not found"; escapees ('X') don't count.
    CREATE TABLE d_obs AS
    SELECT o.sub_id,
           CASE WHEN t.category = 'species' THEN t.species_code ELSE t.report_as END AS species_code,
           GROUP_CONCAT(o.species_code) AS taxon_code,
           SUM(o.how_many) AS how_many,
           SUM(COALESCE(o.n_photo, 0)) AS n_photo, SUM(COALESCE(o.n_audio, 0)) AS n_audio,
           SUM(COALESCE(o.n_video, 0)) AS n_video, MAX(o.breeding_code) AS breeding_code
    FROM observation o JOIN taxonomy t ON t.species_code = o.species_code
    WHERE (t.category = 'species'
           OR (t.category IN ('issf','form','intergrade','domestic') AND t.report_as IS NOT NULL))
      AND COALESCE(o.how_many, 1) > 0
      AND COALESCE(o.exotic, '') <> 'X'
    GROUP BY 1, 2;
    CREATE INDEX ix_dobs_sub ON d_obs(sub_id);
    CREATE INDEX ix_dobs_sp ON d_obs(species_code);
    """)

    con.execute("DROP TABLE IF EXISTS d_checklist")
    con.execute(f"""
    CREATE TABLE d_checklist AS
    SELECT c.*,
           l.name AS loc_name, l.lat, l.lng, l.subnational2, l.is_hotspot,
           haversine_km(l.lat, l.lng, {v['lat']}, {v['lng']}) AS dist_venue_km,
           (SELECT COUNT(DISTINCT species_code) FROM d_obs d WHERE d.sub_id = c.sub_id) AS n_spp,
           (SELECT COALESCE(SUM(how_many), 0) FROM d_obs d WHERE d.sub_id = c.sub_id) AS n_birds,
           (SELECT COALESCE(SUM(n_photo), 0) FROM observation o WHERE o.sub_id = c.sub_id) AS n_photo,
           (SELECT COALESCE(SUM(n_audio), 0) FROM observation o WHERE o.sub_id = c.sub_id) AS n_audio,
           (SELECT COALESCE(SUM(n_video), 0) FROM observation o WHERE o.sub_id = c.sub_id) AS n_video,
           -- shared copies of a checklist: eBird group id, else same place/start/effort
           COALESCE(c.group_id, CASE WHEN c.obs_time IS NULL THEN c.sub_id ELSE
             c.loc_id || '|' || c.obs_dt || '|' || COALESCE(c.protocol_id,'') || '|' ||
             COALESCE(ROUND(c.duration_hrs, 1), '') || '|' ||
             COALESCE(ROUND(c.effort_distance_km, 1), '') END) AS event_key,
           session_overlap_min(c.obs_date, c.obs_time, c.duration_hrs) AS session_min,
           (c.obs_date BETWEEN '{cs}' AND '{ce}') AS is_congress
    FROM checklist c
    JOIN feed f ON f.sub_id = c.sub_id AND f.in_window = 1
    LEFT JOIN location l ON l.loc_id = c.loc_id
    WHERE c.obs_date BETWEEN '{CONFIG['event']['window_start']}' AND '{CONFIG['event']['window_end']}'
    """)
    con.execute("CREATE INDEX ix_dcl_user ON d_checklist(user_display_name)")
    con.execute("""
    ALTER TABLE d_checklist ADD COLUMN event_size INTEGER""")
    con.execute("""
    UPDATE d_checklist SET event_size = (
      SELECT COUNT(*) FROM d_checklist x WHERE x.event_key = d_checklist.event_key)""")

    # ---- observers ----------------------------------------------------------------
    _participants(con)
    con.create_function("is_org", 1, lambda n: int(bool(ORG.search(n or ""))), deterministic=True)
    prior_start = (WINDOW_START - dt.timedelta(days=CONFIG["history"]["lookback_days"])).isoformat()
    # Pre-congress trips start before the window: the last two weeks don't make a regular.
    prior_end = (WINDOW_START - dt.timedelta(days=14)).isoformat()
    has_history = con.execute("SELECT COUNT(*) FROM feed WHERE in_window = 0").fetchone()[0] > 0
    if not has_history:
        log.warning("no look-back feed (run the 'history' step): nobody can be a regular")
    con.execute("DROP TABLE IF EXISTS d_observer")
    con.execute(f"""
    CREATE TABLE d_observer AS
    WITH w AS (
      SELECT user_display_name AS name,
             COUNT(*) AS n_checklists,
             SUM(all_obs_reported) AS n_complete,
             COUNT(DISTINCT event_key) AS n_events,
             SUM(CASE WHEN event_size > 1 THEN 1 ELSE 0 END) AS n_shared,
             ROUND(SUM(COALESCE(duration_hrs, 0)), 2) AS hours,
             -- distance at a birding pace only (traveling, at most 10 km/h): no driving lists
             ROUND(SUM({BIRDING_KM}), 2) AS km,
             COUNT(DISTINCT obs_date) AS n_days,
             MIN(obs_date) AS first_date, MAX(obs_date) AS last_date,
             MAX(n_spp) AS best_list,
             SUM(CASE WHEN obs_date BETWEEN '{cs}' AND '{ce}' AND subnational2 = '{host}'
                      THEN 1 ELSE 0 END) AS n_merida_congress,
             COUNT(DISTINCT CASE WHEN obs_date BETWEEN '{cs}' AND '{ce}' AND subnational2 = '{host}'
                      THEN obs_date END) AS n_merida_congress_days,
             SUM(CASE WHEN dist_venue_km <= {v['near_km']} THEN 1 ELSE 0 END) AS n_near_venue,
             SUM(CASE WHEN dist_venue_km <= {v['near_km']} AND obs_date BETWEEN '{cs}' AND '{ce}'
                      THEN 1 ELSE 0 END) AS n_near_venue_congress,
             SUM(session_min) AS session_min,
             SUM(n_photo) AS n_photo, SUM(n_audio) AS n_audio, SUM(n_video) AS n_video,
             SUM(n_photo + n_audio + n_video) AS n_media,
             SUM(COALESCE(merlin_sound, 0)) AS n_merlin
      FROM d_checklist GROUP BY user_display_name
    ),
    s AS (
      SELECT c.user_display_name AS name, COUNT(DISTINCT d.species_code) AS n_species,
             COUNT(DISTINCT CASE WHEN sp.species_code IS NOT NULL THEN d.species_code END) AS n_specialties
      FROM d_checklist c JOIN d_obs d ON d.sub_id = c.sub_id
      LEFT JOIN specialty sp ON sp.species_code = d.species_code AND sp.not_counted IS NULL
      GROUP BY c.user_display_name
    ),
    h AS (
      SELECT user_display_name AS name, COUNT(*) AS n_prior, MAX(obs_date) AS last_prior,
             COUNT(DISTINCT CASE WHEN obs_date < '{prior_end}' THEN substr(obs_date, 1, 7) END) AS n_prior_months
      FROM feed WHERE in_window = 0 AND obs_date >= '{prior_start}' GROUP BY user_display_name
    ),
    t AS (
      SELECT user_display_name AS name, MAX(user_id) AS user_id, MAX(profile_handle) AS profile_handle
      FROM top100 GROUP BY user_display_name
    ),
    pm AS (
      SELECT ebird_name AS name, MAX(p_role = 'presenter') AS presenter
      FROM participant_match GROUP BY ebird_name
    )
    SELECT w.*, COALESCE(s.n_species, 0) AS n_species, COALESCE(s.n_specialties, 0) AS n_specialties,
           COALESCE(h.n_prior, 0) AS n_prior, h.last_prior,
           t.user_id, t.profile_handle,
           -- 1. a hand-checked decision (data/reference/attendee_review.csv)
           -- 2. presenters in the programme are attendees, locals included
           -- 3. regular: birded the peninsula in at least two different months of the year
           --    before (a single holiday or an early pre-congress trip is not enough)
           -- 4. co-authors in the programme who are not locals are attendees
           -- 5. fallback for names nobody checked yet: in Mérida on at least two congress
           --    days, or birding near the venue during the congress
           CASE WHEN w.name = '{ANONYMOUS}' THEN 'unknown'
                WHEN r.decision = 'attendee' THEN 'attendee'
                WHEN r.decision = 'local' THEN 'regular'
                WHEN r.decision = 'visitor' THEN 'visitor'
                WHEN pm.presenter = 1 THEN 'attendee'
                WHEN COALESCE(h.n_prior_months, 0) >= 2 THEN 'regular'
                WHEN pm.name IS NOT NULL THEN 'attendee'
                WHEN is_org(w.name) = 0 AND (w.n_merida_congress_days >= 2 OR w.n_near_venue_congress > 0)
                     THEN 'attendee'
                ELSE 'visitor' END AS role,
           CASE WHEN r.decision = 'attendee' THEN 'review'
                WHEN pm.presenter = 1 THEN 'programme'
                WHEN COALESCE(h.n_prior_months, 0) >= 2 OR r.decision IS NOT NULL THEN NULL
                WHEN pm.name IS NOT NULL THEN 'programme'
                WHEN is_org(w.name) = 0 AND (w.n_merida_congress_days >= 2 OR w.n_near_venue_congress > 0)
                     THEN 'activity' END AS attendee_source
    FROM w LEFT JOIN s USING(name) LEFT JOIN h USING(name) LEFT JOIN t USING(name)
    LEFT JOIN pm USING(name) LEFT JOIN attendee_review r ON r.ebird_name = w.name
    """)

    # ---- the attendee data set ----------------------------------------------------
    # 1: an attendee's own checklist. 2: an "Anonymous eBirder" list that belongs to the
    # congress: a shared copy of an attendee's outing, or birding by the venue during it.
    con.execute("ALTER TABLE d_checklist ADD COLUMN attendee_list INTEGER")
    con.execute(f"""
    UPDATE d_checklist SET attendee_list = CASE
      WHEN user_display_name IN (SELECT name FROM d_observer WHERE role = 'attendee') THEN 1
      WHEN user_display_name = '{ANONYMOUS}' AND (
           event_key IN (SELECT x.event_key FROM d_checklist x JOIN d_observer o
                         ON o.name = x.user_display_name AND o.role = 'attendee')
           OR (is_congress AND dist_venue_km <= {v['near_km']})) THEN 2
      ELSE 0 END""")
    n_anon = con.execute("SELECT COUNT(*) FROM d_checklist WHERE attendee_list = 2").fetchone()[0]
    log.info("attendee data set: %d checklists, %d of them anonymous lists linked to attendees",
             con.execute("SELECT COUNT(*) FROM d_checklist WHERE attendee_list > 0").fetchone()[0], n_anon)

    # ---- species ------------------------------------------------------------------
    lif = CONFIG["lifers"]
    aba = ",".join(f"'{r}'" for r in lif["aba"])
    eur = ",".join(f"'{r}'" for r in lif["europe"])
    con.execute("DROP TABLE IF EXISTS lifer_override")
    con.execute("CREATE TABLE lifer_override (species_code TEXT, area TEXT)")
    with open(REF_DIR / "lifer_overrides.csv", newline="") as f:
        con.executemany("INSERT INTO lifer_override VALUES (?, ?)",
                        [(r["species_code"], r["area"]) for r in csv.DictReader(f)])
    con.execute("DROP TABLE IF EXISTS d_species")
    con.execute(f"""
    CREATE TABLE d_species AS
    WITH x AS (
      SELECT d.species_code, c.sub_id, c.event_key, c.user_display_name, c.all_obs_reported, c.obs_dt,
             c.obs_date, d.how_many, o.role, c.subnational2, c.subnational1,
             d.n_photo, d.n_audio, d.n_video, d.breeding_code
      FROM d_obs d JOIN d_checklist c ON c.sub_id = d.sub_id
      LEFT JOIN d_observer o ON o.name = c.user_display_name
    )
    SELECT x.species_code, t.com_name, t.sci_name, t.family_com_name, t.family_sci_name,
           t.order_name, t.taxon_order,
           COUNT(DISTINCT x.sub_id) AS n_checklists,
           COUNT(DISTINCT x.event_key) AS n_events,
           COUNT(DISTINCT CASE WHEN x.all_obs_reported = 1 THEN x.sub_id END) AS n_complete,
           COUNT(DISTINCT x.user_display_name) AS n_observers,
           COUNT(DISTINCT CASE WHEN x.role = 'attendee' THEN x.user_display_name END) AS n_attendees,
           MAX(x.how_many) AS max_count,
           SUM(COALESCE(x.how_many, 0)) AS total_count,
           SUM(x.n_photo) AS n_photo, SUM(x.n_audio) AS n_audio, SUM(x.n_video) AS n_video,
           COUNT(DISTINCT CASE WHEN x.n_photo + x.n_audio + x.n_video > 0 THEN x.sub_id END) AS n_media_checklists,
           -- FO (flyover) lives in eBird's breeding-code field but says nothing about breeding
           COUNT(DISTINCT CASE WHEN x.breeding_code IS NOT NULL AND x.breeding_code <> 'FO'
                               THEN x.sub_id END) AS n_breeding,
           COUNT(DISTINCT x.obs_date) AS n_days,
           COUNT(DISTINCT CASE WHEN x.subnational2 = '{host}' THEN x.sub_id END) AS n_merida,
           GROUP_CONCAT(DISTINCT x.subnational1) AS states,
           sp.status AS specialty,
           -- eBird country lists include escapes (Yucatan Jay in the US, Harris's Hawk in Spain):
           -- data/reference/lifer_overrides.csv says which ones don't count
           ((SELECT COUNT(*) FROM region_species r WHERE r.species_code = x.species_code
              AND r.region IN ({aba})) = 0
            OR x.species_code IN (SELECT species_code FROM lifer_override WHERE area = 'aba')) AS not_in_aba,
           ((SELECT COUNT(*) FROM region_species r WHERE r.species_code = x.species_code
              AND r.region IN ({eur})) = 0
            OR x.species_code IN (SELECT species_code FROM lifer_override WHERE area = 'europe')) AS not_in_europe,
           -- notable rows can carry subspecies codes: roll them up like d_obs
           EXISTS (SELECT 1 FROM notable n JOIN taxonomy tn ON tn.species_code = n.species_code
              WHERE COALESCE(CASE WHEN tn.category = 'species' THEN tn.species_code END, tn.report_as) = x.species_code
              AND substr(n.obs_dt, 1, 10) BETWEEN '{CONFIG['event']['window_start']}'
                                              AND '{CONFIG['event']['window_end']}') AS is_notable
    FROM x JOIN taxonomy t ON t.species_code = x.species_code
    LEFT JOIN specialty sp ON sp.species_code = x.species_code
    GROUP BY x.species_code
    """)
    # First record of each species (untimed checklists come last on their day).
    first = {r[0]: (r[1], r[2]) for r in con.execute("""
        SELECT d.species_code, c.user_display_name, c.obs_dt FROM d_obs d JOIN d_checklist c USING(sub_id)
        ORDER BY c.obs_date, c.obs_time IS NULL, c.obs_dt, c.creation_dt""").fetchall()[::-1]}
    con.execute("ALTER TABLE d_species ADD COLUMN first_observer TEXT")
    con.execute("ALTER TABLE d_species ADD COLUMN first_dt TEXT")
    con.executemany("UPDATE d_species SET first_observer = ?, first_dt = ? WHERE species_code = ?",
                    [(who, when, k) for k, (who, when) in first.items()])

    missing = [r for r in lif["aba"] + lif["europe"] if not con.execute(
        "SELECT 1 FROM region_species WHERE region = ? LIMIT 1", (r,)).fetchone()]
    if missing:
        log.warning("no species list for %s: lifer flags are overstated", ", ".join(missing))
    has_baseline = con.execute(
        "SELECT COUNT(*) FROM daily_species WHERE substr(date, 1, 4) <> ?",
        (str(WINDOW_START.year),)).fetchone()[0] > 0
    _attendee_trips(con)
    set_meta(con, "has_history", int(has_history))
    set_meta(con, "has_baseline", int(has_baseline))
    set_meta(con, "lifer_lists_complete", int(not missing))

    set_meta(con, "built_at", dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"))
    con.commit()
    n = {t: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
         for t in ("d_checklist", "d_observer", "d_species", "d_obs")}
    log.info("built: %s", n)
