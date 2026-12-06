"""Command line: ``python -m pipeline [steps...]``.

    python -m pipeline all           # fetch + build + export (what CI runs)
    python -m pipeline fetch         # all fetch steps
    python -m pipeline feed checklists build export
    python -m pipeline stickers      # one-off: refresh data/reference/bird_stickers.csv
"""

from __future__ import annotations

import argparse
import logging
import time

FETCH_STEPS = ["reference", "stats", "daily_species", "top100", "feed", "checklists", "notable", "history"]
ALL_STEPS = FETCH_STEPS + ["build", "export"]


def main() -> None:
    p = argparse.ArgumentParser(prog="python -m pipeline", description=__doc__,
                                formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("steps", nargs="*", default=["all"],
                   help=f"any of: all, fetch, {', '.join(ALL_STEPS)}, stickers")
    p.add_argument("--shallow", action="store_true",
                   help="do not split capped municipalities by location (faster)")
    p.add_argument("-v", "--verbose", action="store_true")
    a = p.parse_args()
    logging.basicConfig(level=logging.DEBUG if a.verbose else logging.INFO,
                        format="%(asctime)s %(name)s %(message)s", datefmt="%H:%M:%S")

    steps: list[str] = []
    for s in a.steps:
        steps += ALL_STEPS if s == "all" else FETCH_STEPS if s == "fetch" else [s]

    api = None
    if any(s in FETCH_STEPS for s in steps):
        from .ebird import EBird
        api = EBird()

    from . import build, export, fetch
    t0 = time.time()
    for s in steps:
        t = time.time()
        if s == "feed":
            fetch.feed(api, deep=not a.shallow)
        elif s in FETCH_STEPS:
            getattr(fetch, s)(api)
        elif s == "build":
            build.build()
        elif s == "export":
            export.export()
        elif s == "stickers":
            from .stickers import stickers
            stickers()
        else:
            p.error(f"unknown step {s}")
        logging.getLogger("pipeline").info("step %s done in %.0fs", s, time.time() - t)
    if api is not None:
        fetch.stamp()
        logging.getLogger("pipeline").info("%d API requests", api.n_requests)
    logging.getLogger("pipeline").info("finished in %.0fs", time.time() - t0)


if __name__ == "__main__":
    main()
