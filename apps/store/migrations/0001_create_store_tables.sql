-- Market Studio history. No account number, API key or token column: only prices, financials and KRW totals.
CREATE TABLE IF NOT EXISTS quotes_daily (
  trade_date TEXT NOT NULL,
  code TEXT NOT NULL,
  price REAL,
  change REAL,
  volume REAL,
  volume_ratio REAL,
  ret_1w REAL,
  ret_1m REAL,
  rsi14 REAL,
  ma20_gap REAL,
  ma60_gap REAL,
  high100_gap REAL,
  received_at TEXT,
  PRIMARY KEY (trade_date, code)
);
CREATE INDEX IF NOT EXISTS quotes_daily_code ON quotes_daily (code, trade_date);

CREATE TABLE IF NOT EXISTS fundamentals (
  year TEXT NOT NULL,
  code TEXT NOT NULL,
  revenue REAL,
  revenue_prev REAL,
  operating_income REAL,
  net_income REAL,
  equity REAL,
  fs TEXT,
  PRIMARY KEY (year, code)
);

CREATE TABLE IF NOT EXISTS sectors (
  code TEXT PRIMARY KEY,
  sector TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS portfolio_daily (
  date TEXT PRIMARY KEY,
  total_krw REAL,
  stocks_krw REAL,
  products_krw REAL,
  cash_krw REAL,
  profit_krw REAL,
  profit_rate REAL,
  day_pl_krw REAL
);

CREATE TABLE IF NOT EXISTS holdings_daily (
  date TEXT NOT NULL,
  market TEXT,
  code TEXT NOT NULL,
  name TEXT,
  value_krw REAL,
  profit_krw REAL,
  change REAL,
  weight REAL,
  PRIMARY KEY (date, code)
);
