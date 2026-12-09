-- 専用ページの商品画像
--   Bカートの画像は商品（ページ）にしか付かないため、専用ページではセットの説明欄にHTML（<img>）を書いて行ごとに写真を出している
--   dp_bcart_sets.description    : セットの説明欄（写し）
--   dp_bcart_sets.product_images : そのセットが入っている商品の画像パス（メイン＋サブ）。通常品の写真を候補に出すため
--   dp_sheet_lines.description   : 行の説明欄。null = 中間DBでは扱わない（反映時に送らない＝Bカートの今の値のまま）
alter table public.dp_bcart_sets add column if not exists description text;
alter table public.dp_bcart_sets add column if not exists product_images text[];
alter table public.dp_sheet_lines add column if not exists description text;
