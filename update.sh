#!/usr/bin/env bash
# Refresh the eBird data on this machine and publish it.
#
#   ./update.sh             fetch what changed, rebuild, test, commit the data and push
#                           (the push redeploys the site on GitHub Pages)
#   ./update.sh --no-push   the same, but stop before committing (look at it first with
#                           python3 -m http.server -d site 8000)
#   REFRESH_ALL=1 ./update.sh   also download every checklist of the window again, to pick
#                           up photos, sounds and edits added to older lists (slower)
#
# API responses are cached in data/raw/, so a run only asks eBird for what can have
# changed: the feed of recent days, new checklists, and edits to the last few days.
set -euo pipefail
cd "$(dirname "$0")"
: "${EBIRD_API_KEY:?EBIRD_API_KEY is not set}"
PY=.venv/bin/python
[ -x "$PY" ] || PY=python3

"$PY" -m pipeline all
PYTHONPATH=. "$PY" -m unittest discover -s tests -q

# never publish the key (checked without printing it)
"$PY" - <<'CHECK'
import os, sys
key = os.environ["EBIRD_API_KEY"]
for f in ("site/data/data.json", "data/notable_archive.csv"):
    if key in open(f, errors="ignore").read():
        sys.exit(f"the API key is in {f}: not publishing")
CHECK

if [ "${1:-}" = "--no-push" ]; then
  echo "Built. Not committed (--no-push)."
  exit 0
fi
if [ -z "$(git status --porcelain site/data data/notable_archive.csv)" ]; then
  echo "No change in the data: nothing to publish."
  exit 0
fi
git add site/data data/notable_archive.csv
git commit -q -m "Refresh eBird data $(date -u +'%Y-%m-%d %H:%M') UTC"
git push -q
echo "Pushed: the site redeploys in about a minute."
