-- 既存の専用ページの取り込み用
--   hidden      : ページ（Bカートの商品）を非表示にしている注文表。反映で flag=非表示 を出す
--   imported_at : Bカートから取り込んだ（取り込み直した）日時
--   import_key  : 取り込み時に企業をまとめたキー（ページ名から「様」「（卸価格）」などを除いたもの）
alter table public.dp_sheets add column hidden boolean not null default false;
alter table public.dp_sheets add column imported_at timestamptz;
alter table public.dp_companies add column import_key text;
create index dp_companies_import_key_idx on public.dp_companies (import_key);
