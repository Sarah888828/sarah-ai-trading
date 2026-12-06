-- Personal trading journal for Market Studio (one user, no sharing). No account number, key or token column.
-- side: buy | sell | replay (a practice result from the chart replay, kept apart from real trades in summaries;
-- for replay rows price = virtual return %, qty = buy-and-hold return % over the same bars).
CREATE TABLE IF NOT EXISTS journal (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  code TEXT,
  name TEXT,
  side TEXT NOT NULL,
  price REAL,
  qty REAL,
  reason TEXT,
  tags TEXT,
  memo TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS journal_date ON journal (date);
CREATE INDEX IF NOT EXISTS journal_code ON journal (code, date);
