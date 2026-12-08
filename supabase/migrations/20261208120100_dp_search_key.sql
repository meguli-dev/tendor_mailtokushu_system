-- 検索用キー: 全角半角・大文字小文字をそろえる（NFKC + lower）。検索はこちらを使う（search_text は未使用）
alter table public.dp_bcart_customers add column search_key text generated always as (
  lower(normalize(coalesce(comp_name,'') || ' ' || coalesce(comp_name_kana,'') || ' ' || coalesce(department,'') || ' ' ||
        coalesce(parent_name,'') || ' ' || coalesce(tel,'') || ' ' || id::text, NFKC))
) stored;
create index dp_bcart_customers_search_key_trgm on public.dp_bcart_customers using gin (search_key extensions.gin_trgm_ops);
alter table public.dp_bcart_sets add column search_key text generated always as (
  lower(normalize(coalesce(product_name,'') || ' ' || coalesce(name,'') || ' ' || coalesce(product_no,'') || ' ' || coalesce(maker_code,''), NFKC))
) stored;
create index dp_bcart_sets_search_key_trgm on public.dp_bcart_sets using gin (search_key extensions.gin_trgm_ops);
