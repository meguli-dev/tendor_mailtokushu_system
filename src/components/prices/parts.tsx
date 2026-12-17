'use client'

import { useState } from 'react'
import { CalendarClock, History, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { addDays, api, fmtDateTime, selectClass, todayJst } from '@/components/common/utils'
import { checkPrice } from '@/lib/dp/pricing'
import type { costTimeline } from '@/lib/dp/cost-prices'
import type { priceTimeline, PriceVia } from '@/lib/dp/price-history'
import type { ReserveCheck, ReserveInput, ReserveTarget, ReserveWhen } from '@/lib/dp/reserve-types'
import { cn } from '@/lib/utils'

export const yen2 = (n: number | null | undefined) => (n == null ? '—' : `${Number(n).toLocaleString('ja-JP', { maximumFractionDigits: 2 })}円`)
/** 販売価格（税抜）＝ 単価 × 入数 */
export const sellOf = (unit: number | null | undefined, quantity: number | null | undefined) => (unit == null ? null : Math.round(Number(unit) * (quantity ?? 1) * 100) / 100)
export const VIA_LABEL: Record<PriceVia, string> = { start: '記録を始めた日の価格', new: '初回登録', bcart: '容器ナビの管理画面', screen: '業務ポータル', mcp: 'Claude', gpt: 'GPT', system: '自動', reserve: '予約' }

export const defaultWhen = (): ReserveWhen => ({ date: addDays(todayJst(), 1), hour: 10 })
export function WhenPicker({ value, onChange, disabled }: { value: ReserveWhen; onChange: (w: ReserveWhen) => void; disabled?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2">
      <Input type="date" aria-label="切り替える日" className="h-9 w-40" min={todayJst()} value={value.date} disabled={disabled} onChange={(e) => onChange({ ...value, date: e.target.value })} />
      <select aria-label="切り替える時刻" className={cn(selectClass, 'w-24')} value={value.hour} disabled={disabled} onChange={(e) => onChange({ ...value, hour: Number(e.target.value) })}>
        {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{h}時</option>)}
      </select>
    </span>
  )
}

export const parsePrice = (s: string): number | null => {
  const t = s.normalize('NFKC').replace(/[,円\s]/g, '')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) && n > 0 ? n : NaN
}

/** 入れた単価の販売価格と、決まりに合わないときの近い候補 */
export function PriceHint({ price, quantity, taxTypeId, onPick }: { price: number | null; quantity: number; taxTypeId: number; onPick: (v: number) => void }) {
  if (price == null || Number.isNaN(price)) return null
  const c = checkPrice(price, quantity, taxTypeId)
  if (c.ok) return <p className="text-xs text-muted-foreground">販売価格 {yen2(c.pack_ex)}（税込 {yen2(c.pack_in)}）</p>
  return (
    <div className="text-xs text-amber-800 dark:text-amber-300">
      税込が {yen2(c.pack_in)} になり、端数が出ます（税抜の販売価格は{c.step}円単位）。
      {c.candidates.map((k) => <button key={k.unit_price} type="button" className="ml-2 underline" onClick={() => onPick(k.unit_price)}>{yen2(k.unit_price)} にする</button>)}
    </div>
  )
}

/** 1商品の価格を、日時を決めて変える（通常セット・卸価格は「今すぐ」も選べる） */
export function ReserveDialog({ target, title, sub, current, quantity, taxTypeId, canNow, onClose, onDone }: {
  target: ReserveTarget; title: string; sub?: string; current: number | null; quantity: number | null; taxTypeId?: number | null; canNow?: boolean
  onClose: () => void; onDone: () => void
}) {
  const [price, setPrice] = useState('')
  const [mode, setMode] = useState<'now' | 'later'>('later')
  const [when, setWhen] = useState(defaultWhen)
  const [busy, setBusy] = useState(false)
  const [warn, setWarn] = useState<string | null>(null)
  const cost = target.kind === 'cost'
  const p = parsePrice(price)
  const bad = p == null || Number.isNaN(p) || (!cost && !checkPrice(p, quantity ?? 1, taxTypeId).ok)

  async function save() {
    if (bad) return
    const item: ReserveInput = { target, unit_price: p!, when }
    setBusy(true)
    try {
      if (!warn) {
        // 打ち間違いを防ぐため、大きく変わるときと、同じ日時の予約があるときは、1度止めて見せる
        const { checks: [c] } = await api<{ checks: ReserveCheck[] }>('/api/pages/prices/reservations', { method: 'POST', json: { action: 'check', items: [item] } })
        if (mode === 'later' && !c.ok) { toast.error(c.error ?? '予約できません'); return }
        const w = [c.ok ? c.warning : null, mode === 'later' && c.replaces != null ? `同じ日時に ${yen2(c.replaces)} の予約があります。置き換えます` : null].filter(Boolean).join('。')
        if (w) { setWarn(w); return }
      }
      if (mode === 'now') {
        await api('/api/pages/prices/reservations', { method: 'POST', json: { action: 'now', items: [{ target, unit_price: p }] } })
        toast.success(cost ? '卸価格を変えました' : '価格を変えました。容器ナビにも出ています')
      } else {
        await api('/api/pages/prices/reservations', { method: 'POST', json: { action: 'create', items: [item] } })
        toast.success(`${Number(when.date.slice(5, 7))}/${Number(when.date.slice(8))} ${when.hour}時 に ${yen2(p)} になります`)
      }
      onDone(); onClose()
    } catch { /* toast済み */ } finally { setBusy(false) }
  }

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{canNow ? '価格を変える' : '価格を予約する'}</DialogTitle>
          <DialogDescription>{title}{sub ? `（${sub}）` : ''}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-end gap-3">
            <div><div className="text-xs text-muted-foreground">いまの単価（税抜）</div><div className="h-9 pt-1.5 font-medium">{yen2(current)}</div></div>
            <span className="pb-2 text-muted-foreground">→</span>
            <label className="space-y-1"><span className="block text-xs text-muted-foreground">新しい単価（税抜）</span>
              <Input autoFocus inputMode="decimal" className="h-9 w-32 text-right" value={price} onChange={(e) => { setPrice(e.target.value); setWarn(null) }} />
            </label>
            {quantity != null && quantity > 1 && <span className="pb-2 text-xs text-muted-foreground">入数 {quantity.toLocaleString()}</span>}
          </div>
          {!cost && <PriceHint price={p} quantity={quantity ?? 1} taxTypeId={taxTypeId ?? 1} onPick={(v) => { setPrice(String(v)); setWarn(null) }} />}
          <div className="space-y-2">
            <div className="text-xs text-muted-foreground">いつ変えますか</div>
            {canNow && <label className="flex cursor-pointer items-center gap-2"><input type="radio" checked={mode === 'now'} onChange={() => { setMode('now'); setWarn(null) }} />今すぐ</label>}
            <label className="flex flex-wrap items-center gap-2">
              {canNow && <input type="radio" aria-label="日時を決める" checked={mode === 'later'} onChange={() => { setMode('later'); setWarn(null) }} />}
              <WhenPicker value={when} onChange={(w) => { setWhen(w); setMode('later'); setWarn(null) }} /><span>から</span>
            </label>
          </div>
          {warn && <p className="rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">{warn}。よければ、もう一度押してください。</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>やめる</Button>
          <Button disabled={busy || bad} onClick={save}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{mode === 'now' ? '今すぐ変える' : '予約する'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function ReserveButton({ label, ...props }: Omit<Parameters<typeof ReserveDialog>[0], 'onClose'> & { label?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-md border bg-background px-2 py-1 text-xs hover:bg-muted" onClick={() => setOpen(true)}>
        <CalendarClock className="h-3.5 w-3.5" />{label ?? (props.canNow ? '価格を変える' : '予約')}
      </button>
      {open && <ReserveDialog {...props} onClose={() => setOpen(false)} />}
    </>
  )
}

type Period = { key: number; from: string | null; to: string | null; price: number | null; quantity: number | null; by: string; members: Array<{ customer_id: number; name: string; unit_price: number }> }
/** いつ・いくらだったか。押すと、その商品の価格の移り変わりを出す */
export function PriceHistoryButton({ setId, costId, label }: { setId?: number; costId?: number; label?: string }) {
  const [open, setOpen] = useState(false)
  const [d, setD] = useState<{ name: string; periods: Period[] } | null>(null)
  async function show() {
    setOpen(true); setD(null)
    try {
      if (costId) {
        const r = await api<Awaited<ReturnType<typeof costTimeline>>>(`/api/pages/prices/timeline?cost_id=${costId}`)
        setD({ name: r.name, periods: r.periods.map((p) => ({ key: p.id, from: p.from, to: p.to, price: p.unit_price, quantity: null, by: [p.by, p.source].filter(Boolean).join('・'), members: [] })) })
      } else {
        const r = await api<Awaited<ReturnType<typeof priceTimeline>>>(`/api/pages/prices/timeline?set_id=${setId}`)
        setD({ name: r.name, periods: r.periods.map((p) => ({ key: p.id, from: p.from, to: p.to, price: p.unit_price, quantity: p.quantity, by: [VIA_LABEL[p.via], p.member].filter(Boolean).join('・'), members: p.members })) })
      }
    } catch { setOpen(false) }
  }
  return (
    <>
      <button type="button" className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground" onClick={show}><History className="h-3.5 w-3.5" />{label ?? '履歴'}</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>いつ・いくらだったか</DialogTitle>
            <DialogDescription>{d?.name ?? ''}</DialogDescription>
          </DialogHeader>
          {!d && <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
          {d?.periods.length === 0 && <p className="text-sm text-muted-foreground">まだ記録がありません。記録は、毎朝の読み込みのあとに始まります。</p>}
          <ul className="space-y-2">
            {d?.periods.map((p, i) => (
              <li key={p.key} className={cn('rounded-md border px-3 py-2 text-sm', i === 0 && 'border-primary/50 bg-primary/5')}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                  <span className="font-medium">{costId ? yen2(p.price) : yen2(sellOf(p.price, p.quantity))}{!costId && <span className="ml-2 text-xs font-normal text-muted-foreground">単価 {yen2(p.price)} × {p.quantity?.toLocaleString() ?? 1}</span>}</span>
                  {i === 0 && <span className="text-xs text-primary">いまの価格</span>}
                </div>
                <div className="text-xs text-muted-foreground">{p.from ? fmtDateTime(p.from) : '（記録の前）'} 〜 {p.to ? fmtDateTime(p.to) : ''}{p.by && `　${p.by}`}</div>
                {p.members.length > 0 && (
                  <details className="mt-1 text-xs"><summary className="cursor-pointer text-muted-foreground">会員ごとの価格 {p.members.length}件</summary>
                    <ul className="mt-1 space-y-0.5">{p.members.map((m) => <li key={m.customer_id}>{m.name}（{m.customer_id}） {yen2(sellOf(m.unit_price, p.quantity))}（単価 {yen2(m.unit_price)}）</li>)}</ul>
                  </details>
                )}
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </>
  )
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return <p className="text-xs text-muted-foreground">{total.toLocaleString()}件</p>
  return (
    <div className="flex items-center justify-between text-xs text-muted-foreground">
      <span>{total.toLocaleString()}件のうち {(page * size + 1).toLocaleString()}〜{Math.min(total, (page + 1) * size).toLocaleString()}</span>
      <span className="flex gap-2">
        <Button size="sm" variant="outline" disabled={page === 0} onClick={() => onPage(page - 1)}>前へ</Button>
        <Button size="sm" variant="outline" disabled={(page + 1) * size >= total} onClick={() => onPage(page + 1)}>次へ</Button>
      </span>
    </div>
  )
}
