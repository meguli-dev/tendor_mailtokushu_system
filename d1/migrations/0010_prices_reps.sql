-- 価格の履歴・予約・営業担当（2026-12-17）。追加だけ。今ある表の中身は書き換えない

-- 動かし始めた日時などの目印
CREATE TABLE IF NOT EXISTS dp_marks (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- 販売価格の履歴。Bカートのセット1つにつき「この価格だった期間」を1件。valid_to が空のものが今の価格
CREATE TABLE IF NOT EXISTS dp_price_versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  set_id INTEGER NOT NULL,
  product_id INTEGER,
  product_name TEXT NOT NULL DEFAULT '',
  set_name TEXT NOT NULL DEFAULT '',
  is_dedicated INTEGER NOT NULL DEFAULT 0,   -- 1 = 専用商品
  visible_customer_id TEXT,                  -- そのとき見せていた会員（カンマ区切り）
  quantity INTEGER,
  unit_price REAL,
  special_price TEXT,                        -- 会員ごとの価格 {会員ID: {unit_price}}
  prev_quantity INTEGER,
  prev_unit_price REAL,
  prev_special_price TEXT,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  via TEXT NOT NULL,                         -- start 記録を始めた日の価格 / new 初回登録 / bcart 容器ナビの管理画面 / screen 業務ポータル / mcp・gpt Claudeなど / reserve 予約
  member_id INTEGER,
  reservation_id INTEGER,
  notified_at TEXT                           -- 事務へのお知らせに入れた日時
);
CREATE UNIQUE INDEX IF NOT EXISTS dp_price_versions_open_idx ON dp_price_versions (set_id) WHERE valid_to IS NULL;
CREATE INDEX IF NOT EXISTS dp_price_versions_set_idx ON dp_price_versions (set_id, valid_from);
CREATE INDEX IF NOT EXISTS dp_price_versions_changed_idx ON dp_price_versions (valid_from) WHERE via NOT IN ('start', 'new');

-- 価格の予約（専用商品・通常セット・卸価格）。1時間ごとに、時間になったものを入れる
CREATE TABLE IF NOT EXISTS dp_price_reservations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('page', 'regular', 'cost')),
  target_key TEXT NOT NULL,                  -- page:ページグループ:価格グループ:商品 / set:セットID / cost:卸価格ID
  company_id INTEGER,
  item_key TEXT,
  price_list_id INTEGER,
  set_id INTEGER,
  cost_id INTEGER,
  name TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',            -- ページグループ名・商品名・メーカー名
  group_name TEXT NOT NULL DEFAULT '',       -- 価格グループ名
  quantity INTEGER,
  before_price REAL,
  unit_price REAL NOT NULL,
  run_at TEXT NOT NULL,                      -- 切り替える日時（UTC）
  status TEXT NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'running', 'done', 'failed', 'canceled')),
  attempts INTEGER NOT NULL DEFAULT 0,
  error TEXT,
  created_by INTEGER,
  via TEXT NOT NULL DEFAULT 'screen',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  claimed_at TEXT,
  done_at TEXT,
  canceled_by INTEGER,
  notified_at TEXT                           -- できなかったことをお知らせに入れた日時
);
CREATE UNIQUE INDEX IF NOT EXISTS dp_price_reservations_target_idx ON dp_price_reservations (target_key, run_at) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS dp_price_reservations_status_idx ON dp_price_reservations (status, run_at);

-- 営業担当。Bカートの代理店の名前（会員の親会員IDの欄に入る）
CREATE TABLE IF NOT EXISTS dp_sales_reps (
  name TEXT PRIMARY KEY,
  sort INTEGER NOT NULL DEFAULT 100,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
INSERT INTO dp_sales_reps (name, sort) VALUES ('葛西', 1), ('大石', 2), ('石井', 3) ON CONFLICT (name) DO NOTHING;

-- 企業（本部があるときは本部）の営業担当。NULL = 未入力 / '' = 該当なし
ALTER TABLE dp_orgs ADD COLUMN sales_rep TEXT;
-- Bカートで代理店になっている会員（営業担当の候補）
ALTER TABLE dp_bcart_customers ADD COLUMN agent_id INTEGER;

-- お知らせメールを、種類ごとに受け取るかどうか
ALTER TABLE dp_notify_recipients ADD COLUMN new_member INTEGER NOT NULL DEFAULT 1;
ALTER TABLE dp_notify_recipients ADD COLUMN price_change INTEGER NOT NULL DEFAULT 1;
