-- ログイン用のコード（メールで届く6桁）。コードそのものは持たず、照合用の値だけを持つ。送信の回数制限と記録も兼ねる
CREATE TABLE IF NOT EXISTS login_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL DEFAULT '',   -- 空＝登録のないアドレス（送っていない）
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used INTEGER NOT NULL DEFAULT 0,       -- 1＝使用済みか、新しいコードで無効になった
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS login_codes_email ON login_codes (email, created_at);
CREATE INDEX IF NOT EXISTS login_codes_ip ON login_codes (ip, created_at);
