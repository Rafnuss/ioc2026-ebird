-- SQLite schema of the IOC 2026 eBird database (data/ioc2026.sqlite).
-- Raw tables mirror the eBird API; derived tables (prefixed d_) are rebuilt by
-- pipeline/build.py on every run.

PRAGMA foreign_keys = OFF;

-- ---------------------------------------------------------------- reference --
CREATE TABLE IF NOT EXISTS taxonomy (
  species_code     TEXT PRIMARY KEY,
  com_name         TEXT,
  sci_name         TEXT,
  category         TEXT,      -- species, issf, form, spuh, slash, hybrid, intergrade, domestic
  taxon_order      REAL,
  order_name       TEXT,
  family_code      TEXT,
  family_com_name  TEXT,
  family_sci_name  TEXT,
  report_as        TEXT       -- species code a subspecies group or form rolls up to
);

CREATE TABLE IF NOT EXISTS region (
  code    TEXT PRIMARY KEY,   -- MX-YUC, MX-YUC-054 ...
  name    TEXT,
  level   TEXT,               -- subnational1 / subnational2
  parent  TEXT
);

CREATE TABLE IF NOT EXISTS location (
  loc_id        TEXT PRIMARY KEY,
  name          TEXT,
  lat           REAL,
  lng           REAL,
  subnational1  TEXT,
  subnational2  TEXT,
  is_hotspot    INTEGER
);

CREATE TABLE IF NOT EXISTS hotspot (
  loc_id                TEXT PRIMARY KEY,
  name                  TEXT,
  lat                   REAL,
  lng                   REAL,
  subnational1          TEXT,
  subnational2          TEXT,
  latest_obs_dt         TEXT,
  num_species_all_time  INTEGER
);

-- Species ever recorded in an eBird region (peninsula states and Mexico).
CREATE TABLE IF NOT EXISTS region_species (
  region        TEXT,
  species_code  TEXT,
  PRIMARY KEY (region, species_code)
);

-- Regional specialties (endemics of the Yucatán Peninsula and Cozumel).
CREATE TABLE IF NOT EXISTS specialty (
  species_code  TEXT PRIMARY KEY,
  sci_name      TEXT,
  status        TEXT,         -- endemic / near-endemic / cozumel
  not_counted   TEXT          -- why it is left out of the score: sensitive (hidden by eBird), possibly extinct
);

-- ---------------------------------------------------------------- checklists --
-- One row per entry of the eBird checklist feed (product/lists).
CREATE TABLE IF NOT EXISTS feed (
  sub_id             TEXT PRIMARY KEY,
  loc_id             TEXT,
  user_display_name  TEXT,
  num_species        INTEGER,
  obs_dt             TEXT,     -- local "YYYY-MM-DD HH:MM"
  obs_date           TEXT,
  query_region       TEXT,     -- region or location the feed was queried for
  in_window          INTEGER   -- 1: conference window, 0: history (look-back) feed
);

-- Full checklist (product/checklist/view).
CREATE TABLE IF NOT EXISTS checklist (
  sub_id              TEXT PRIMARY KEY,
  loc_id              TEXT,
  user_display_name   TEXT,
  obs_dt              TEXT,     -- local "YYYY-MM-DD HH:MM"
  obs_date            TEXT,
  obs_time            TEXT,     -- NULL when no start time was given
  protocol_id         TEXT,     -- P21 stationary, P22 traveling, P20 incidental, ...
  duration_hrs        REAL,
  effort_distance_km  REAL,
  num_observers       INTEGER,
  all_obs_reported    INTEGER,  -- complete checklist
  num_species         INTEGER,  -- as reported by eBird (all taxa)
  submission_method   TEXT,
  submission_version  TEXT,
  creation_dt         TEXT,
  last_edited_dt      TEXT,
  nocturnal           INTEGER,
  subnational1        TEXT,
  checklist_comments  TEXT,
  group_id            TEXT,     -- shared checklists have the same group id
  merlin_sound        INTEGER   -- Merlin Sound ID used while birding
);

CREATE TABLE IF NOT EXISTS observation (
  obs_id        TEXT PRIMARY KEY,
  sub_id        TEXT,
  species_code  TEXT,
  how_many      INTEGER,        -- NULL when reported as present ("X")
  how_many_str  TEXT,
  present       INTEGER,
  n_photo       INTEGER,
  n_audio       INTEGER,
  n_video       INTEGER,
  breeding_code TEXT,
  exotic        TEXT          -- eBird exotic category (N naturalized, P provisional, X escapee)
);
CREATE INDEX IF NOT EXISTS ix_obs_sub ON observation(sub_id);
CREATE INDEX IF NOT EXISTS ix_obs_sp ON observation(species_code);

-- ------------------------------------------------------------------- products --
CREATE TABLE IF NOT EXISTS daily_stats (
  region            TEXT,
  date              TEXT,
  num_checklists    INTEGER,
  num_contributors  INTEGER,
  num_species       INTEGER,
  PRIMARY KEY (region, date)
);

CREATE TABLE IF NOT EXISTS top100 (
  region                    TEXT,
  date                      TEXT,
  ranked_by                 TEXT,   -- spp / cl
  row_num                   INTEGER,
  user_id                   TEXT,
  profile_handle            TEXT,
  user_display_name         TEXT,
  num_species               INTEGER,
  num_complete_checklists   INTEGER,
  PRIMARY KEY (region, date, ranked_by, row_num)
);

CREATE TABLE IF NOT EXISTS notable (
  obs_id             TEXT PRIMARY KEY,
  sub_id             TEXT,
  species_code       TEXT,
  com_name           TEXT,
  sci_name           TEXT,
  loc_id             TEXT,
  loc_name           TEXT,
  lat                REAL,
  lng                REAL,
  obs_dt             TEXT,
  how_many           INTEGER,
  obs_valid          INTEGER,
  obs_reviewed       INTEGER,
  has_media          INTEGER,
  user_display_name  TEXT,
  subnational1       TEXT
);

CREATE TABLE IF NOT EXISTS meta (
  key    TEXT PRIMARY KEY,
  value  TEXT
);

-- Species detected on each day of the window, in each state, for this year and
-- the baseline years (data/obs/{region}/historic/{date}).
CREATE TABLE IF NOT EXISTS daily_species (
  region        TEXT,
  date          TEXT,
  species_code  TEXT,
  PRIMARY KEY (region, date, species_code)
);
