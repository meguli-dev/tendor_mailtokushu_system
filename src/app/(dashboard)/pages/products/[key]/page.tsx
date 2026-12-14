'use client'

import { use, useEffect, useState } from 'react'
import Link from 'next/link'
import { Spinner } from '@/components/pages/search-list'
import { api, Crumbs, EditLink, sheetHref, StatusBadge, yen } from '@/components/pages/shared'
import type { productDetail } from '@/lib/dp/views'

type Detail = Awaited<ReturnType<typeof productDetail>>

export default function ProductDetailPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = use(params)
  const [d, setD] = useState<Detail | null>(null)
  useEffect(() => { api<Detail>(`/api/pages/products/${key}`).then(setD).catch(() => {}) }, [key])
  if (!d) return <Spinner />
  const visible = d.rows.filter((r) => !r.hidden)
  const back = { href: `/pages/products/${key}`, label: d.name }

  return (
    <div className="space-y-4">
      <Crumbs items={[{ href: '/pages/products', label: '商品' }, { label: d.name }]} />
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">{d.name}</h1>
        <p className="text-sm text-muted-foreground">
          {d.maker_code ? `仕入先 ${d.maker_code}・` : ''}載っているページ {visible.length}{d.rows.length > visible.length ? `（ほかに非表示 ${d.rows.length - visible.length}）` : ''}
        </p>
      </div>

      {d.catalog.length > 0 && (
        <div className="rounded-lg border bg-background px-4 py-2 text-sm">
          <span className="mr-3 text-xs text-muted-foreground">通常ページ</span>
          {d.catalog.map((c) => (
            <span key={c.id} className="mr-4 inline-block">{c.name}　<span className="font-medium">{yen(c.unit_price)}</span>{c.set_flag !== '表示' || c.product_flag !== '表示' ? <span className="ml-1 text-xs text-muted-foreground">（非表示）</span> : null}</span>
          ))}
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border bg-background">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 text-left font-normal">ページグループ・ページ</th>
              <th className="px-2 py-2 text-left font-normal">セット名</th>
              <th className="px-2 py-2 text-right font-normal">入数</th>
              <th className="px-2 py-2 text-right font-normal">単価</th>
              <th className="px-4 py-2 text-right font-normal">見せる店舗</th>
              <th className="py-2 pr-4" />
            </tr>
          </thead>
          <tbody>
            {d.rows.map((r) => (
              <tr key={r.line_id} className={`border-b last:border-b-0 ${r.hidden ? 'opacity-60' : ''}`}>
                <td className="px-4 py-2">
                  <Link href={`/pages/companies/${r.company_id}`} className="text-xs text-muted-foreground hover:underline">{r.company_name}</Link>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link href={sheetHref(r.sheet_id, back)} className="font-medium hover:underline">{r.sheet_name}</Link>
                    <StatusBadge status={r.status} />
                    {r.hidden && <span className="text-xs text-muted-foreground">非表示</span>}
                  </div>
                </td>
                <td className="px-2 py-2">{r.name}{r.maker_code && r.maker_code !== d.maker_code && <div className="text-xs text-muted-foreground">{r.maker_code}</div>}</td>
                <td className="px-2 py-2 text-right text-muted-foreground">{r.quantity}</td>
                <td className="px-2 py-2 text-right">
                  {r.prices.map((p) => (
                    <div key={p.price_list} className={p.is_default ? '' : 'text-xs text-muted-foreground'}>{p.is_default ? '' : `${p.price_list} `}{yen(p.unit_price)}</div>
                  ))}
                </td>
                <td className="px-4 py-2 text-right">{r.store_count}</td>
                <td className="py-2 pr-4 text-right"><EditLink href={sheetHref(r.sheet_id, back)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}
