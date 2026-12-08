-- 専用ページ（Bカートの企業別注文表）モジュール
-- 適用先: SCOS共通DB（swuvefajjpdwmdrvtkhh）
-- 方針:
--   - 正しい持ち方はここ（中間DB）。Bカートは出力先の1つ
--       企業 ┬ 店舗（Bカート会員）… どの価格表を使うか
--            ├ 価格表（標準・本部価格など）
--            └ 注文表（= Bカートの専用ページ 1つ）┬ 並べる商品（= Bカートのセット）
--                                                   ├ 商品ごとの価格（価格表ごと）
--                                                   └ 見せる店舗
--   - Bカートへの出力: 注文表 → 商品（カテゴリ 262 専用ページ / 1326 専用発注ページ）
--                      商品行 → セット。単価=標準の価格表、標準と違う店舗だけ会員特別価格
--   - 送料は今までどおりスタッフが「メーカー運賃」行を足す。ここでは送料込み/別の印だけ持つ
--   - テーブルは public.dp_*、RLS有効・ポリシーなし。読み書きはサーバー側（service role）のみ
--   - 操作者は sfa_members（画面ログイン・MCP個人キー共通）

-- =============================================================
-- Bカートの写し（検索用。正はBカート）
-- =============================================================
create table public.dp_bcart_customers (
  id bigint primary key,                -- Bカート会員ID
  comp_name text not null default '',
  comp_name_kana text,
  department text,
  parent_name text,                     -- Bカートの「親会員」欄（企業名が入っていることがある）
  pref text,
  address text,
  tel text,
  price_group_id int,
  search_text text generated always as (
    lower(coalesce(comp_name,'') || ' ' || coalesce(comp_name_kana,'') || ' ' || coalesce(department,'') || ' ' ||
          coalesce(parent_name,'') || ' ' || coalesce(tel,'') || ' ' || id::text)
  ) stored,
  synced_at timestamptz not null default now()
);
create index dp_bcart_customers_search_trgm on public.dp_bcart_customers using gin (search_text extensions.gin_trgm_ops);

create table public.dp_bcart_sets (
  id bigint primary key,                -- Bカート商品セットID
  product_id bigint not null,
  product_name text not null default '',
  product_flag text,                    -- 商品の表示/非表示
  category_id int,
  is_dedicated boolean not null default false,   -- 専用ページ（262）・専用発注ページ（1326）の中のセット
  product_visible_customer_id text,
  name text not null default '',       -- セット名
  product_no text,
  unit_price numeric,
  quantity int,
  unit text,
  set_flag text,
  maker_code text,                      -- カスタム項目9（メーカー＋仕入先コード）
  shipping_group_id int,
  shipping_size numeric,
  tax_type_id int,
  stock_flag int,
  special_price jsonb,
  search_text text generated always as (
    lower(coalesce(product_name,'') || ' ' || coalesce(name,'') || ' ' || coalesce(product_no,'') || ' ' || coalesce(maker_code,''))
  ) stored,
  synced_at timestamptz not null default now()
);
create index dp_bcart_sets_search_trgm on public.dp_bcart_sets using gin (search_text extensions.gin_trgm_ops);
create index dp_bcart_sets_product_idx on public.dp_bcart_sets (product_id);

-- =============================================================
-- 企業・店舗・価格表
-- =============================================================
create table public.dp_companies (
  id bigint generated always as identity primary key,
  name text not null,
  note text,
  created_by bigint references public.sfa_members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.dp_price_lists (
  id bigint generated always as identity primary key,
  company_id bigint not null references public.dp_companies(id) on delete cascade,
  name text not null,
  is_default boolean not null default false,  -- 標準（Bカートのセット単価になる）
  sort int not null default 0,
  created_at timestamptz not null default now(),
  unique (company_id, name)
);
create unique index dp_price_lists_one_default on public.dp_price_lists (company_id) where is_default;

create table public.dp_company_stores (
  company_id bigint not null references public.dp_companies(id) on delete cascade,
  customer_id bigint not null,           -- Bカート会員ID
  role text not null default 'store' check (role in ('hq', 'store')),
  price_list_id bigint references public.dp_price_lists(id) on delete set null,  -- null = 標準
  created_at timestamptz not null default now(),
  primary key (company_id, customer_id)
);
create index dp_company_stores_customer_idx on public.dp_company_stores (customer_id);

-- =============================================================
-- 注文表（= Bカートの専用ページ）
-- =============================================================
create table public.dp_sheets (
  id bigint generated always as identity primary key,
  company_id bigint not null references public.dp_companies(id) on delete cascade,
  name text not null,                    -- Bカートの商品名（例: 〇〇 様）
  kind text not null default 'page' check (kind in ('page', 'order_page')),  -- page=専用ページ(262) / order_page=専用発注ページ(1326)
  bcart_product_id bigint unique,        -- 反映後に入る
  last_applied_at timestamptz,
  created_by bigint references public.sfa_members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.dp_sheet_stores (
  sheet_id bigint not null references public.dp_sheets(id) on delete cascade,
  customer_id bigint not null,
  primary key (sheet_id, customer_id)
);

create table public.dp_sheet_lines (
  id bigint generated always as identity primary key,
  sheet_id bigint not null references public.dp_sheets(id) on delete cascade,
  source_set_id bigint,                  -- 元にした通常ページのセット
  name text not null,                    -- セット名
  quantity int not null default 1,       -- 入数
  unit text,
  maker_code text,
  shipping_group_id int not null default 1,
  shipping_size numeric not null default 0,
  tax_type_id int not null default 1,
  freight text not null default 'included' check (freight in ('included', 'separate')),  -- 送料込み / 送料別（スタッフが運賃行を足す）
  freight_maker text,                    -- 送料別のとき、どのメーカーの運賃か
  sort int not null default 0,
  bcart_set_id bigint unique,            -- 反映後に入る
  removed_at timestamptz,                -- 外した行（反映でBカートのセットを非表示にする）
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index dp_sheet_lines_sheet_idx on public.dp_sheet_lines (sheet_id, sort);

create table public.dp_prices (
  line_id bigint not null references public.dp_sheet_lines(id) on delete cascade,
  price_list_id bigint not null references public.dp_price_lists(id) on delete cascade,
  unit_price numeric not null check (unit_price >= 0),
  updated_at timestamptz not null default now(),
  primary key (line_id, price_list_id)
);

-- =============================================================
-- 履歴（誰がいつ・どこから何をしたか）と反映の記録
-- =============================================================
create table public.dp_events (
  id bigint generated always as identity primary key,
  company_id bigint references public.dp_companies(id) on delete set null,
  sheet_id bigint references public.dp_sheets(id) on delete set null,
  member_id bigint references public.sfa_members(id),
  via text not null default 'screen' check (via in ('screen', 'mcp', 'gpt', 'system')),
  action text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);
create index dp_events_sheet_idx on public.dp_events (sheet_id, created_at desc);
create index dp_events_company_idx on public.dp_events (company_id, created_at desc);

create table public.dp_apply_runs (
  id bigint generated always as identity primary key,
  sheet_id bigint not null references public.dp_sheets(id) on delete cascade,
  member_id bigint references public.sfa_members(id),
  via text not null default 'screen',
  plan jsonb not null,
  results jsonb,
  status text not null check (status in ('ok', 'partial', 'error')),
  created_at timestamptz not null default now()
);

alter table public.dp_bcart_customers enable row level security;
alter table public.dp_bcart_sets enable row level security;
alter table public.dp_companies enable row level security;
alter table public.dp_price_lists enable row level security;
alter table public.dp_company_stores enable row level security;
alter table public.dp_sheets enable row level security;
alter table public.dp_sheet_stores enable row level security;
alter table public.dp_sheet_lines enable row level security;
alter table public.dp_prices enable row level security;
alter table public.dp_events enable row level security;
alter table public.dp_apply_runs enable row level security;
