'use client'

/* eslint-disable @next/next/no-img-element -- 容器ナビの画像をそのまま見せる */
import { use, useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { api, Crumbs, fmtDateTime, yen } from '@/components/pages/shared'
import { imageUrl } from '@/lib/dp/images'
import type { getRegularProduct } from '@/lib/dp/regular-products'

type Data = Awaited<ReturnType<typeof getRegularProduct>>

/** 通常商品の中身（いまは見るだけ。Bカートから取り込んだ内容） */
export default function RegularProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [d, setD] = useState<Data | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => { api<Data>(`/api/pages/regular-products/${id}`, { silent: true }).then(setD).catch(() => setMissing(true)) }, [id])

  if (missing) return <p className="p-10 text-center text-sm text-muted-foreground">通常商品が見つかりません。</p>
  if (!d) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Crumbs items={[{ href: '/products', label: '通常商品' }, { label: d.name }]} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">{d.name}</h1>
          <span className="rounded-full border bg-background px-2.5 py-0.5 text-xs">{d.flag === '表示' ? '公開中' : '非表示'}・Bカート商品 {d.product_id}</span>
        </div>
      </div>

      <section className="flex flex-wrap gap-4 rounded-lg border bg-background p-4">
        {d.image ? <img src={imageUrl(d.image)} alt="" className="h-28 w-28 rounded border object-contain" /> : <span className="h-28 w-28 rounded border bg-muted/30" />}
        <dl className="grid flex-1 grid-cols-[7rem_1fr] content-start gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">カテゴリ</dt><dd>{d.category ?? '—'}</dd>
          <dt className="text-muted-foreground">通常セット</dt><dd>{d.sets.length}</dd>
          <dt className="text-muted-foreground">取り込んだ日時</dt><dd>{fmtDateTime(d.synced_at)}</dd>
        </dl>
      </section>

      <section className="space-y-2">
        <h2 className="font-semibold">通常セット</h2>
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="w-full text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-left font-medium">名前</th>
                <th className="px-3 py-2 text-left font-medium">仕入先コード</th>
                <th className="px-3 py-2 text-right font-medium">入数</th>
                <th className="px-3 py-2 text-right font-medium">単価（税抜）</th>
                <th className="px-3 py-2 text-right font-medium">パック価格（税抜）</th>
                <th className="px-3 py-2 text-right font-medium">載っている専用ページ</th>
                <th className="px-4 py-2 text-left font-medium">状態</th>
              </tr>
            </thead>
            <tbody>
              {d.sets.map((s) => (
                <tr key={s.id} className="border-b last:border-b-0">
                  <td className="px-4 py-2">{s.name}<div className="text-xs text-muted-foreground">セット {s.id}</div></td>
                  <td className="px-3 py-2">{s.maker_code || '—'}</td>
                  <td className="px-3 py-2 text-right">{s.quantity ?? ''}</td>
                  <td className="px-3 py-2 text-right">{yen(s.unit_price)}</td>
                  <td className="px-3 py-2 text-right">{s.unit_price != null && s.quantity ? yen(Math.round(Number(s.unit_price) * s.quantity * 100) / 100) : ''}</td>
                  <td className="px-3 py-2 text-right">{s.pages || '—'}</td>
                  <td className="px-4 py-2">{s.flag === '表示' ? '公開中' : '非表示'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <p className="text-xs text-muted-foreground">この通常商品はBカートで登録されたものです。いまは内容を見るだけで、直すのはBカートの管理画面です。</p>
    </div>
  )
}
