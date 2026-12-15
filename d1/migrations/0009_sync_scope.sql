-- ステージングで、Bカートから取り込むテスト用の会員（画面から追加する分）。本番では使わない
CREATE TABLE IF NOT EXISTS dp_sync_scope (
  customer_id INTEGER PRIMARY KEY,
  comp_name TEXT NOT NULL DEFAULT '',
  added_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
