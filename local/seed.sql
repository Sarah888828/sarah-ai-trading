-- Synthetic data for the local dashboard. Safe to run again.
INSERT OR IGNORE INTO stocks (stock_code, stock_name, market_type, sector) VALUES
  ('DEMO-KR-1', 'Demo Korea 1', 'KOSPI', 'Technology'),
  ('DEMO-KR-2', 'Demo Korea 2', 'KOSPI', 'Technology'),
  ('DEMO-KR-3', 'Demo Korea 3', 'KOSDAQ', 'Technology'),
  ('DEMO-US-1', 'Demo US 1', 'US', 'Technology'),
  ('DEMO-US-2', 'Demo US 2', 'US', 'Technology'),
  ('DEMO-US-3', 'Demo US 3', 'US', 'Technology'),
  ('DEMO-CN-1', 'Demo China 1', 'CN', 'Technology'),
  ('DEMO-CN-2', 'Demo China 2', 'CN', 'Technology'),
  ('DEMO-CN-3', 'Demo China 3', 'CN', 'Technology');

INSERT OR IGNORE INTO positions (stock_code, buy_price, quantity, buy_date) VALUES
  ('DEMO-KR-1', 72000, 10, '2026-01-05'),
  ('DEMO-KR-2', 185000, 5, '2026-01-05');

INSERT INTO trade_logs (stock_code, trade_type, price, quantity, order_no, traded_at)
SELECT 'DEMO-KR-1', 'buy', 72000, 10, 'local-demo-1', '2026-01-05 09:15:00'
WHERE NOT EXISTS (SELECT 1 FROM trade_logs WHERE order_no = 'local-demo-1');

INSERT OR IGNORE INTO price_history (stock_code, date, close, volume)
SELECT stock_code, '2026-01-05', 100, 1000 FROM stocks WHERE stock_code LIKE 'DEMO-%'
UNION ALL
SELECT stock_code, '2026-01-06',
       CASE market_type WHEN 'US' THEN 100 WHEN 'CN' THEN 98 ELSE 102 END,
       1500 FROM stocks WHERE stock_code LIKE 'DEMO-%';
