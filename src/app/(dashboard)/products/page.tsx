'use client'

/* eslint-disable @next/next/no-img-element -- 容器ナビと業務ポータルの置き場の画像をそのまま見せる */
import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Loader2, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SearchBox, Spinner } from '@/components/pages/search-list'
import { api, fmtDateTime, yen } from '@/components/pages/shared'
import { imageUrl } from '@/lib/dp/images'
import { DRAFT_STATUS_LABEL, type DraftStatus } from '@/lib/dp/product-types'
import type { listRegularProducts } from '@/lib/dp/regular-products'

type Data = Awaited<ReturnType<typeof listRegularProducts>>
interface DraftRow { id: number; name: string; status: DraftStatus; maker: string; sets: number; image: string; bcart_product_id: number | null; updated_at: string }

const Thumb = ({ src }: { src: string }) => (src
  ? <img src={imageUrl(src)} alt="" className="h-10 w-10 shrink-0 rounded border bg-background object-contain" loading="lazy" />
  : <span className="h-10 w-10 shrink-0 rounded border bg-muted/30" />)

/** 通常商品を管理するところ。専用ページとは別の仕事なので、左メニューに独立して置く */
export default function RegularProductsPage() {
  const router = useRouter()
  const [q, setQ] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const [data, setData] = useState<Data | null>(null)
  const [drafts, setDrafts] = useState<DraftRow[]>([])
  const [creating, setCreating] = useState(false)

  useEffect(() => { api<DraftRow[]>('/api/pages/product-drafts', { silent: true }).then(setDrafts).catch(() => {}) }, [])
  useEffect(() => {
    let alive = true
    api<Data>(`/api/pages/regular-products?page=${page}${query ? `&q=${encodeURIComponent(query)}` : ''}`)
      .then((r) => { if (alive) setData(r) }).catch(() => {})
    return () => { alive = false }
  }, [query, page])
  const search = useCallback((v: string) => { if (v.trim() === query && page === 0) return; setData(null); setPage(0); setQuery(v.trim()) }, [query, page])
  const go = (p: number) => { setData(null); setPage(p) }

  async function create() {
    setCreating(true)
    try { const d = await api<{ id: number }>('/api/pages/product-drafts', { method: 'POST', json: {} }); router.push(`/products/${d.id}`) } catch { setCreating(false) }
  }
  // Bカートにまだ無いもの（下書き）だけを上に出す。登録済みは下の一覧に入る
  const pending = drafts.filter((d) => !d.bcart_product_id)
  const pages = data ? Math.ceil(data.total / data.page_size) : 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">通常商品</h1>
          <p className="text-sm text-muted-foreground">容器ナビに載せる通常商品の一覧です。新しく仕入れる商品は、右上から登録します。</p>
        </div>
        <Button onClick={create} disabled={creating}>{creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}通常商品を登録</Button>
      </div>

      {pending.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">登録の途中（{pending.length}）</h2>
          <div className="rounded-lg border bg-background">
            {pending.map((d) => (
              <Link key={d.id} href={`/products/${d.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 last:border-b-0 hover:bg-muted/40">
                <Thumb src={d.image} />
                <div className="min-w-[220px] flex-1">
                  <div className="font-medium">{d.name || '（名前なし）'}</div>
                  <div className="text-xs text-muted-foreground">{d.maker || 'メーカー未入力'}・通常セット {d.sets}</div>
                </div>
                <span className="rounded-full border px-2 py-0.5 text-xs">{DRAFT_STATUS_LABEL[d.status]}</span>
                <span className="w-24 text-right text-xs text-muted-foreground">{fmtDateTime(d.updated_at)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      <SearchBox q={q} setQ={setQ} onSearch={search} placeholder="商品名・型番・仕入先コードで探す（例: BF-362）" />
      <div className="rounded-lg border bg-background">
        {!data && <Spinner />}
        {data?.products.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。</p>}
        {data?.products.map((p) => (
          <Link key={p.product_id} href={p.draft_id ? `/products/${p.draft_id}` : `/products/b/${p.product_id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 last:border-b-0 hover:bg-muted/40">
            <Thumb src={p.image} />
            <div className="min-w-[240px] flex-1">
              <div className="font-medium">{p.name}</div>
              <div className="text-xs text-muted-foreground">Bカート商品 {p.product_id}・通常セット {p.sets}{p.draft_id ? '・業務ポータルから登録' : ''}</div>
            </div>
            <div className="w-36 text-right text-sm">{p.min_price == null ? '' : p.min_price === p.max_price ? yen(p.min_price) : `${yen(p.min_price)}〜${yen(p.max_price)}`}</div>
            <span className={`w-16 rounded-full border px-2 py-0.5 text-center text-xs ${p.flag === '表示' ? '' : 'bg-muted text-muted-foreground'}`}>{p.flag === '表示' ? '公開中' : '非表示'}</span>
          </Link>
        ))}
      </div>
      {data && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{data.total.toLocaleString()}商品・単価は1個あたり（税抜）</span>
          {pages > 1 && (
            <span className="flex items-center gap-2">
              <Button variant="outline" size="sm" disabled={page === 0} onClick={() => go(page - 1)}><ChevronLeft className="h-4 w-4" />前へ</Button>
              {page + 1} / {pages}
              <Button variant="outline" size="sm" disabled={page + 1 >= pages} onClick={() => go(page + 1)}>次へ<ChevronRight className="h-4 w-4" /></Button>
            </span>
          )}
        </div>
      )}
    </div>
  )
}
