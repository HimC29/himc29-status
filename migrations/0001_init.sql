-- Raw check samples, pruned after the 60-day window (+2 days of slack).
CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  monitor TEXT NOT NULL,
  checked_at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  status_code INTEGER,
  latency_ms INTEGER,
  error TEXT
);

CREATE INDEX IF NOT EXISTS idx_checks_monitor_checked ON checks (monitor, checked_at);
CREATE INDEX IF NOT EXISTS idx_checks_checked ON checks (checked_at);

-- One row per monitor per UTC day, accumulated in place by the cron.
CREATE TABLE IF NOT EXISTS daily_stats (
  monitor TEXT NOT NULL,
  day TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL DEFAULT 0,
  latency_sum INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (monitor, day)
);

-- Latest result + precomputed 60-day summary per monitor (what /api/status reads).
CREATE TABLE IF NOT EXISTS monitor_state (
  monitor TEXT PRIMARY KEY,
  checked_at INTEGER NOT NULL,
  ok INTEGER NOT NULL,
  status_code INTEGER,
  latency_ms INTEGER,
  error TEXT,
  uptime_pct REAL,
  days_json TEXT NOT NULL
);
