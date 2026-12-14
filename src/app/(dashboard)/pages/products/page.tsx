'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Loader2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SearchBox, Spinner, useSearchList } from '@/components/pages/search-list'
import { api, fmtDateTime, yen } from '@/components/pages/shared'
import { DRAFT_STATUS_LABEL, type DraftStatus } from '@/lib/dp/product-types'
import type { listProducts } from '@/lib/dp/views'

type Data = Awaited<ReturnType<typeof listProducts>>
interface DraftRow { id: number; name: string; status: DraftStatus; maker: string; sets: number; image: string; bcart_product_id: number | null; updated_at: string }

export default function ProductsPage() {
  const { q, setQ, data, load } = useSearchList<Data>('/api/pages/products')
  const router = useRouter()
  const [drafts, setDrafts] = useState<DraftRow[]>([])
  const [creating, setCreating] = useState(false)
  useEffect(() => { api<DraftRow[]>('/api/pages/product-drafts', { silent: true }).then(setDrafts).catch(() => {}) }, [])
  async function create() {
    setCreating(true)
    try { const d = await api<{ id: number }>('/api/pages/product-drafts', { method: 'POST', json: {} }); router.push(`/pages/products/register/${d.id}`) } catch { setCreating(false) }
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">商品</h1>
          <p className="text-sm text-muted-foreground">新しく仕入れる商品は、ここで通常商品として登録してから、専用ページに追加します。</p>
        </div>
        <Button onClick={create} disabled={creating}>{creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}通常商品を登録</Button>
      </div>

      {drafts.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">ここから登録した通常商品（{drafts.length}）</h2>
          <div className="rounded-lg border bg-background">
            {drafts.map((d) => (
              <Link key={d.id} href={`/pages/products/register/${d.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 last:border-b-0 hover:bg-muted/40">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {d.image ? <img src={d.image} alt="" className="h-10 w-10 rounded border object-contain" /> : <span className="h-10 w-10 rounded border bg-muted/30" />}
                <div className="min-w-[220px] flex-1">
                  <div className="font-medium">{d.name || '（名前なし）'}</div>
                  <div className="text-xs text-muted-foreground">{d.maker || 'メーカー未入力'}・セット {d.sets}{d.bcart_product_id ? `・Bカート商品 ${d.bcart_product_id}` : ''}</div>
                </div>
                <span className="rounded-full border px-2 py-0.5 text-xs">{DRAFT_STATUS_LABEL[d.status]}</span>
                <span className="w-24 text-right text-xs text-muted-foreground">{fmtDateTime(d.updated_at)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="space-y-1">
        <h2 className="font-semibold">専用ページに載っている商品から探す</h2>
        <p className="text-sm text-muted-foreground">選ぶと、どのページにいくらで載っているかが出ます。値上げや廃番のときに使います。</p>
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
