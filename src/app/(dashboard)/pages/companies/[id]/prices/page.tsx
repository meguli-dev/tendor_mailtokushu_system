'use client'

import { use, useEffect, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ChevronRight, Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, Crumbs, useGroupCrumbs, PRICE_STEPS, selectClass, StatusBadge, Steps, storeLabel, useMe, yen } from '@/components/pages/shared'
import { ReserveButton, yen2 } from '@/components/prices/parts'
import { fmtDateTime } from '@/components/common/utils'
import { checkPrice } from '@/lib/dp/pricing'
import type { listReservations } from '@/lib/dp/reserve'
import type { PriceCell, PriceTable } from '@/lib/dp/price-table'
import { cn } from '@/lib/utils'

export default function PricesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const groupCrumbs = useGroupCrumbs(id)
  const [t, setT] = useState<PriceTable | null>(null)
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [deleting, setDeleting] = useState<number | null>(null)

  const me = useMe()
  const [reserved, setReserved] = useState<Awaited<ReturnType<typeof listReservations>>['rows']>([])

  const load = () => api<PriceTable>(`/api/pages/companies/${id}/prices`).then(setT).catch(() => {})
  const loadReserved = () => api<Awaited<ReturnType<typeof listReservations>>>(`/api/pages/prices/reservations?company_id=${id}`, { silent: true }).then((r) => setReserved(r.rows)).catch(() => {})
  useEffect(() => { load(); loadReserved() }, [id])   // eslint-disable-line react-hooks/exhaustive-deps

  /** 価格グループの追加・削除・会員への割り当て（ページグループの操作）。終わったら読み直す */
  async function act(body: Record<string, unknown>, ok?: string) {
    try {
      await api(`/api/pages/companies/${id}`, { method: 'POST', json: body })
      await load()
      if (ok) toast.success(ok)
    } catch { /* toast済み */ }
  }
  async function setPrice(key: string, priceListId: number, v: number | null) {
    try { setT(await api<PriceTable>(`/api/pages/companies/${id}/prices`, { method: 'POST', json: { key, price_list_id: priceListId, unit_price: v } })) } catch { /* toast済み */ }
  }

  if (!t) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>

  const def = t.price_lists.find((p) => p.is_default)!
  const others = t.price_lists.filter((p) => !p.is_default)
  const lists = [def, ...others]
  const changed = t.sheets.filter((s) => s.status !== 'applied')
  const step = changed.length ? 4 : t.missing || t.mixed ? 2 : others.length && !t.stores.some((s) => s.price_list_id) ? 3 : 2

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Crumbs items={[...groupCrumbs, { href: `/pages/companies/${t.id}`, label: t.name }, { label: '価格グループ' }]} />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-bold">価格グループ</h1>
          <Steps current={step} steps={PRICE_STEPS} />
        </div>
        <p className="text-sm text-muted-foreground">料金はここで決めます。商品は専用ページに追加すると、ここに並びます。</p>
      </div>

      {/* 1. 価格グループ */}
      <section className="space-y-2">
        <h2 className="font-semibold">1. 価格グループ</h2>
        <p className="text-xs text-muted-foreground">ふだんは「{def.name}」だけで足ります。会員によって料金を変えるときに、価格グループを追加します。</p>
        <div className="flex flex-wrap items-center gap-2">
          {lists.map((p) => (
            <span key={p.id} className="flex items-center gap-1 rounded-full border bg-background px-3 py-1 text-sm">
              {p.name}
              {!p.is_default && (deleting === p.id
                ? <>
                    <span className="ml-1 text-xs text-muted-foreground">削除しますか？</span>
                    <button type="button" className="text-xs font-medium text-destructive" onClick={async () => { setDeleting(null); await act({ action: 'delete_price_list', price_list_id: p.id }, '価格グループを削除しました（使っていた会員は標準に戻りました）') }}>削除する</button>
                    <button type="button" className="text-xs text-muted-foreground" onClick={() => setDeleting(null)}>やめる</button>
                  </>
                : <button type="button" title="削除" className="text-muted-foreground hover:text-destructive" onClick={() => setDeleting(p.id)}><Trash2 className="h-3.5 w-3.5" /></button>)}
            </span>
          ))}
          {adding ? (
            <form className="flex gap-1" onSubmit={async (e) => { e.preventDefault(); if (!newName.trim()) return; await act({ action: 'create_price_list', name: newName.trim() }, `「${newName.trim()}」を追加しました。下の表に列が増えたので、料金を入れてください`); setNewName(''); setAdding(false) }}>
              <Input autoFocus className="h-8 w-40" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例: 本部価格" />
              <Button size="sm" type="submit" disabled={!newName.trim()}>追加</Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => { setAdding(false); setNewName('') }}>やめる</Button>
            </form>
          ) : <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" />価格グループを追加</Button>}
        </div>
      </section>

      {/* 2. 料金 */}
      <section className="space-y-2">
        <h2 className="font-semibold">2. 料金（{t.rows.length}商品）</h2>
        <p className="text-xs text-muted-foreground">
          単価は1個（1枚）あたり・税抜。入れるとすぐ保存され、その商品を載せているページすべてに効きます。「予約」を使うと、決めた時刻に容器ナビの価格が自動で切り替わります（反映は要りません）。税込に1円未満の端数が出ない料金にします（単価 × 入数が10円単位。食品など8%の商品は50円単位）。
          {others.length > 0 && `「${others.map((o) => o.name).join('・')}」が空欄の商品は、標準の料金になります。`}
        </p>
        {t.missing > 0 && <p className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"><AlertTriangle className="h-4 w-4" />料金が入っていない商品が{t.missing}件あります。</p>}
        {t.mixed > 0 && <p className="flex items-center gap-2 rounded-md border bg-muted/40 p-2 text-sm text-muted-foreground"><AlertTriangle className="h-4 w-4 shrink-0" />ページによって料金が違う商品が{t.mixed}件あります。卸価格のページなど、わざと変えているならそのままで構いません（いまの料金のままBカートに出ます）。</p>}
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">商品</th>
                <th className="px-2 py-2 text-right">入数</th>
                {lists.map((p) => <th key={p.id} className="px-2 py-2 text-right">{p.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {t.rows.map((r) => (
                <tr key={r.key} className="border-b align-top last:border-b-0">
                  <td className="px-3 py-1.5">
                    <div>{r.name}</div>
                    <div className="text-xs text-muted-foreground">{r.maker_code}{t.sheets.length > 1 && `${r.maker_code ? '・' : ''}${r.sheets.map((s) => s.name).join('、')}`}</div>
                  </td>
                  <td className="px-2 py-1.5 text-right">{r.quantity}</td>
                  {lists.map((p) => {
                    const c = r.cells[String(p.id)]
                    return (
                      <td key={p.id} className="px-2 py-1.5 text-right">
                        {c.mixed
                          ? <Mixed key={`${p.id}-m`} cell={c} onSave={(v) => setPrice(r.key, p.id, v)} />
                          : <PriceCellInput value={c.price} isDefault={p.is_default} quantity={r.quantity} taxTypeId={r.tax_type_id} onSave={(v) => setPrice(r.key, p.id, v)} />}
                        <div className="mt-1 space-y-0.5">
                          {reserved.filter((x) => x.item_key === r.key && x.price_list_id === p.id).map((x) => <div key={x.id} className="text-xs text-primary">{fmtDateTime(x.run_at)} から {yen2(x.unit_price)}</div>)}
                          {me?.role === 'admin' && <ReserveButton target={{ kind: 'page', company_id: t.id, key: r.key, price_list_id: p.id }} title={r.name} sub={`${t.name}・${p.name}`} current={c.price} quantity={r.quantity} taxTypeId={r.tax_type_id} onDone={loadReserved} />}
                        </div>
                      </td>
                    )
                  })}
                </tr>
              ))}
              {t.rows.length === 0 && <tr><td colSpan={2 + lists.length} className="p-4 text-sm text-muted-foreground">まだ商品がありません。専用ページに商品を追加すると、ここに並びます。</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {/* 3. 割り当て */}
      <section className="space-y-2">
        <h2 className="font-semibold">3. 会員に割り当て</h2>
        <p className="text-xs text-muted-foreground">会員ごとに、どの価格グループの料金で見せるかを選びます。</p>
        <div className="rounded-lg border bg-background">
          {t.stores.map((s) => (
            <div key={s.customer_id} className="flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm last:border-b-0">
              <div className="min-w-[200px] flex-1">{storeLabel(s)}<span className="ml-2 text-xs text-muted-foreground">会員 {s.customer_id}{s.pref ? `・${s.pref}` : ''}</span></div>
              <select className={selectClass + ' w-44'} value={s.price_list_id ?? ''} disabled={others.length === 0}
                onChange={(e) => act({ action: 'update_store', customer_id: s.customer_id, price_list_id: e.target.value ? Number(e.target.value) : null }, '価格グループを変えました')}>
                {lists.map((p) => <option key={p.id} value={p.is_default ? '' : p.id}>{p.name}</option>)}
              </select>
            </div>
          ))}
          {t.stores.length === 0 && <p className="p-4 text-sm text-muted-foreground">会員がまだいません。<Link href={`/pages/companies/${t.id}`} className="text-primary hover:underline">ページグループの画面</Link>で会員を追加してください。</p>}
        </div>
      </section>

      {/* 4. 反映 */}
      <section className="space-y-2">
        <h2 className="font-semibold">4. 専用ページに反映</h2>
        <p className="text-xs text-muted-foreground">料金や割り当てを変えたページは「未反映の変更あり」になります。ページを開いて、確定 → Bカートに反映 をしてください。それまでBカートの料金は変わりません。</p>
        <div className="rounded-lg border bg-background">
          {t.sheets.map((s) => (
            <Link key={s.id} href={`/pages/sheets/${s.id}`} className={cn('flex flex-wrap items-center gap-3 border-b px-4 py-2 text-sm last:border-b-0 hover:bg-muted/40', s.status === 'applied' && 'text-muted-foreground')}>
              <span className="min-w-[200px] flex-1">{s.name}</span>
              <StatusBadge status={s.status} />
              {s.status !== 'applied' && <span className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium text-foreground">開いて反映する<ChevronRight className="h-3 w-3" /></span>}
            </Link>
          ))}
          {t.sheets.length === 0 && <p className="p-4 text-sm text-muted-foreground">専用ページがまだありません。</p>}
        </div>
      </section>
    </div>
  )
}

/** ページによって料金が違う商品。わざと変えていることがある（卸価格のページなど）ので、そろえるのは押したときだけ */
function Mixed({ cell, onSave }: { cell: PriceCell; onSave: (v: number) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="ml-auto w-56 space-y-0.5 text-left text-xs text-muted-foreground">
      {cell.mixed!.map((m, i) => <div key={i} className="flex justify-between gap-2"><span className="truncate">{m.sheet_name}</span><span className="shrink-0 text-foreground">{m.price == null ? '未登録' : yen(m.price)}</span></div>)}
      <div className="pt-1 text-right">
        {open
          ? <span className="inline-flex items-center gap-1"><PriceInput value={undefined} placeholder="そろえる料金" warn onSave={(v) => { if (v != null) onSave(v) }} /><button type="button" onClick={() => setOpen(false)}>やめる</button></span>
          : <button type="button" className="underline decoration-dotted hover:text-foreground" onClick={() => setOpen(true)}>全ページ同じ料金にそろえる</button>}
      </div>
    </div>
  )
}

/** 料金の入力欄。下に販売価格（税抜・税込）を出す。決まりに合わない料金は保存せず、近い料金の候補を出す。前からある料金はそのまま */
function PriceCellInput({ value, isDefault, quantity, taxTypeId, onSave }: { value: number | null; isDefault: boolean; quantity: number; taxTypeId: number; onSave: (v: number | null) => void }) {
  const [rejected, setRejected] = useState<number | null>(null)
  const shown = rejected ?? value
  const c = shown != null ? checkPrice(shown, quantity, taxTypeId) : null
  return (
    <>
      <PriceInput key={`${value ?? ''}-${rejected ?? ''}`} value={shown ?? undefined} warn={(isDefault && value == null) || rejected != null}
        placeholder={isDefault ? '必須' : '標準と同じ'}
        onSave={(v) => {
          if (isDefault && v == null) { toast.error('標準の料金は空にできません'); return }
          if (v != null && v !== value && !checkPrice(v, quantity, taxTypeId).ok) { setRejected(v); return }
          setRejected(null)
          if (v !== value) onSave(v)
        }} />
      {c && rejected == null && (quantity > 1 || !c.ok) && (
        <div className="mt-0.5 text-xs text-muted-foreground">{quantity > 1 ? `${quantity}入 ${yen(c.pack_ex)}・` : ''}税込 {yen(c.pack_in)}</div>
      )}
      {c && rejected != null && (
        <div className="ml-auto mt-0.5 w-56 space-y-0.5 text-right text-xs text-amber-800 dark:text-amber-300">
          <div>まだ保存していません。税込が {yen(c.pack_in)} になり、端数が出ます（税抜の販売価格は{c.step}円単位）</div>
          {c.candidates.map((k) => (
            <button key={k.unit_price} type="button" className="block w-full underline decoration-dotted hover:text-foreground" onClick={() => { setRejected(null); onSave(k.unit_price) }}>
              {yen(k.unit_price)} にする（税込 {yen(k.pack_in)}）
            </button>
          ))}
          <button type="button" className="block w-full text-muted-foreground hover:text-foreground" onClick={() => setRejected(null)}>やめる（{value != null ? yen(value) : '空欄'} に戻す）</button>
        </div>
      )}
    </>
  )
}

function PriceInput({ value, placeholder, warn, onSave }: { value: number | undefined; placeholder: string; warn?: boolean; onSave: (v: number | null) => void }) {
  const [v, setV] = useState(value != null ? String(value) : '')   // 値が変わったら key で作り直す
  function commit() {
    const t = v.trim().replace(/[,，円]/g, '').normalize('NFKC')
    const next = t === '' ? null : Number(t)
    if (next != null && (!Number.isFinite(next) || next < 0)) { toast.error('単価は数字で入れてください'); setV(value != null ? String(value) : ''); return }
    if ((next ?? null) === (value ?? null)) return
    onSave(next)
  }
  return (
    <input inputMode="decimal" className={cn('h-8 w-28 rounded-md border bg-transparent px-2 text-right text-sm', warn && 'border-amber-400')} value={v} placeholder={placeholder}
      onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
  )
}
