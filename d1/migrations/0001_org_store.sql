-- 会社 → 店舗 → 専用ページ（設計書 v0.1・2026-12-13）
-- Bカートの会員は「発注するログイン」。会社と店舗は業務ポータルで持つ。

ALTER TABLE dp_bcart_customers ADD COLUMN email_domain TEXT;      -- メールの@より後ろだけ（アドレス全体は持たない）
ALTER TABLE dp_bcart_customers ADD COLUMN bcart_created_at TEXT;
ALTER TABLE dp_bcart_customers ADD COLUMN gone_at TEXT;           -- Bカートから消えた（退会）

-- Bカートの配送先の写し（読むだけ）
CREATE TABLE dp_bcart_destinations (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  destination_code TEXT,
  comp_name TEXT NOT NULL DEFAULT '',
  department TEXT,
  pref TEXT,
  address TEXT,
  synced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  gone_at TEXT
);
CREATE INDEX dp_bcart_destinations_customer_idx ON dp_bcart_destinations (customer_id);

-- 会社
CREATE TABLE dp_orgs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'normal' CHECK (kind IN ('normal', 'agent')),   -- agent = 代わりに発注する会社
  hq_name TEXT,                           -- 本部（親会員の名前）。目印
  note TEXT,
  seed_key TEXT UNIQUE,                   -- 自動で作ったときの元（c:会員ID / p:親会員名）。二重に作らないため
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

-- ログイン（Bカート会員）の割り当て。pending = 確認待ち
CREATE TABLE dp_logins (
  customer_id INTEGER PRIMARY KEY,
  org_id INTEGER REFERENCES dp_orgs (id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ok', 'test', 'hold')),
  confirmed_by INTEGER,
  confirmed_at TEXT,
  notified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX dp_logins_org_idx ON dp_logins (org_id);
CREATE INDEX dp_logins_status_idx ON dp_logins (status);

-- 店舗。destination_id が無いものは「会員そのものが店舗」
CREATE TABLE dp_stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  org_id INTEGER NOT NULL REFERENCES dp_orgs (id) ON DELETE CASCADE,
  customer_id INTEGER NOT NULL,           -- この店舗の分を発注するログイン
  destination_id INTEGER,
  name TEXT NOT NULL,
  pref TEXT,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'pending')),     -- pending = あとから増えた配送先。確認待ち
  name_locked INTEGER NOT NULL DEFAULT 0, -- 人が直した名前。取り込みで上書きしない
  gone_at TEXT,                           -- Bカートに無くなった
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX dp_stores_source_idx ON dp_stores (customer_id, coalesce(destination_id, 0));
CREATE INDEX dp_stores_org_idx ON dp_stores (org_id);

-- 「同じ会社かも」「代行かも」の候補。人が決める（どちらの答えも覚える）
CREATE TABLE dp_org_hints (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,               -- name:… / tel:… / dom:… / part:… / agent:会社ID
  kind TEXT NOT NULL CHECK (kind IN ('same', 'agent')),
  strength INTEGER NOT NULL DEFAULT 1,    -- 3 強い / 2 中 / 1 弱い
  reasons TEXT NOT NULL DEFAULT '[]',
  org_ids TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'different', 'escalated', 'done')),
  note TEXT,
  decided_by INTEGER,
  decided_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX dp_org_hints_status_idx ON dp_org_hints (status, strength DESC);
