'use client'

import { use, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronRight, EyeOff, Loader2, Plus, Store, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { CustomerPicker } from '@/components/pages/customer-picker'
import { RelatedStores } from '@/components/pages/related-stores'
import { api, Crumbs, EditLink, fmtDateTime, selectClass, StatusBadge, Steps, storeLabel, yen } from '@/components/pages/shared'
import { SHEET_KINDS, type SheetKind } from '@/lib/dp/constants'
import type { CustomerHit, getCompany, storeView } from '@/lib/dp/service'

type Company = Awaited<ReturnType<typeof getCompany>>
type StoreView = Awaited<ReturnType<typeof storeView>>

export default function CompanyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const [c, setC] = useState<Company | null>(null)
  const [adding, setAdding] = useState(false)
  const [newSheet, setNewSheet] = useState(false)
  const [newList, setNewList] = useState('')
  const [viewing, setViewing] = useState<number | null>(null)

  useEffect(() => { api<Company>(`/api/pages/companies/${id}`).then(setC).catch(() => {}) }, [id])

  async function act(body: Record<string, unknown>, ok?: string) {
    try {
      const r = await api<Company>(`/api/pages/companies/${id}`, { method: 'POST', json: body })
      setC(r)
      if (ok) toast.success(ok)
    } catch { /* toast済み */ }
  }

  if (!c) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Crumbs items={[{ href: '/pages', label: '専用ページ' }, { label: c.name }]} />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-bold">{c.name}</h1>
          <Steps current={1} />
        </div>
        {c.note && <p className="text-sm text-muted-foreground">{c.note}</p>}
      </div>

      {/* 注文表 */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">注文表（Bカートの専用ページ）</h2>
          <Button size="sm" onClick={() => setNewSheet(true)} disabled={!c.stores.length}><Plus className="h-3.5 w-3.5" />注文表を作る</Button>
        </div>
        <div className="rounded-lg border bg-background">
          {c.sheets.length === 0 && <p className="p-4 text-sm text-muted-foreground">{c.stores.length ? 'まだありません。「注文表を作る」から始めてください。' : '先に下の「店舗」を追加してください。'}</p>}
          {c.sheets.map((s) => (
            <Link key={s.id} href={`/pages/sheets/${s.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3 last:border-b-0 hover:bg-muted/40">
              <div className="min-w-[200px] flex-1">
                <div className="flex items-center gap-2 font-medium">{s.name}<StatusBadge status={s.status} />{s.hidden && <span className="flex items-center gap-1 text-xs text-muted-foreground"><EyeOff className="h-3 w-3" />非表示</span>}</div>
                <div className="text-xs text-muted-foreground">
                  {SHEET_KINDS[s.kind].label}・商品 {s.line_count}・見せる店舗 {s.store_count}
                  {s.bcart_product_id ? `・Bカート商品 ${s.bcart_product_id}` : ''}・更新 {fmtDateTime(s.updated_at)}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium">修正する<ChevronRight className="h-3 w-3" /></span>
            </Link>
          ))}
        </div>
      </section>

      {/* 店舗 */}
      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold">見せる会員（{c.stores.length}）</h2>
            <p className="text-xs text-muted-foreground">専用ページを見せる容器ナビの会員です。名前を押すと、その会員に見えているページと単価が出ます</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus className="h-3.5 w-3.5" />会員を追加</Button>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2">会員</th><th className="px-3 py-2">会員ID</th><th className="px-3 py-2">区分</th><th className="px-3 py-2">使う価格表</th><th className="w-10" /></tr>
            </thead>
            <tbody>
              {c.stores.map((s) => (
                <tr key={s.customer_id} className="border-b last:border-b-0">
                  <td className="px-3 py-2">
                    <button type="button" className="flex items-center gap-1 text-left hover:underline" title="この店舗に見えているページと単価" onClick={() => setViewing(s.customer_id)}>
                      <Store className="h-3.5 w-3.5 text-muted-foreground" />{storeLabel(s)}
                    </button>
                    {s.pref && <span className="ml-5 text-xs text-muted-foreground">{s.pref}</span>}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{s.customer_id}</td>
                  <td className="px-3 py-2">
                    <select className={selectClass + ' w-24'} value={s.role} onChange={(e) => act({ action: 'update_store', customer_id: s.customer_id, role: e.target.value })}>
                      <option value="store">店舗</option><option value="hq">本部</option>
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    <select className={selectClass + ' w-40'} value={s.price_list_id ?? ''} onChange={(e) => act({ action: 'update_store', customer_id: s.customer_id, price_list_id: e.target.value ? Number(e.target.value) : null }, '価格表を変えました')}>
                      {c.price_lists.map((p) => <option key={p.id} value={p.is_default ? '' : p.id}>{p.name}</option>)}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <Button variant="ghost" size="sm" title="このグループから外す" onClick={() => act({ action: 'remove_store', customer_id: s.customer_id }, '店舗を外しました')}><X className="h-4 w-4" /></Button>
                  </td>
                </tr>
              ))}
              {c.stores.length === 0 && <tr><td colSpan={5} className="p-4 text-sm text-muted-foreground">見せる会員がまだいません</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      <RelatedStores groupId={c.id} shownKey={c.stores.map((x) => x.customer_id).join(',')} onAdd={(cid) => act({ action: 'add_stores', customer_ids: [cid] }, '会員を追加しました')} />

      {/* 価格表 */}
      <section className="space-y-2">
        <h2 className="font-semibold">価格表</h2>
        <p className="text-xs text-muted-foreground">ふだんは「標準」だけで十分です。本部だけ安い・旧価格のままの店舗がある、などのときに価格表を追加して、上の店舗に付けます。</p>
        <div className="flex flex-wrap items-center gap-2">
          {c.price_lists.map((p) => (
            <span key={p.id} className="flex items-center gap-1 rounded-full border bg-background px-3 py-1 text-sm">
              {p.name}{p.is_default && <span className="text-xs text-muted-foreground">（標準）</span>}
              {!p.is_default && (
                <button type="button" title="削除" className="text-muted-foreground hover:text-destructive"
                  onClick={() => act({ action: 'delete_price_list', price_list_id: p.id }, '価格表を削除しました（店舗は標準に戻りました）')}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </span>
          ))}
          <div className="flex gap-1">
            <Input className="h-8 w-36" value={newList} onChange={(e) => setNewList(e.target.value)} placeholder="例: 本部価格" />
            <Button size="sm" variant="outline" disabled={!newList.trim()} onClick={async () => { await act({ action: 'create_price_list', name: newList.trim() }, '価格表を追加しました'); setNewList('') }}>追加</Button>
          </div>
        </div>
      </section>

      <StoreViewDialog companyId={c.id} customerId={viewing} onClose={() => setViewing(null)} />
      <AddStoresDialog open={adding} onOpenChange={setAdding} exclude={c.stores.map((s) => s.customer_id)} groupId={c.id}
        onAddOne={(cid) => act({ action: 'add_stores', customer_ids: [cid] }, '会員を追加しました')}
        onAdd={async (ids) => { await act({ action: 'add_stores', customer_ids: ids }, `${ids.length}件を追加しました`); setAdding(false) }} />
      <NewSheetDialog key={newSheet ? 'open' : 'closed'} open={newSheet} onOpenChange={setNewSheet} company={c}
        onCreated={(sid) => router.push(`/pages/sheets/${sid}`)} />
    </div>
  )
}

function AddStoresDialog({ open, onOpenChange, exclude, groupId, onAdd, onAddOne }: {
  open: boolean; onOpenChange: (v: boolean) => void; exclude: number[]; groupId: number
  onAdd: (ids: number[]) => Promise<void>; onAddOne: (id: number) => Promise<void>
}) {
  const [sel, setSel] = useState<CustomerHit[]>([])
  const [others, setOthers] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(v) => { onOpenChange(v); if (!v) { setSel([]); setOthers(false) } }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>会員を追加</DialogTitle><DialogDescription>この専用ページの会社の会員から選びます。「追加」を押すと、すぐ追加されます。</DialogDescription></DialogHeader>
        {open && <RelatedStores groupId={groupId} shownKey={exclude.join(',')} onAdd={onAddOne} heading={false} />}
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} />
          ほかの会社の会員も探す（本部と加盟店で会社が分かれているときなど）
        </label>
        {others && <CustomerPicker selected={sel} onChange={setSel} exclude={exclude} />}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>閉じる</Button>
          {others && <Button disabled={!sel.length} onClick={async () => { await onAdd(sel.map((s) => s.id)); setSel([]) }}>{sel.length}件を追加</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function NewSheetDialog({ open, onOpenChange, company, onCreated }: { open: boolean; onOpenChange: (v: boolean) => void; company: Company; onCreated: (id: number) => void }) {
  const [name, setName] = useState(`${company.name}　様`)
  const [kind, setKind] = useState<SheetKind>('page')
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      const s = await api<{ id: number }>(`/api/pages/companies/${company.id}`, { method: 'POST', json: { action: 'create_sheet', name, kind } })
      onOpenChange(false)
      onCreated(s.id)
    } catch { /* toast済み */ } finally { setSaving(false) }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>注文表を作る</DialogTitle>
          <DialogDescription>下書きで作ります。Bカートにはまだ出ません。見せる店舗は最初は全店舗で、あとから変えられます。</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <label className="text-sm font-medium">ページ名（Bカートでお客様に見える名前）</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label className="text-sm font-medium">種類</label>
            {(Object.keys(SHEET_KINDS) as SheetKind[]).map((k) => (
              <label key={k} className="flex items-center gap-2 text-sm">
                <input type="radio" checked={kind === k} onChange={() => setKind(k)} />
                {SHEET_KINDS[k].label}<span className="text-xs text-muted-foreground">{SHEET_KINDS[k].note}</span>
              </label>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>やめる</Button>
          <Button onClick={save} disabled={!name.trim() || saving}>{saving && <Loader2 className="h-4 w-4 animate-spin" />}作る</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function StoreViewDialog({ companyId, customerId, onClose }: { companyId: number; customerId: number | null; onClose: () => void }) {
  const [v, setV] = useState<StoreView | null>(null)
  useEffect(() => {
    if (customerId == null) return
    let alive = true
    api<StoreView>(`/api/pages/companies/${companyId}/stores/${customerId}`).then((r) => { if (alive) setV(r) }).catch(() => {})
    return () => { alive = false; setV(null) }
  }, [companyId, customerId])
  return (
    <Dialog open={customerId != null} onOpenChange={(o) => { if (!o) onClose() }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{v ? storeLabel(v.store) : '読み込み中'}</DialogTitle>
          <DialogDescription>{v ? `会員 ${v.store.customer_id}・価格表「${v.store.price_list}」・見えているページ ${v.sheets.length}` : ''}</DialogDescription>
        </DialogHeader>
        {!v && <div className="flex justify-center p-6"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {v && v.sheets.length === 0 && <p className="text-sm text-muted-foreground">この店舗に見せているページはありません。</p>}
        {v?.sheets.map((sh) => (
          <div key={sh.sheet_id} className="space-y-1">
            <div className="flex items-center gap-2">
              <Link href={`/pages/sheets/${sh.sheet_id}`} className="font-medium hover:underline">{sh.name}</Link>
              <StatusBadge status={sh.status} />
              {sh.hidden && <span className="text-xs text-muted-foreground">非表示</span>}
              <EditLink href={`/pages/sheets/${sh.sheet_id}`} className="ml-auto" />
            </div>
            <table className="w-full text-sm">
              <tbody>
                {sh.lines.map((l) => (
                  <tr key={l.line_id} className="border-b last:border-b-0">
                    <td className="py-1 pr-2">{l.name}</td>
                    <td className="w-16 py-1 text-right text-xs text-muted-foreground">入数 {l.quantity}</td>
                    <td className="w-32 py-1 text-right">
                      <span className={l.special ? 'font-medium text-primary' : ''}>{yen(l.unit_price)}</span>
                      {l.special && <span className="block text-xs text-muted-foreground">特別価格（標準 {yen(l.base_price)}）</span>}
                    </td>
                  </tr>
                ))}
                {sh.lines.length === 0 && <tr><td className="py-1 text-xs text-muted-foreground">商品なし</td></tr>}
              </tbody>
            </table>
          </div>
        ))}
        {v && v.other_sheets.length > 0 && (
          <p className="text-xs text-muted-foreground">この企業のほかのページ（この店舗には見せていない）: {v.other_sheets.map((o) => o.name).join('、')}</p>
        )}
      </DialogContent>
    </Dialog>
  )
}
