"""Small eBird API 2.0 client with an on-disk JSON cache, retries and polite pacing.

The API key is read from the environment variable named in config.toml
(``EBIRD_API_KEY`` by default) and is never written anywhere.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import Any

import requests

from .config import CONFIG, RAW_DIR

log = logging.getLogger("ebird")


class EBirdError(RuntimeError):
    pass


class EBird:
    def __init__(self, cache_dir: Path = RAW_DIR):
        api = CONFIG["api"]
        key = os.environ.get(api["key_env"])
        if not key:
            raise EBirdError(
                f"Set the {api['key_env']} environment variable to an eBird API key "
                "(get one at https://ebird.org/api/keygen)."
            )
        self.base = api["base"].rstrip("/")
        self.min_interval = float(api.get("min_interval_s", 0.1))
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._local = threading.local()
        self._key = key
        self._lock = threading.Lock()
        self._last = 0.0
        self.n_requests = 0

    # -- plumbing -----------------------------------------------------------------
    def _session(self) -> requests.Session:
        s = getattr(self._local, "session", None)
        if s is None:
            s = requests.Session()
            s.headers["X-eBirdApiToken"] = self._key
            s.headers["User-Agent"] = "ioc2026-ebird-dashboard"
            self._local.session = s
        return s

    def _pace(self) -> None:
        with self._lock:
            wait = self._last + self.min_interval - time.monotonic()
            if wait > 0:
                time.sleep(wait)
            self._last = time.monotonic()

    def cache_path(self, path: str, params: dict | None) -> Path:
        key = path.strip("/")
        if params:
            key += "?" + "&".join(f"{k}={params[k]}" for k in sorted(params))
        safe = key.replace("/", "__").replace("?", "__").replace("&", "_").replace("=", "-")
        if len(safe) > 150:
            safe = safe[:100] + "_" + hashlib.sha1(key.encode()).hexdigest()[:12]
        sub = path.strip("/").split("/")[1] if "/" in path.strip("/") else "misc"
        return self.cache_dir / sub / f"{safe}.json"

    def get(self, path: str, params: dict | None = None, *, refresh: bool = False,
            max_age_s: float | None = None) -> Any:
        """GET ``path`` (relative to the API base). Cached on disk.

        ``refresh=True`` always refetches; ``max_age_s`` refetches when the cached
        copy is older than that many seconds.
        """
        cp = self.cache_path(path, params)
        if cp.exists() and not refresh:
            age = time.time() - cp.stat().st_mtime
            txt = cp.read_text()
            # A stored "missing" (null) is retried after 6 h; a broken file is refetched.
            stale_null = txt.strip() == "null" and age > 6 * 3600
            if not stale_null and (max_age_s is None or age < max_age_s):
                try:
                    return json.loads(txt)
                except json.JSONDecodeError:
                    log.warning("broken cache file %s: refetching", cp.name)
        url = f"{self.base}/{path.lstrip('/')}"
        delay = 2.0
        for attempt in range(6):
            self._pace()
            try:
                r = self._session().get(url, params=params, timeout=60)
            except requests.RequestException as e:  # network hiccup
                if attempt == 5:
                    raise EBirdError(f"{path}: {e}") from e
                time.sleep(delay)
                delay *= 2
                continue
            self.n_requests += 1
            if r.status_code == 200:
                try:
                    data = r.json() if r.text.strip() else None
                except ValueError:  # truncated or non-JSON body: retry
                    if attempt == 5:
                        raise EBirdError(f"{path}: invalid JSON")
                    time.sleep(delay)
                    delay *= 2
                    continue
                self._write(cp, data)
                return data
            if r.status_code in (429, 502, 503, 504) or (r.status_code == 500 and attempt < 2):
                wait = r.headers.get("Retry-After", "")
                time.sleep(float(wait) if wait.isdigit() else delay)
                delay *= 2
                continue
            if r.status_code in (400, 404):
                # Store a null so we don't hammer the API for a missing object.
                self._write(cp, None)
                return None
            raise EBirdError(f"{path}: HTTP {r.status_code} {r.text[:200]}")
        raise EBirdError(f"{path}: gave up after retries")

    @staticmethod
    def _write(cp: Path, data) -> None:
        """Atomic write; the temp name is unique per process and thread."""
        cp.parent.mkdir(parents=True, exist_ok=True)
        tmp = cp.with_name(f"{cp.name}.{os.getpid()}.{threading.get_ident()}.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False))
        tmp.replace(cp)

    # -- endpoints ----------------------------------------------------------------
    def taxonomy(self):
        return self.get("ref/taxonomy/ebird", {"fmt": "json", "locale": "en"}, max_age_s=30 * 86400)

    def subregions(self, level: str, parent: str):
        return self.get(f"ref/region/list/{level}/{parent}", {"fmt": "json"}, max_age_s=30 * 86400)

    def hotspots(self, region: str, back: int | None = None, max_age_s=86400):
        params = {"fmt": "json"}
        if back:
            params["back"] = back
        return self.get(f"ref/hotspot/{region}", params, max_age_s=max_age_s)

    def spplist(self, region: str):
        return self.get(f"product/spplist/{region}", max_age_s=30 * 86400)

    def stats(self, region: str, y: int, m: int, d: int, max_age_s=None):
        return self.get(f"product/stats/{region}/{y}/{m}/{d}", max_age_s=max_age_s)

    def top100(self, region: str, y: int, m: int, d: int, ranked_by: str, max_age_s=None):
        return self.get(f"product/top100/{region}/{y}/{m}/{d}",
                        {"rankedBy": ranked_by, "maxResults": 100}, max_age_s=max_age_s)

    def lists(self, region: str, y: int, m: int, d: int, max_age_s=None):
        return self.get(f"product/lists/{region}/{y}/{m}/{d}", {"maxResults": 200},
                        max_age_s=max_age_s)

    def checklist(self, sub_id: str, refresh: bool = False):
        return self.get(f"product/checklist/view/{sub_id}", refresh=refresh)

    def notable(self, region: str, back: int = 30, max_age_s=3 * 3600):
        return self.get(f"data/obs/{region}/recent/notable",
                        {"back": back, "detail": "full", "maxResults": 10000},
                        max_age_s=max_age_s)
