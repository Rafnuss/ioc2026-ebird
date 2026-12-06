"""Export site/data/data.json: the IOC attendees' checklists, compact enough for the
browser to filter and count everything itself (congress in Mérida, or the whole trip).

Only attendee data leaves the database: every checklist of an IOC attendee, plus the
"Anonymous eBirder" lists that belong to the congress (see build.py, attendee_list).
Arrays are columnar and indexed (observers, locations, species) to keep the file small.
"""

from __future__ import annotations

import csv
import datetime as dt
import json
import logging
import re

from .build import ANONYMOUS
from .config import (CONFIG, CONGRESS_END, CONGRESS_START, REF_DIR, SITE_DATA, STATES,
                     WINDOW_END, WINDOW_START, daterange, today_local)
from .db import connect

log = logging.getLogger("export")
# species split after the clootl 2025 taxonomy: eBird code -> tree tip
TREE_ALIAS = {"willet2": "willet1", "willet3": "willet1"}


def rows(con, sql, params=()):
    return [dict(r) for r in con.execute(sql, params)]


def one(con, sql, params=()):
    r = con.execute(sql, params).fetchone()
    return None if r is None else r[0]


def r2(x):
    return None if x is None else round(x, 2)


def _minutes(hhmm):
    if not hhmm:
        return -1
    h, m = hhmm.split(":")[:2]
    return int(h) * 60 + int(m)


# ---- Newick: parse, prune to the species seen, write back -----------------------------
def _parse_newick(s: str):
    """Node = [name, length, children]."""
    pos = 0

    def node():
        nonlocal pos
        children = []
        if s[pos] == "(":
            pos += 1
            while True:
                children.append(node())
                if s[pos] == ",":
                    pos += 1
                    continue
                pos += 1  # ')'
                break
        m = re.compile(r"([^:,();]*)(?::([0-9.eE+-]+))?").match(s, pos)
        pos = m.end()
        return [m.group(1), float(m.group(2)) if m.group(2) else 0.0, children]

    return node()


def _prune(n, keep):
    name, length, children = n
    if not children:
        return n if name in keep else None
    kids = [k for k in (_prune(c, keep) for c in children) if k]
    if not kids:
        return None
    if len(kids) == 1:  # collapse a node left with one child
        k = kids[0]
        return [k[0], round(k[1] + length, 3), k[2]]
    return [name, length, kids]


def _newick(n):
    name, length, children = n
    inner = "(" + ",".join(_newick(c) for c in children) + ")" if children else name
    return f"{inner}:{length:g}"


def export() -> None:
    con = connect()
    SITE_DATA.mkdir(parents=True, exist_ok=True)
    ev, venue = CONFIG["event"], CONFIG["venue"]
    host = CONFIG["regions"]["host_subnational2"]
    today = today_local()
    last_day = min(WINDOW_END, today)
    days = [d.isoformat() for d in daterange(WINDOW_START, last_day)]
    day_idx = {d: i for i, d in enumerate(days)}

    # ---- observers: index 0 is the anonymous lists linked to the congress ------------
    presenters = {r[0] for r in con.execute(
        "SELECT ebird_name FROM participant_match WHERE p_role = 'presenter'")}
    observers = [{"n": ANONYMOUS, "s": "anonymous"}]
    for o in rows(con, """SELECT name, profile_handle, attendee_source FROM d_observer
                          WHERE role = 'attendee' ORDER BY n_species DESC, name"""):
        observers.append({"n": o["name"], "h": o["profile_handle"], "s": o["attendee_source"],
                          "p": int(o["name"] in presenters)})
    oidx = {o["n"]: i for i, o in enumerate(observers)}

    # ---- checklists ------------------------------------------------------------------
    cls = rows(con, """
        SELECT sub_id, user_display_name, obs_date, obs_time, duration_hrs, effort_distance_km,
               protocol_id, all_obs_reported, loc_id, loc_name, lat, lng, is_hotspot, subnational2,
               dist_venue_km, num_observers, submission_method, nocturnal, merlin_sound,
               session_min, event_key
        FROM d_checklist WHERE attendee_list > 0 AND lat IS NOT NULL AND obs_date <= ?
        ORDER BY obs_date, obs_time IS NULL, obs_time, sub_id""", (last_day.isoformat(),))
    locs, loc_idx, counties, county_idx = [], {}, [], {}
    events, protos, methods = {}, [], []
    cl = {k: [] for k in ("sub", "obs", "day", "t", "dur", "km", "proto", "comp", "loc", "ev",
                          "party", "meth", "noct", "merlin", "sess")}
    for c in cls:
        if c["subnational2"] not in county_idx:
            county_idx[c["subnational2"]] = len(counties)
            counties.append(c["subnational2"])
        if c["loc_id"] not in loc_idx:
            loc_idx[c["loc_id"]] = len(locs)
            locs.append([c["loc_name"], round(c["lat"], 5), round(c["lng"], 5), c["is_hotspot"] or 0,
                         county_idx[c["subnational2"]], r2(c["dist_venue_km"])])
        proto = c["protocol_id"] or "?"
        if proto not in protos:
            protos.append(proto)
        meth = (c["submission_method"] or "unknown").lower()
        if meth not in methods:
            methods.append(meth)
        cl["sub"].append(c["sub_id"])
        cl["obs"].append(oidx[c["user_display_name"]])
        cl["day"].append(day_idx[c["obs_date"]])
        cl["t"].append(_minutes(c["obs_time"]))
        cl["dur"].append(-1 if c["duration_hrs"] is None else round(c["duration_hrs"] * 60))
        cl["km"].append(r2(c["effort_distance_km"]) or 0)
        cl["proto"].append(protos.index(proto))
        cl["comp"].append(c["all_obs_reported"] or 0)
        cl["loc"].append(loc_idx[c["loc_id"]])
        cl["ev"].append(events.setdefault(c["event_key"], len(events)))
        cl["party"].append(c["num_observers"] or 1)
        cl["meth"].append(methods.index(meth))
        cl["noct"].append(c["nocturnal"] or 0)
        cl["merlin"].append(c["merlin_sound"] or 0)
        cl["sess"].append(c["session_min"] or 0)
    sub_idx = {s: i for i, s in enumerate(cl["sub"])}

    # ---- observations: species per checklist ----------------------------------------
    spec = rows(con, """SELECT sp.species_code, sp.status, sp.not_counted FROM specialty sp""")
    obs_rows = con.execute("""
        SELECT d.sub_id, d.species_code, d.how_many, d.n_photo, d.n_audio, d.n_video
        FROM d_obs d JOIN d_checklist c USING(sub_id) WHERE c.attendee_list > 0""").fetchall()
    codes = sorted({r[1] for r in obs_rows} | {s["species_code"] for s in spec})
    tax = {r["species_code"]: r for r in rows(con, f"""
        SELECT species_code, com_name, sci_name, family_com_name, family_sci_name, order_name,
               taxon_order FROM taxonomy WHERE species_code IN ({",".join("?" * len(codes))})""", codes)}
    codes.sort(key=lambda c: tax[c]["taxon_order"])
    sp_idx = {c: i for i, c in enumerate(codes)}
    per_cl = [[] for _ in cl["sub"]]
    for sub, code, n, ph, au, vi in obs_rows:
        if sub in sub_idx:
            per_cl[sub_idx[sub]].append((sp_idx[code], -1 if n is None else n, ph or 0, au or 0, vi or 0))
    obs = {"off": [0], "sp": [], "n": []}
    media = []
    for lst in per_cl:
        for s, n, ph, au, vi in sorted(lst):
            if ph or au or vi:
                media.append([len(obs["sp"]), ph, au, vi])
            obs["sp"].append(s)
            obs["n"].append(n)
        obs["off"].append(len(obs["sp"]))

    # ---- species table -------------------------------------------------------------
    year = str(WINDOW_START.year)
    base_days = {st: one(con, "SELECT COUNT(DISTINCT date) FROM daily_species WHERE region = ? AND substr(date,1,4) <> ?", (st, year)) or 0
                 for st in STATES}
    pen_days = one(con, "SELECT COUNT(DISTINCT date) FROM daily_species WHERE substr(date,1,4) <> ?", (year,)) or 0
    sp_days = {}
    for code, st, n in con.execute("""SELECT species_code, region, COUNT(DISTINCT date) FROM daily_species
                                      WHERE substr(date,1,4) <> ? GROUP BY 1, 2""", (year,)):
        sp_days[(code, st)] = n
    sp_pen = dict(con.execute("""SELECT species_code, COUNT(DISTINCT date) FROM daily_species
                                 WHERE substr(date,1,4) <> ? GROUP BY 1""", (year,)).fetchall())
    validated = {r[0] for r in con.execute(
        "SELECT DISTINCT species_code FROM daily_species WHERE substr(date,1,4) = ?", (year,))}
    lif = CONFIG["lifers"]
    in_area = {}
    for area, regs in (("aba", lif["aba"]), ("europe", lif["europe"])):
        ok = {r[0] for r in con.execute(
            f"SELECT DISTINCT species_code FROM region_species WHERE region IN ({','.join('?' * len(regs))})", regs)}
        ok -= {r[0] for r in con.execute("SELECT species_code FROM lifer_override WHERE area = ?", (area,))}
        in_area[area] = ok
    notable_sp = {r[0] for r in con.execute(f"""
        SELECT DISTINCT COALESCE(CASE WHEN t.category = 'species' THEN t.species_code END, t.report_as)
        FROM notable n JOIN taxonomy t ON t.species_code = n.species_code
        WHERE substr(n.obs_dt,1,10) BETWEEN '{ev['window_start']}' AND '{ev['window_end']}'""")}
    # notable flags on attendee checklists: [checklist, species]
    notable = sorted({(sub_idx[r[0]], sp_idx[r[1]]) for r in con.execute("""
        SELECT n.sub_id, COALESCE(CASE WHEN t.category = 'species' THEN t.species_code END, t.report_as)
        FROM notable n JOIN taxonomy t ON t.species_code = n.species_code""")
        if r[0] in sub_idx and r[1] in sp_idx})
    stickers = {}
    with open(REF_DIR / "bird_stickers.csv", newline="") as f:
        for r in csv.DictReader(f):
            stickers[r["species_code"]] = (r["file"], r["page"])
    specd = {s["species_code"]: s for s in spec}
    species = []
    for c in codes:
        t = tax[c]
        hy = sp_days.get((c, "MX-YUC"), 0) / base_days["MX-YUC"] if base_days.get("MX-YUC") else None
        hp = sp_pen.get(c, 0) / pen_days if pen_days else None
        s = {"c": c, "en": t["com_name"], "sci": t["sci_name"], "fam": t["family_com_name"],
             "famSci": t["family_sci_name"], "ord": t["order_name"],
             "hp": None if hp is None else round(hp, 3), "hy": None if hy is None else round(hy, 3)}
        if c in specd:
            s["st"] = specd[c]["status"]
            if specd[c]["not_counted"]:
                s["nc"] = specd[c]["not_counted"]
        if c not in in_area["aba"]:
            s["aba"] = 1
        if c not in in_area["europe"]:
            s["eu"] = 1
        if c in notable_sp:
            s["nb"] = 1
        if c in validated:
            s["val"] = 1
        if c in stickers:
            s["img"], s["page"] = stickers[c]
        species.append(s)

    # ---- phylogeny (clootl / AvesData), pruned to these species ----------------------
    tree = None
    tree_path = REF_DIR / "peninsula_tree.nwk"
    if tree_path.exists():
        root = _parse_newick(tree_path.read_text().strip().rstrip(";"))
        tips = {TREE_ALIAS.get(c, c) for c in codes}
        pruned = _prune(root, tips)
        if pruned:
            back = {}
            for c in codes:
                back.setdefault(TREE_ALIAS.get(c, c), []).append(c)

            def rename(n):
                if not n[2]:
                    names = back.get(n[0], [n[0]])
                    if len(names) == 1:
                        n[0] = names[0]
                    else:  # a split newer than the tree: sister tips, same root-to-tip length
                        n[:] = ["", round(n[1] * 0.2, 3), [[c, round(n[1] * 0.8, 3), []] for c in names]]
                for k in n[2]:
                    rename(k)
            rename(pruned)
            tree = _newick(pruned) + ";"
            n_tips = len(re.findall(r"[(,]([^(),:]+):", tree))
            log.info("tree: %d of %d species", n_tips, len(codes))

    # ---- meta ------------------------------------------------------------------------
    src = dict(con.execute("""SELECT attendee_source, COUNT(*) FROM d_observer
                              WHERE role = 'attendee' GROUP BY 1""").fetchall())
    social = ("Icebreaker", "Banquet", "Round tables", "IOU members meeting", "Workshops", "Poster")
    meta = {
        "event": {k: ev[k] for k in ("name", "short", "city", "congress_start", "congress_end",
                                     "window_start", "window_end", "timezone")},
        "venue": venue, "host": host, "host_name": "Mérida", "states": STATES,
        "region_names": {r["code"]: r["name"] for r in rows(con, "SELECT code, name FROM region")},
        "sessions": {d["date"]: [[b["start"], b["end"], b["label"]] for b in d["blocks"]
                                 if not b["label"].startswith(social)] for d in CONFIG["schedule"]},
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "fetched_at": one(con, "SELECT value FROM meta WHERE key='fetched_at'"),
        "today": today.isoformat(), "last_day": last_day.isoformat(),
        "base_years": CONFIG["baseline"]["years"], "base_days": {"MX-YUC": base_days.get("MX-YUC"), "peninsula": pen_days},
        "attendees": {"programme": src.get("programme", 0), "review": src.get("review", 0),
                      "activity": src.get("activity", 0),
                      "participants": sum(1 for _ in open(REF_DIR / "ioc_participants.csv")) - 1,
                      "anonymous_lists": sum(1 for o in cl["obs"] if o == 0)},
        "has_baseline": pen_days > 0,
        "lifer_lists_complete": one(con, "SELECT value FROM meta WHERE key='lifer_lists_complete'") == "1",
    }
    # outline of the host municipality for the map (OSM, simplified; see data/reference)
    host_shape = None
    shape_path = REF_DIR / "merida_municipality.geojson"
    if shape_path.exists():
        host_shape = json.loads(shape_path.read_text())["features"][0]["geometry"]
    out = {"meta": meta, "days": days, "observers": observers, "locs": locs, "counties": counties,
           "protocols": protos, "methods": methods, "cl": cl, "obs": obs, "media": media,
           "notable": notable, "species": species, "tree": tree, "host_shape": host_shape}
    path = SITE_DATA / "data.json"
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    for old in ("dashboard.json", "checklists.json"):
        (SITE_DATA / old).unlink(missing_ok=True)
    log.info("wrote %s (%.0f kB): %d checklists, %d observations, %d observers, %d species",
             path.name, path.stat().st_size / 1024, len(cl["sub"]), len(obs["sp"]),
             len(observers) - 1, len(species))
