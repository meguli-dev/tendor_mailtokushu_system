'use client'

import { use, useEffect, useState } from 'react'
import Link from 'next/link'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/pages/search-list'
import { api, Crumbs, EditLink, sheetHref, StatusBadge, storeLabel, yen } from '@/components/pages/shared'
import type { storeDetail } from '@/lib/dp/views'

type Detail = Awaited<ReturnType<typeof storeDetail>>

export default function StoreDetailPage({ params }: { params: Promise<{ cid: string }> }) {
  const { cid } = use(params)
  const [d, setD] = useState<Detail | null>(null)
  const [filter, setFilter] = useState('')
  const [showAll, setShowAll] = useState(false)
  useEffect(() => { api<Detail>(`/api/pages/stores/${cid}`).then(setD).catch(() => {}) }, [cid])
  if (!d) return <Spinner />

  const words = filter.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (s: string) => words.every((w) => s.normalize('NFKC').toLowerCase().includes(w))
  const sheets = d.sheets.map((s) => ({ ...s, lines: words.length ? s.lines.filter((l) => hit(`${l.name} ${l.maker_code ?? ''}`)) : s.lines }))
    .filter((s) => !words.length || s.lines.length > 0)
  const name = storeLabel(d.customer)
  const back = { href: `/pages/stores/${cid}`, label: name }

  return (
    <div className="space-y-4">
      <Crumbs items={[{ href: '/pages/stores', label: '店舗' }, { label: name }]} />
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">{name}</h1>
        <p className="text-sm text-muted-foreground">会員 {d.customer.customer_id}{d.customer.pref ? `・${d.customer.pref}` : ''}・見えているページ {d.sheets.filter((s) => !s.hidden).length}{d.sheets.some((s) => s.hidden) ? `（ほかに非表示 ${d.sheets.filter((s) => s.hidden).length}）` : ''}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">企業</span>
        {(showAll ? d.companies : d.companies.slice(0, 6)).map((c) => (
          <Link key={c.company_id} href={`/pages/companies/${c.company_id}`} className="rounded-md border bg-background px-3 py-1 text-sm hover:bg-muted/40">
            {c.name}
            {(c.role === 'hq' || c.price_list !== '標準') && <span className="ml-2 text-xs text-muted-foreground">{[c.role === 'hq' && '本部', c.price_list !== '標準' && `価格表「${c.price_list}」`].filter(Boolean).join('・')}</span>}
          </Link>
        ))}
        {d.companies.length > 6 && (
          <button type="button" onClick={() => setShowAll(!showAll)} className="text-xs text-muted-foreground hover:text-foreground hover:underline">
            {showAll ? 'たたむ' : `ほか ${d.companies.length - 6}社を見る`}
          </button>
        )}
        {d.companies.length === 0 && <span className="text-sm text-muted-foreground">どの企業の店舗にも入っていません</span>}
      </div>

      {d.sheets.length > 3 && <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="この店舗の商品を絞り込む（商品名・型番）" />}

      {d.sheets.length === 0 && <p className="rounded-lg border bg-background p-6 text-center text-sm text-muted-foreground">この店舗に見せているページはありません。</p>}
      {sheets.map((sh) => (
        <div key={sh.sheet_id} className={`rounded-lg border bg-background ${sh.hidden ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
            <Link href={sheetHref(sh.sheet_id, back)} className="font-medium hover:underline">{sh.sheet_name}</Link>
            <StatusBadge status={sh.status} />
            {sh.hidden && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">非表示</span>}
            <span className="ml-auto text-xs text-muted-foreground">{sh.company_name}{sh.price_list !== '標準' ? `・価格表「${sh.price_list}」` : ''}・商品 {sh.lines.length}</span>
            <EditLink href={sheetHref(sh.sheet_id, back)} />
          </div>
          <table className="w-full text-sm">
            <tbody>
              {sh.lines.map((l) => (
                <tr key={l.line_id} className="border-b last:border-b-0">
                  <td className="px-4 py-1.5">
                    <Link href={`/pages/products/${encodeURIComponent(l.product_key)}`} className="hover:underline">{l.name}</Link>
                  </td>
                  <td className="w-20 py-1.5 text-right text-xs text-muted-foreground">入数 {l.quantity}</td>
                  <td className="w-40 px-4 py-1.5 text-right">
                    <span className={l.special ? 'font-medium text-primary' : ''}>{yen(l.unit_price)}</span>
                    {l.special && <span className="block text-xs text-muted-foreground">特別価格（標準 {yen(l.base_price)}）</span>}
                  </td>
                </tr>
              ))}
              {sh.lines.length === 0 && <tr><td className="px-4 py-2 text-xs text-muted-foreground">商品なし</td></tr>}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  )
}
