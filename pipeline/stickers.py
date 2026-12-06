"""Bird illustrations: map eBird species codes to huashu-bird-sticker files.

huashu-bird-sticker (https://github.com/alchaincyf/huashu-bird-sticker, CC BY 4.0) has one
AI-drawn sticker per species, keyed by AviList name with the eBird code alongside. This
one-off step writes data/reference/bird_stickers.csv for every species on the peninsula
list (``python -m pipeline stickers``); the site loads the images from the jsDelivr CDN.
"""

from __future__ import annotations

import csv
import logging

import requests

from .config import REF_DIR, STATES
from .db import connect

log = logging.getLogger("stickers")
RAW = "https://raw.githubusercontent.com/alchaincyf/huashu-bird-sticker/main/data/"
# eBird lumps that AviList splits, or names that differ: eBird code -> sticker id
ALIAS = {"brnowl": "Tyto_furcata"}


def stickers() -> None:
    species = requests.get(RAW + "species.json", timeout=120).json()["species"]
    index = {s["id"]: s for s in requests.get(RAW + "stickers.json", timeout=120).json()["stickers"]}
    by_code = {s["ids"]["ebird"]: s["id"] for s in species if s.get("ids", {}).get("ebird")}
    by_sci = {s["scientificName"]: s["id"] for s in species}
    con = connect()
    states = ",".join(f"'{s}'" for s in STATES)
    rows = con.execute(f"""
        SELECT DISTINCT t.species_code, t.sci_name FROM taxonomy t
        WHERE t.category = 'species' AND (t.species_code IN (SELECT species_code FROM region_species
                                                          WHERE region IN ({states}))
                                       OR t.species_code IN (SELECT species_code FROM d_obs))
        ORDER BY t.taxon_order""").fetchall()
    out, missing = [], []
    for code, sci in rows:
        sid = ALIAS.get(code) or by_code.get(code) or by_sci.get(sci)
        if sid in index:
            out.append({"species_code": code, "file": index[sid]["file"], "page": index[sid]["page"]})
        else:
            missing.append(code)
    with open(REF_DIR / "bird_stickers.csv", "w", newline="") as f:
        w = csv.DictWriter(f, ["species_code", "file", "page"])
        w.writeheader()
        w.writerows(out)
    log.info("stickers: %d species, %d without a sticker: %s", len(out), len(missing), " ".join(missing))
