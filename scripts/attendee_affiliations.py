"""One-off: affiliation of each attendee, from the congress abstract books.

Reads participant_match (eBird name -> programme name) from the database and the
author affiliations parsed from the abstract books (iocongress2026/data/abstracts.json),
and writes data/reference/attendee_affiliation_raw.csv. Its countries were then looked up
in ROR (api.ror.org, affiliation matching), the uncertain matches set by hand, and the
result kept in data/reference/attendee_country.csv (ebird_name, affiliation, country): a
country is the one of the institution, not the person's nationality.

    PYTHONPATH=. .venv/bin/python scripts/attendee_affiliations.py ../iocongress2026/data/abstracts.json
"""
import collections, csv, json, sqlite3, sys
from pipeline.participants import tokens

ab = json.load(open(sys.argv[1]))
aff = collections.defaultdict(collections.Counter)
for a in ab:
    for p in a.get("authors", []) + [a.get("presenter") or {}]:
        if p.get("name") and p.get("affiliation"):
            aff[" ".join(tokens(p["name"]))][p["affiliation"].strip()] += 1
con = sqlite3.connect("data/ioc2026.sqlite")
att = [r[0] for r in con.execute("SELECT name FROM d_observer WHERE role = 'attendee' AND attendee_source != 'anonymous'")]
pm = collections.defaultdict(list)
for n, p in con.execute("SELECT ebird_name, participant FROM participant_match"):
    pm[n].append(p)
out = []
for n in sorted(att):
    c = collections.Counter()
    for p in pm.get(n, []) + [n]:
        c.update(aff.get(" ".join(tokens(p)), {}))
    out.append({"ebird_name": n, "affiliation": c.most_common(1)[0][0] if c else ""})
with open("data/reference/attendee_affiliation_raw.csv", "w", newline="") as f:
    w = csv.DictWriter(f, ["ebird_name", "affiliation"]); w.writeheader(); w.writerows(out)
print(len(out), "attendees,", sum(1 for r in out if r["affiliation"]), "with an affiliation,",
      len({r["affiliation"] for r in out if r["affiliation"]}), "institutions")
