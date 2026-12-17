'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, Download, Loader2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, fmtDateTime, selectClass } from '@/components/common/utils'
import { SearchBox, Spinner } from '@/components/pages/search-list'
import { useMe } from '@/components/pages/shared'
import { defaultWhen, Pager, sellOf, WhenPicker, yen2 } from '@/components/prices/parts'
import type { listReservations } from '@/lib/dp/reserve'
import { readBulk, type BulkInput, type ReserveCheck, type ReserveWhen } from '@/lib/dp/reserve-types'
import { cn } from '@/lib/utils'

type Data = Awaited<ReturnType<typeof listReservations>>
const KIND: Record<string, string> = { page: '専用商品', regular: '通常セット', cost: '卸価格' }
const STATUS: Record<string, string> = { waiting: '予約中', running: '切り替え中', done: '切り替え済み', failed: 'できませんでした', canceled: '取り消し' }

export default function ReservationsPage() {
  const me = useMe()
  const [state, setState] = useState<'waiting' | 'past'>('waiting')
  const [q, setQ] = useState('')
  const [d, setD] = useState<Data | null>(null)
  const [picked, setPicked] = useState<Set<number>>(new Set())
  const [busy, setBusy] = useState(false)
  const load = useCallback(async (s: 'waiting' | 'past', query: string, page = 0) => {
    setD(null); setPicked(new Set())
    try { setD(await api<Data>(`/api/pages/prices/reservations?${new URLSearchParams({ state: s, q: query, page: String(page) })}`)) } catch { /* toast済み */ }
  }, [])
  useEffect(() => { load('waiting', '') }, [load])
  const admin = me?.role === 'admin'
  const cancelable = d?.rows.filter((r) => r.status === 'waiting') ?? []

  async function cancel() {
    setBusy(true)
    try {
      const r = await api<{ canceled: number }>('/api/pages/prices/reservations', { method: 'POST', json: { action: 'cancel', ids: [...picked] } })
      toast.success(`${r.canceled}件の予約を取り消しました`)
      load(state, q.trim(), d?.page)
    } catch { /* toast済み */ } finally { setBusy(false) }
  }

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">価格の予約</h1>
        <p className="text-sm text-muted-foreground">決めた時刻になると、容器ナビの価格が自動で切り替わります。1件ずつの予約は、<Link href="/pages/orgs" className="underline">専用ページの価格グループ</Link>・<Link href="/products" className="underline">通常商品</Link>・<Link href="/prices/costs" className="underline">卸価格</Link>の画面からできます。</p>
      </div>

      {admin && <Bulk onDone={() => { setState('waiting'); load('waiting', '') }} />}

      <section className="space-y-3">
        <div className="flex gap-1 border-b">
          {(['waiting', 'past'] as const).map((s) => <button key={s} onClick={() => { setState(s); load(s, q.trim()) }} className={cn('-mb-px border-b-2 px-4 py-2 text-sm', state === s ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>{s === 'waiting' ? 'これから' : '済んだもの'}</button>)}
        </div>
        <SearchBox q={q} setQ={setQ} onSearch={(v) => load(state, v)} placeholder="ページグループ名・商品名" />
        {!d && <Spinner />}
        {d && d.groups.length > 1 && <p className="text-sm text-muted-foreground">{d.groups.slice(0, 8).map((g) => `${fmtDateTime(g.run_at)} に ${g.n.toLocaleString()}件`).join('　／　')}{d.groups.length > 8 && ' ほか'}</p>}
        {d && (
          <div className="overflow-x-auto rounded-lg border bg-background">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                <tr>
                  {admin && state === 'waiting' && <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="このページの予約をすべて選ぶ" checked={cancelable.length > 0 && picked.size === cancelable.length} onChange={(e) => setPicked(new Set(e.target.checked ? cancelable.map((r) => r.id) : []))} /></th>}
                  <th className="px-3 py-2">切り替える日時</th><th className="px-2 py-2">商品</th><th className="px-2 py-2 text-right">単価</th><th className="px-2 py-2 text-right">販売価格</th><th className="px-3 py-2">状態</th>
                </tr>
              </thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id} className="border-b align-top last:border-b-0">
                    {admin && state === 'waiting' && <td className="px-3 py-2"><input type="checkbox" aria-label={`${r.name} を選ぶ`} disabled={r.status !== 'waiting'} checked={picked.has(r.id)} onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(r.id); else n.delete(r.id); setPicked(n) }} /></td>}
                    <td className="whitespace-nowrap px-3 py-2 font-medium">{fmtDateTime(r.run_at)}</td>
                    <td className="px-2 py-2"><div>{r.name}</div><div className="text-xs text-muted-foreground">{[KIND[r.kind], r.place, r.group_name].filter(Boolean).join('・')}</div></td>
                    <td className="whitespace-nowrap px-2 py-2 text-right"><span className="text-muted-foreground">{yen2(r.before_price)}</span> → <span className="font-medium">{yen2(r.unit_price)}</span></td>
                    <td className="whitespace-nowrap px-2 py-2 text-right">{r.kind === 'cost' ? '' : yen2(sellOf(r.unit_price, r.quantity))}</td>
                    <td className="px-3 py-2 text-xs"><span className={cn(r.status === 'failed' && 'font-medium text-destructive')}>{STATUS[r.status]}</span>{r.member && <span className="text-muted-foreground">・{r.member}</span>}{r.error && <div className="max-w-xs text-destructive">{r.error}</div>}</td>
                  </tr>
                ))}
                {d.rows.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{state === 'waiting' ? '予約はありません。' : 'まだありません。'}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {d && (
          <div className="flex flex-wrap items-center gap-3">
            {picked.size > 0 && <Button size="sm" variant="outline" disabled={busy} onClick={cancel}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}選んだ {picked.size}件を取り消す</Button>}
            <div className="flex-1"><Pager page={d.page} size={d.page_size} total={d.total} onPage={(p) => load(state, q.trim(), p)} /></div>
          </div>
        )}
      </section>
    </div>
  )
}

/** Excel で作った CSV（Shift_JIS）も、UTF-8 も読む */
async function readText(f: File) {
  const buf = await f.arrayBuffer()
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf) } catch { return new TextDecoder('shift_jis').decode(buf) }
}
const groupKey = (i: BulkInput) => (i.target.kind === 'line' || i.target.kind === 'page' ? i.place || '専用商品' : KIND[i.target.kind === 'cost' ? 'cost' : 'regular'])

/** まとめて予約：表を出す → 新しい単価を入れる → 戻す → 時刻を決める → 確かめて予約 */
function Bulk({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<'page' | 'regular' | 'cost'>('page')
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [read, setRead] = useState<{ items: BulkInput[]; errors: string[]; blank: number } | null>(null)
  const [common, setCommon] = useState<ReserveWhen>(defaultWhen)
  const [own, setOwn] = useState<Record<string, ReserveWhen>>({})
  const [checks, setChecks] = useState<ReserveCheck[] | null>(null)
  const file = useRef<HTMLInputElement>(null)

  async function download() {
    setBusy(true)
    try {
      const res = await fetch(`/api/pages/prices/bulk?${new URLSearchParams({ kind, q: q.trim() })}`)
      if (!res.ok) { toast.error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? '表を作れませんでした'); return }
      const n = Number(res.headers.get('X-Rows') ?? 0)
      if (!n) { toast.error('当てはまる商品がありません'); return }
      const url = URL.createObjectURL(await res.blob())
      const a = Object.assign(document.createElement('a'), { href: url, download: `価格の予約_${KIND[kind]}${q.trim() ? `_${q.trim()}` : ''}.csv` })
      a.click(); URL.revokeObjectURL(url)
      toast.success(`${n.toLocaleString()}件の表を出しました。「新しい単価」に入れて、下から戻してください`)
    } catch { toast.error('表を作れませんでした') } finally { setBusy(false) }
  }
  const take = (text: string) => { setRead(readBulk(text)); setChecks(null); setOwn({}) }

  const groups = [...(read?.items ?? []).reduce((m, i) => m.set(groupKey(i), (m.get(groupKey(i)) ?? 0) + 1), new Map<string, number>())]
  const payload = () => read!.items.map((i) => ({ target: i.target, unit_price: i.unit_price, when: own[groupKey(i)] ?? common }))
  async function check() {
    setBusy(true)
    try { setChecks((await api<{ checks: ReserveCheck[] }>('/api/pages/prices/reservations', { method: 'POST', json: { action: 'check', items: payload() } })).checks) } catch { /* toast済み */ } finally { setBusy(false) }
  }
  async function reserve() {
    setBusy(true)
    try {
      const r = await api<{ count: number }>('/api/pages/prices/reservations', { method: 'POST', json: { action: 'create', items: payload() } })
      toast.success(`${r.count.toLocaleString()}件を予約しました`)
      setRead(null); setChecks(null); setOpen(false); if (file.current) file.current.value = ''
      onDone()
    } catch { /* toast済み */ } finally { setBusy(false) }
  }
  const bad = checks?.filter((c) => !c.ok) ?? []
  const warns = checks?.filter((c) => c.ok && (c.warning || c.replaces != null)) ?? []

  return (
    <section className="rounded-lg border bg-background">
      <button className="flex w-full items-center justify-between px-4 py-3 text-left" onClick={() => setOpen(!open)}>
        <span className="font-semibold">まとめて予約する</span><span className="text-sm text-muted-foreground underline">{open ? '閉じる' : '開く'}</span>
      </button>
      {open && (
        <div className="space-y-5 border-t p-4 text-sm">
          <div className="space-y-2">
            <div className="font-medium">1. 表を出す</div>
            <div className="flex flex-wrap items-center gap-2">
              <select aria-label="種類" className={cn(selectClass, 'w-36')} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="page">専用商品</option><option value="regular">通常セット</option><option value="cost">卸価格</option></select>
              <Input className="h-9 w-72" value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === 'page' ? 'ページグループ名・商品名（空なら全部）' : 'メーカー・商品名（空なら全部）'} />
              <Button variant="outline" disabled={busy} onClick={download}><Download className="h-4 w-4" />表をダウンロード</Button>
            </div>
          </div>
          <div className="space-y-2">
            <div className="font-medium">2. 「新しい単価」に入れて戻す</div>
            <p className="text-xs text-muted-foreground">変える商品だけ入れます。空のままの行は変わりません。ID の列は消さないでください。</p>
            <div className="flex flex-wrap items-center gap-2">
              <input ref={file} type="file" accept=".csv,.tsv,.txt,text/csv" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) take(await readText(f)) }} />
              <Button variant="outline" onClick={() => { if (file.current) { file.current.value = ''; file.current.click() } }}><Upload className="h-4 w-4" />表（CSV）を選ぶ</Button>
              <textarea aria-label="表を貼り付ける" className="h-9 w-72 resize-none rounded-md border bg-transparent px-3 py-2 text-xs" placeholder="または、見出しごとコピーしてここに貼り付け" value="" onChange={(e) => take(e.target.value)} />
            </div>
            {read && <p>{read.items.length.toLocaleString()}件を読みました{read.blank > 0 && `（新しい単価が空の ${read.blank.toLocaleString()}行は変えません）`}。</p>}
            {read?.errors.slice(0, 5).map((e, i) => <p key={i} className="text-destructive">{e}</p>)}
            {read && read.errors.length > 5 && <p className="text-destructive">ほか {read.errors.length - 5}件</p>}
          </div>
          {read && read.items.length > 0 && read.errors.length === 0 && (
            <>
              <div className="space-y-2">
                <div className="font-medium">3. 切り替える時刻</div>
                <div className="flex flex-wrap items-center gap-2"><span className="w-44">全体</span><WhenPicker value={common} onChange={(w) => { setCommon(w); setChecks(null) }} /></div>
                {groups.length > 1 && (
                  <details open={groups.length <= 6}>
                    <summary className="cursor-pointer text-muted-foreground">特定の分だけ時刻を変える（{groups.length}）</summary>
                    <div className="mt-2 max-h-72 space-y-1.5 overflow-y-auto">
                      {groups.map(([g, n]) => (
                        <div key={g} className="flex flex-wrap items-center gap-2"><span className="w-44 truncate" title={g}>{g}（{n}）</span>
                          {own[g] ? <><WhenPicker value={own[g]} onChange={(w) => { setOwn({ ...own, [g]: w }); setChecks(null) }} /><button className="text-xs underline" onClick={() => { const o = { ...own }; delete o[g]; setOwn(o); setChecks(null) }}>全体と同じに戻す</button></>
                            : <button className="text-xs text-muted-foreground underline" onClick={() => { setOwn({ ...own, [g]: { ...common } }); setChecks(null) }}>時刻を変える</button>}
                        </div>
                      ))}
                    </div>
                  </details>
                )}
              </div>
              <div className="space-y-2">
                <div className="font-medium">4. 確かめて予約</div>
                {!checks && <Button disabled={busy} onClick={check}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}確かめる</Button>}
                {checks && (
                  <>
                    {bad.length > 0 && (
                      <div className="space-y-1 rounded-md border border-destructive/40 bg-destructive/5 p-3"><p className="flex items-center gap-2 font-medium text-destructive"><AlertTriangle className="h-4 w-4" />このままでは予約できない行が {bad.length.toLocaleString()}件あります。表を直して、もう一度入れてください。</p>
                        <ul className="max-h-56 space-y-1 overflow-y-auto text-xs">{bad.slice(0, 100).map((c) => <li key={c.index}>{read.items[c.index].id}　{c.name || read.items[c.index].name}：{c.error}</li>)}</ul></div>
                    )}
                    {warns.length > 0 && (
                      <div className="space-y-1 rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900 dark:bg-amber-950 dark:text-amber-200"><p className="font-medium">確かめてください（{warns.length.toLocaleString()}件）</p>
                        <ul className="max-h-40 space-y-1 overflow-y-auto text-xs">{warns.slice(0, 100).map((c) => <li key={c.index}>{c.place}・{c.name}：{[c.warning, c.replaces != null ? `同じ日時の予約（${yen2(c.replaces)}）を置き換えます` : null].filter(Boolean).join('。')}</li>)}</ul></div>
                    )}
                    {bad.length === 0 && (
                      <div className="flex flex-wrap items-center gap-3">
                        <Button disabled={busy} onClick={reserve}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{checks.length.toLocaleString()}件を予約する</Button>
                        <span className="text-muted-foreground">{[...new Set(checks.map((c) => c.run_at))].slice(0, 4).map((t) => fmtDateTime(t)).join('・')} に切り替わります</span>
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  )
}
