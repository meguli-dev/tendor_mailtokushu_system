'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { api, fmtDateTime, selectClass } from '@/components/common/utils'
import { NotifyRecipients } from '@/components/pages/notify-recipients'
import { SearchBox, Spinner } from '@/components/pages/search-list'
import { Pager, PriceHistoryButton, sellOf, VIA_LABEL, yen2 } from '@/components/prices/parts'
import type { listCostChanges } from '@/lib/dp/cost-prices'
import type { listPriceChanges, pageCreations } from '@/lib/dp/price-history'
import { cn } from '@/lib/utils'

type Sell = Awaited<ReturnType<typeof listPriceChanges>>
type Cost = Awaited<ReturnType<typeof listCostChanges>>
type Pages = Awaited<ReturnType<typeof pageCreations>>
type Tab = 'sell' | 'cost' | 'pages'
const TABS: Array<{ key: Tab; label: string }> = [{ key: 'sell', label: '販売価格' }, { key: 'cost', label: '卸価格' }, { key: 'pages', label: '専用ページの作成' }]
const WHAT: Record<string, string> = { create: '新しく作成', copy: 'コピーして作成', import: '容器ナビから取り込み', delete: '下書きを削除', bcart: '容器ナビの管理画面で作成' }

export default function PriceHistoryPage() {
  const [tab, setTab] = useState<Tab>('sell')
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('')
  const [d, setD] = useState<{ tab: Tab; data: Sell | Cost | Pages } | null>(null)
  const load = useCallback(async (t: Tab, query: string, k: string, page = 0) => {
    setD(null)
    const sp = new URLSearchParams({ tab: t, q: query, page: String(page), ...(k ? { kind: k } : {}) })
    try { setD({ tab: t, data: await api<Sell | Cost | Pages>(`/api/pages/prices/changes?${sp}`) }) } catch { /* toast済み */ }
  }, [])
  useEffect(() => { load('sell', '', '') }, [load])
  const pick = (t: Tab) => { setTab(t); load(t, q.trim(), kind) }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">価格の履歴</h1>
        <p className="text-sm text-muted-foreground">いつ・だれが・いくらからいくらに変えたかが残ります。「履歴」を押すと、その商品がいつからいつまでいくらだったかが出ます。</p>
      </div>
      <div className="flex gap-1 border-b">
        {TABS.map((t) => <button key={t.key} onClick={() => pick(t.key)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm', tab === t.key ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>{t.label}</button>)}
      </div>
      <SearchBox q={q} setQ={setQ} onSearch={(v) => load(tab, v, kind)} placeholder={tab === 'pages' ? 'ページ名・ページグループ名' : tab === 'cost' ? 'メーカー・コード・商品名' : 'ページ名・商品名・型番・会員ID'} />
      {tab === 'sell' && (
        <select aria-label="種類" className={cn(selectClass, 'w-56')} value={kind} onChange={(e) => { setKind(e.target.value); load('sell', q.trim(), e.target.value) }}>
          <option value="">専用商品と通常セット</option><option value="page">専用商品だけ</option><option value="regular">通常セットだけ</option>
        </select>
      )}
      {!d && <Spinner />}
      {d?.tab === 'sell' && <SellList d={d.data as Sell} onPage={(p) => load('sell', q.trim(), kind, p)} />}
      {d?.tab === 'cost' && <CostList d={d.data as Cost} onPage={(p) => load('cost', q.trim(), kind, p)} />}
      {d?.tab === 'pages' && <PageList d={d.data as Pages} onPage={(p) => load('pages', q.trim(), kind, p)} />}
      {tab === 'sell' && <NotifyRecipients />}
    </div>
  )
}

const Arrow = ({ a, b, q0, q1 }: { a: number | null; b: number | null; q0: number | null; q1: number | null }) => (
  <span><span className="text-muted-foreground">{yen2(sellOf(a, q0))}</span> → <span className="font-medium">{yen2(sellOf(b, q1))}</span>
    <span className="ml-2 text-xs text-muted-foreground">{a !== b ? `単価 ${yen2(a)} → ${yen2(b)}` : ''}{q0 !== q1 ? `　入数 ${q0 ?? '—'} → ${q1 ?? '—'}` : ''}</span></span>
)

function SellList({ d, onPage }: { d: Sell; onPage: (p: number) => void }) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">{d.started_at ? `記録を始めた日時：${fmtDateTime(d.started_at)}。` : 'まだ記録が始まっていません。1時間以内に始まります。'}容器ナビの管理画面で直接変えた分は、朝の読み込みで見つけた時刻になります（最大1日のずれ）。</p>
      <div className="rounded-lg border bg-background">
        {d.rows.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">まだ変更がありません。</p>}
        {d.rows.map((r) => (
          <div key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b px-4 py-3 text-sm last:border-b-0">
            <div className="w-28 shrink-0 text-muted-foreground">{fmtDateTime(r.at)}</div>
            <div className="min-w-[260px] flex-1 space-y-0.5">
              <div className="text-xs text-muted-foreground">{r.dedicated ? '専用商品' : '通常セット'}・{r.product_name}</div>
              <div className="font-medium">{r.set_name}</div>
              {(r.base || r.prev_quantity !== r.quantity) && <div><Arrow a={r.base ? r.base.before : r.unit_price} b={r.unit_price} q0={r.prev_quantity} q1={r.quantity} /></div>}
              {r.members.map((m, i) => (
                <div key={i}><Arrow a={m.before} b={m.after} q0={r.prev_quantity} q1={r.quantity} /><div className="text-xs text-muted-foreground">会員：{m.names.map((n, j) => `${n}（${m.customer_ids[j]}）`).join('、')}{m.count > m.names.length && ` ほか ${m.count - m.names.length}会員`}</div></div>
              ))}
              {r.base && r.viewers && r.viewers.count > 0 && <div className="text-xs text-muted-foreground">見せている会員：{r.viewers.names.join('、')}{r.viewers.count > r.viewers.names.length && ` ほか ${r.viewers.count - r.viewers.names.length}会員`}</div>}
            </div>
            <div className="w-40 shrink-0 text-right text-xs text-muted-foreground">{VIA_LABEL[r.via]}{r.member && <div>{r.member}</div>}<PriceHistoryButton setId={r.set_id} /></div>
          </div>
        ))}
      </div>
      <Pager page={d.page} size={d.page_size} total={d.total} onPage={onPage} />
    </div>
  )
}

function CostList({ d, onPage }: { d: Cost; onPage: (p: number) => void }) {
  return (
    <div className="space-y-2">
      <div className="rounded-lg border bg-background">
        {d.rows.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。</p>}
        {d.rows.map((r) => (
          <div key={r.id} className="flex flex-wrap items-start gap-x-4 gap-y-1 border-b px-4 py-3 text-sm last:border-b-0">
            <div className="w-28 shrink-0 text-muted-foreground">{fmtDateTime(r.created_at)}</div>
            <div className="min-w-[240px] flex-1"><div className="text-xs text-muted-foreground">{r.maker_name}</div><div className="font-medium">{[r.code, r.name].filter(Boolean).join(' ')}</div>
              <div><span className="text-muted-foreground">{yen2(r.old_price)}</span> → <span className="font-medium">{yen2(r.new_price)}</span></div></div>
            <div className="w-40 shrink-0 text-right text-xs text-muted-foreground">{r.operator}<div>{r.source}</div>{r.cost_id && <PriceHistoryButton costId={r.cost_id} />}</div>
          </div>
        ))}
      </div>
      <Pager page={d.page} size={d.page_size} total={d.total} onPage={onPage} />
    </div>
  )
}

function PageList({ d, onPage }: { d: Pages; onPage: (p: number) => void }) {
  return (
    <div className="space-y-2">
      <div className="rounded-lg border bg-background">
        {d.rows.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。</p>}
        {d.rows.map((r, i) => (
          <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2.5 text-sm last:border-b-0">
            <div className="w-28 shrink-0 text-muted-foreground">{fmtDateTime(r.at)}</div>
            <div className="min-w-[240px] flex-1">
              {r.sheet_id ? <Link className="font-medium hover:underline" href={`/pages/sheets/${r.sheet_id}`}>{r.name}</Link> : <span className="font-medium">{r.name}</span>}
              {r.grp && <span className="ml-2 text-xs text-muted-foreground">{r.grp}</span>}
            </div>
            <div className="text-xs text-muted-foreground">{WHAT[r.what]}{r.member && `・${r.member}`}</div>
          </div>
        ))}
      </div>
      <Pager page={d.page} size={d.page_size} total={d.total} onPage={onPage} />
    </div>
  )
}
