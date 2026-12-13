-- 通知メール（新しい会員が確認待ちに入った）を受け取る人
CREATE TABLE IF NOT EXISTS dp_notify_recipients (
  email TEXT PRIMARY KEY,
  added_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
