-- 通常商品の登録（業務ポータルで下書き → Bカートに非表示で作る → 公開）。足すだけ
CREATE TABLE IF NOT EXISTS dp_product_drafts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL DEFAULT '{}',          -- 入力内容（JSON。メーカー・カテゴリ・サイズ・画像・セット）
  bcart_product_id INTEGER,                 -- Bカートに作った商品
  registered_at TEXT,
  published_at TEXT,
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS dp_product_drafts_bcart_idx ON dp_product_drafts (bcart_product_id);

-- Bカートのカテゴリの写し（登録画面で選ぶため）
CREATE TABLE IF NOT EXISTS dp_bcart_categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  parent_id INTEGER,
  flag INTEGER,
  path TEXT NOT NULL DEFAULT '',            -- 「シーピー化成 > 米飯 > BFNたわら」
  synced_at TEXT NOT NULL
);
