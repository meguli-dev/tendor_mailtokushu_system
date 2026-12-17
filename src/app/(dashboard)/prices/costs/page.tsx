'use client'

import { useCallback, useEffect, useState } from 'react'
import { api, fmtDateTime } from '@/components/common/utils'
import { SearchBox, Spinner } from '@/components/pages/search-list'
import { useMe } from '@/components/pages/shared'
import { Pager, PriceHistoryButton, ReserveButton, yen2 } from '@/components/prices/parts'
import type { listCosts } from '@/lib/dp/cost-prices'

type Data = Awaited<ReturnType<typeof listCosts>>

export default function CostsPage() {
  const me = useMe()
  const [q, setQ] = useState('')
  const [d, setD] = useState<Data | null>(null)
  const load = useCallback(async (query: string, page = 0) => {
    setD(null)
    try { setD(await api<Data>(`/api/pages/prices/costs?${new URLSearchParams({ q: query, page: String(page) })}`)) } catch { /* toast済み */ }
  }, [])
  useEffect(() => { load('') }, [load])
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">卸価格</h1>
        <p className="text-sm text-muted-foreground">メーカーから仕入れる単価です。日時を決めて変えられます。変えた記録はすべて残ります。容器ナビの価格は変わりません。</p>
      </div>
      <SearchBox q={q} setQ={setQ} onSearch={(v) => load(v)} placeholder="メーカー・コード・商品名（例: 折兼 BF-362）" />
      {!d && <Spinner />}
      {d && (
        <>
          <div className="overflow-x-auto rounded-lg border bg-background">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">商品</th><th className="px-2 py-2 text-right">入数</th><th className="px-2 py-2 text-right">卸価格（単価）</th><th className="px-2 py-2">次の予約</th><th className="px-4 py-2" /></tr></thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id} className="border-b last:border-b-0">
                    <td className="px-4 py-2"><div>{r.name}</div><div className="text-xs text-muted-foreground">{[r.maker_name, r.code].filter(Boolean).join('・')}</div></td>
                    <td className="px-2 py-2 text-right">{r.nyusu?.toLocaleString()}</td>
                    <td className="px-2 py-2 text-right font-medium">{yen2(r.price_new)}</td>
                    <td className="px-2 py-2 text-xs">{r.next_at && `${fmtDateTime(r.next_at)} から ${yen2(r.next_price)}`}</td>
                    <td className="px-4 py-2"><div className="flex justify-end gap-1">
                      <PriceHistoryButton costId={r.id} />
                      {me?.role === 'admin' && <ReserveButton canNow target={{ kind: 'cost', cost_id: r.id }} title={[r.code, r.name].filter(Boolean).join(' ')} sub="卸価格" current={r.price_new} quantity={r.nyusu} onDone={() => load(q.trim(), d.page)} />}
                    </div></td>
                  </tr>
                ))}
                {d.rows.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">見つかりませんでした。</td></tr>}
              </tbody>
            </table>
          </div>
          <Pager page={d.page} size={d.page_size} total={d.total} onPage={(p) => load(q.trim(), p)} />
        </>
      )}
    </div>
  )
}
