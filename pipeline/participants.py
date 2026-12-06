"""Match eBird display names to the IOC 2026 programme.

`data/reference/ioc_participants.csv` lists every presenter and author in the congress
programme and abstract books (built from the official PDFs). eBird display names are
written freely, so a name matches a participant when, after removing accents, case and
punctuation, any of these hold:

* the full names are equal;
* first and last names are equal, ignoring middle names and initials;
* one side has a double surname (Ruiz Hernández / Ruiz);
* the eBird name uses a nickname (Mike / Michael) or puts the surname first;
* the person goes by their second given name (Brayan Alejandro Castañeda / Alejandro Castañeda);
* the eBird name uses initials (s.a. zollinger / Sue Anne Zollinger).

The looser rules can pair two different people with common names: those are corrected
by hand in `data/reference/attendee_review.csv` (decision `not_listed`).
"""

from __future__ import annotations

import collections
import re
import unicodedata

_NICKNAMES = [
    "michael mike mick", "william bill will billy", "robert bob rob robbie bobby", "thomas tom tommy",
    "james jim jimmy jamie", "david dave", "daniel dan danny", "samuel sam sammy", "samantha sam",
    "alexander alex", "alexandra alex", "benjamin ben", "christopher chris", "christine chris",
    "matthew matt", "nicholas nick nico", "pamela pam", "timothy tim", "joseph joe joey", "steven steve",
    "stephen steve", "elizabeth liz beth lizzie betsy", "katherine kate katie kathy", "catherine kate cathy",
    "jennifer jen jenny", "andrew andy drew", "anthony tony", "gregory greg", "jonathan jon", "joshua josh",
    "patrick pat", "patricia pat trish", "richard rick rich dick", "edward ed ted", "frederick fred",
    "charles charlie chuck", "zachary zach zack", "kimberly kim", "kenneth ken", "donald don",
    "phillip phil", "philip phil", "douglas doug", "jeffrey jeff", "gabriel gabe", "rebecca becky becca",
    "abigail abby", "maximilian max", "maxwell max", "susan sue", "suzanne sue", "margaret maggie meg",
    "victoria vicky tori", "nathaniel nate nathan", "nathan nate", "theodore ted teddy", "peter pete",
    "raymond ray", "ronald ron", "leonard leo len", "frances fran", "michiel chiel", "francisco paco pancho",
    "jose pepe", "guillermo memo", "jesus chucho", "ignacio nacho", "alejandro alex", "eduardo lalo",
]
NICK: dict[str, set[str]] = collections.defaultdict(set)
for _grp in _NICKNAMES:
    _w = _grp.split()
    for _x in _w:
        NICK[_x].update(_w)


def tokens(name: str) -> list[str]:
    s = unicodedata.normalize("NFKD", name or "")
    s = "".join(c for c in s if not unicodedata.combining(c)).lower()
    s = re.sub(r"\(.*?\)", " ", s)                      # "(Alex Pyrocephalus)"
    s = re.sub(r"[-‐'’.]", " ", s)
    return re.sub(r"[^a-z ]", " ", s).split()


def _initials_ok(e: list[str], p: list[str]) -> bool:
    return (len(e) == len(p) and e != p
            and all(a == b or (len(a) == 1 and b.startswith(a)) or (len(b) == 1 and a.startswith(b))
                    for a, b in zip(e, p))
            and any(a == b and len(a) > 1 for a, b in zip(e, p)))


def match(ebird_names, participants) -> dict[str, list[tuple[str, str]]]:
    """eBird name -> [(participant name, role)] for every eBird name that matches."""
    toks = {n: tokens(n) for n in ebird_names}
    full, fl, sub = (collections.defaultdict(set) for _ in range(3))
    for n, t in toks.items():
        if len(t) < 2:
            continue
        full[" ".join(t)].add(n)
        fl[(t[0], t[-1])].add(n)
        if len(t) >= 3 and len(t[-2]) > 1:                # double surname on the eBird side
            sub[(t[0], t[-2])].add(n)
    out: dict[str, set] = collections.defaultdict(set)
    for name, role in participants:
        t = tokens(name)
        if len(t) < 2:
            continue
        hits = full.get(" ".join(t)) or fl.get((t[0], t[-1])) or sub.get((t[0], t[-1])) or set()
        if not hits and len(t) >= 3 and len(t[-2]) > 1:    # double surname on the programme side
            hits = fl.get((t[0], t[-2])) or set()
        if not hits:                                       # nickname, or surname first
            for f in NICK.get(t[0], set()) | {t[0]}:
                hits = fl.get((f, t[-1])) or fl.get((t[-1], f)) or set()
                if hits:
                    break
        if not hits and len(t) >= 3:                       # goes by the second given name
            for g in t[1:-1]:
                for sn in {t[-1], t[-2]}:
                    hits = fl.get((g, sn)) or sub.get((g, sn)) or set()
                    if hits:
                        break
                if hits:
                    break
        # initials are checked even after a looser hit: "Daniel Alexander C. M." must not
        # lose to "Alexander Martínez" (second-given-name rule) when the latter is rejected
        hits = set(hits) | {n for n, e in toks.items() if _initials_ok(e, t)}
        for h in hits:
            out[h].add((name, role))
    return {k: sorted(v) for k, v in out.items()}
