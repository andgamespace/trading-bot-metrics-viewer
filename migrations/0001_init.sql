-- Initial schema for the trading bot metrics viewer.
-- All timestamps are epoch milliseconds (INTEGER).

CREATE TABLE IF NOT EXISTS runs (
  id          TEXT PRIMARY KEY,
  name        TEXT,
  model_type  TEXT,
  status      TEXT NOT NULL DEFAULT 'running',
  started_at  INTEGER,
  ended_at    INTEGER,
  config_json TEXT
);

CREATE TABLE IF NOT EXISTS metrics (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL,
  step         INTEGER NOT NULL,
  epoch        INTEGER,
  timestamp    INTEGER NOT NULL,
  split        TEXT,
  metric_name  TEXT NOT NULL,
  metric_value REAL NOT NULL,
  FOREIGN KEY (run_id) REFERENCES runs (id) ON DELETE CASCADE
);

-- Primary time-series index: keeps polling and export queries cheap.
CREATE INDEX IF NOT EXISTS idx_metrics_run_metric_step
  ON metrics (run_id, metric_name, step);

-- Split filters (`?split=train|val|test|eval|paper`) scan by run + split.
CREATE INDEX IF NOT EXISTS idx_metrics_run_split_step
  ON metrics (run_id, split, step);

-- Recency ordering / last-updated summaries.
CREATE INDEX IF NOT EXISTS idx_metrics_run_timestamp
  ON metrics (run_id, timestamp);

CREATE INDEX IF NOT EXISTS idx_runs_started_at
  ON runs (started_at);
