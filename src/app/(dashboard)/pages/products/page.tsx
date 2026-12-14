'use client'

import Link from 'next/link'
import { SearchBox, Spinner, useSearchList } from '@/components/pages/search-list'
import { yen } from '@/components/pages/shared'
import type { listProducts } from '@/lib/dp/views'

type Data = Awaited<ReturnType<typeof listProducts>>

export default function ProductsPage() {
  const { q, setQ, data, load } = useSearchList<Data>('/api/pages/products')
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">商品から探す</h1>
        <p className="text-sm text-muted-foreground">専用ページに載っている商品です。選ぶと、どのページにいくらで載っているかが出ます。値上げや廃番のときに使います。</p>
      </div>
      <SearchBox q={q} setQ={setQ} onSearch={load} placeholder="商品名・型番・仕入先コードで探す（例: BF-362）" />
      <div className="rounded-lg border bg-background">
        {!data && <Spinner />}
        {data?.products.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。</p>}
        {data?.products.map((p) => (
          <Link key={p.key} href={`/pages/products/${encodeURIComponent(p.key)}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3 last:border-b-0 hover:bg-muted/40">
            <div className="min-w-[260px] flex-1">
              <div className="font-medium">{p.name}</div>
              <div className="text-xs text-muted-foreground">{p.maker_code ? `仕入先 ${p.maker_code}` : '仕入先コードなし'}{p.name_variants > 1 ? `・名前の違い ${p.name_variants}通り` : ''}</div>
            </div>
            <div className="w-40 text-right text-sm">ページ {p.page_count}<span className="text-xs text-muted-foreground">（ページグループ {p.company_count}）</span></div>
            <div className="w-36 text-right text-sm">{p.min_price == null ? '' : p.min_price === p.max_price ? yen(p.min_price) : `${yen(p.min_price)}〜${yen(p.max_price)}`}</div>
          </Link>
        ))}
      </div>
      {data && <p className="text-xs text-muted-foreground">{data.total.toLocaleString()}商品{data.total > data.products.length ? `（上位 ${data.products.length}件を表示。絞り込んでください）` : ''}・単価は各ページグループの標準価格</p>}
    </div>
  )
}
