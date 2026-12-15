'use client'

import { useCallback, useEffect, useState } from 'react'
import { Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { api, useMe, yen } from '@/components/pages/shared'
import type { listMakers, Maker } from '@/lib/dp/makers'

type Data = Awaited<ReturnType<typeof listMakers>>
interface Form { id: string | null; name: string; buy_route: string; unit: string; freight_fee: string; motobarai: string; qty_rule: string; region_rule: string; note: string; costs: number; products: number; rules: Maker['rules'] }
const emptyForm: Form = { id: null, name: '', buy_route: '', unit: 'ケース', freight_fee: '', motobarai: '', qty_rule: '', region_rule: '', note: '', costs: 0, products: 0, rules: [] }
const toForm = (m: Maker): Form => ({
  id: m.id, name: m.name, buy_route: m.buy_route ?? '', unit: m.unit ?? '', freight_fee: m.freight_fee == null ? '' : String(m.freight_fee),
  motobarai: m.motobarai ?? '', qty_rule: m.qty_rule ?? '', region_rule: m.region_rule ?? '', note: m.note ?? '', costs: m.costs, products: m.products, rules: m.rules,
})

/** メーカーの管理。通常商品の登録で選ぶメーカーは、ここにあるものだけ */
export default function MakersPage() {
  const me = useMe()
  const [data, setData] = useState<Data | null>(null)
  const [form, setForm] = useState<Form | null>(null)
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const load = useCallback(() => api<Data>('/api/pages/makers').then(setData).catch(() => {}), [])
  useEffect(() => { load() }, [load])
  const open = (f: Form) => { setConfirmDelete(false); setForm(f) }
  const set = (patch: Partial<Form>) => setForm((f) => (f ? { ...f, ...patch } : f))

  async function save() {
    if (!form) return
    const fee = form.freight_fee.trim() === '' ? null : Number(form.freight_fee)
    if (fee != null && (Number.isNaN(fee) || fee < 0)) { toast.error('運賃は数字で入れてください'); return }
    setBusy('save')
    try {
      const json = { name: form.name, buy_route: form.buy_route, unit: form.unit, freight_fee: fee, motobarai: form.motobarai, qty_rule: form.qty_rule, region_rule: form.region_rule, note: form.note }
      await api(form.id ? `/api/pages/makers/${form.id}` : '/api/pages/makers', { method: form.id ? 'PATCH' : 'POST', json })
      toast.success(form.id ? 'メーカーを変更しました' : 'メーカーを追加しました')
      setForm(null)
      await load()
    } catch { /* api が知らせる */ } finally { setBusy(null) }
  }
  async function remove() {
    if (!form?.id) return
    setBusy('delete')
    try {
      await api(`/api/pages/makers/${form.id}`, { method: 'DELETE' })
      toast.success('メーカーを削除しました')
      setForm(null)
      await load()
    } catch { /* api が知らせる */ } finally { setBusy(null) }
  }
  const used = !!form && (form.costs > 0 || form.products > 0)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">メーカー</h1>
          <p className="text-sm text-muted-foreground">取引のあるメーカーの一覧です。通常商品を登録するときは、ここにあるメーカーから選びます。</p>
        </div>
        <Button onClick={() => open(emptyForm)}><Plus className="h-4 w-4" />メーカーを追加</Button>
      </div>

      {data && data.missing.length > 0 && (
        <section className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold">まだこの一覧に追加していないメーカー（{data.missing.length}）</h2>
          <p className="text-xs text-muted-foreground">容器ナビの通常商品では使われているメーカー名です。この一覧は原価マスタの36社から作ったので、入っていないものがあります。押すと、その名前で追加の画面が開きます。</p>
          <div className="flex flex-wrap gap-2">
            {data.missing.map((m) => (
              <Button key={m.name} variant="outline" size="sm" className="bg-background" onClick={() => open({ ...emptyForm, name: m.name })}>
                <Plus className="h-3.5 w-3.5" />{m.name}<span className="text-xs text-muted-foreground">{m.products}商品</span>
              </Button>
            ))}
          </div>
        </section>
      )}

      <div className="overflow-x-auto rounded-lg border bg-background">
        {!data && <div className="flex justify-center p-8"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
        {data && (
          <table className="w-full text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 text-left font-medium">メーカー</th>
                <th className="px-3 py-2 text-left font-medium">仕入れ先</th>
                <th className="px-3 py-2 text-left font-medium">運賃</th>
                <th className="px-3 py-2 text-right font-medium">通常商品</th>
                <th className="px-3 py-2 text-right font-medium">原価マスタ</th>
                <th className="w-12 px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.makers.map((m) => (
                <tr key={m.id} className="cursor-pointer border-b last:border-b-0 hover:bg-muted/40" onClick={() => open(toForm(m))}>
                  <td className="px-4 py-2 font-medium">{m.name}{m.note && <div className="max-w-md truncate text-xs font-normal text-muted-foreground">{m.note}</div>}</td>
                  <td className="px-3 py-2">{m.buy_route || '—'}</td>
                  <td className="px-3 py-2 text-xs">
                    <div className="text-sm">{m.freight_fee == null ? '—' : `${yen(m.freight_fee)}${m.unit ? ` / ${m.unit}` : ''}`}</div>
                    {m.qty_rule && <div className="text-muted-foreground">数量: {m.qty_rule}</div>}
                    {m.motobarai && m.motobarai !== '記載なし' && <div className="text-muted-foreground">元払い: {m.motobarai}</div>}
                    {m.region_rule && <div className="text-muted-foreground">地域: {m.region_rule}</div>}
                    {m.rules.length > 0 && <div className="text-muted-foreground">ほか {m.rules.length}件</div>}
                  </td>
                  <td className="px-3 py-2 text-right">{m.products ? m.products.toLocaleString() : '—'}</td>
                  <td className="px-3 py-2 text-right">{m.costs ? m.costs.toLocaleString() : '—'}</td>
                  <td className="px-3 py-2 text-right"><Pencil className="inline h-4 w-4 text-muted-foreground" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {data && <p className="text-xs text-muted-foreground">{data.makers.length}社・通常商品の数は、容器ナビの通常セットの仕入先コードにあるメーカー名で数えています</p>}

      <Dialog open={!!form} onOpenChange={(o) => { if (!o) setForm(null) }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{form?.id ? 'メーカーを変更' : 'メーカーを追加'}</DialogTitle></DialogHeader>
          {form && (
            <div className="space-y-3">
              <div className="space-y-1">
                <Label>メーカー名</Label>
                <Input value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="例: シーピー化成" />
                {form.id && form.products > 0 && <p className="text-xs text-amber-700">名前を変えても、容器ナビにすでにある通常商品の表記は変わりません。</p>}
              </div>
              <div className="space-y-1">
                <Label>仕入れ先</Label>
                <Input value={form.buy_route} onChange={(e) => set({ buy_route: e.target.value })} placeholder="例: メーカー直、アロン・トレーディング" />
              </div>
              <div className="space-y-3 rounded-md border bg-muted/30 p-3">
                <div className="text-sm font-medium">運賃</div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>基本の運賃（円）</Label>
                    <Input inputMode="numeric" value={form.freight_fee} onChange={(e) => set({ freight_fee: e.target.value })} placeholder="例: 800" />
                  </div>
                  <div className="space-y-1">
                    <Label>単位</Label>
                    <Input value={form.unit} onChange={(e) => set({ unit: e.target.value })} placeholder="例: ケース" />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>数量で変わる運賃</Label>
                  <Input value={form.qty_rule} onChange={(e) => set({ qty_rule: e.target.value })} placeholder="例: 2～4ケース: 800円/ケース" />
                </div>
                <div className="space-y-1">
                  <Label>元払い（無料）になる条件</Label>
                  <Input value={form.motobarai} onChange={(e) => set({ motobarai: e.target.value })} placeholder="例: 5ケース以上で無料" />
                </div>
                <div className="space-y-1">
                  <Label>地域で変わる運賃</Label>
                  <Input value={form.region_rule} onChange={(e) => set({ region_rule: e.target.value })} placeholder="例: 北海道・沖縄宛: 1,200円/ケース" />
                </div>
                {form.rules.length > 0 && (
                  <div className="space-y-1 text-xs">
                    <div className="text-muted-foreground">そのほかの決まり（ここでは直せません）</div>
                    {form.rules.map((r, i) => <div key={i}>{r.type}・{r.condition}: {r.freight}</div>)}
                  </div>
                )}
              </div>
              <div className="space-y-1">
                <Label>メモ</Label>
                <Textarea rows={3} value={form.note} onChange={(e) => set({ note: e.target.value })} />
              </div>
              {form.id && me?.role === 'admin' && (
                <div className="border-t pt-3 text-sm">
                  {used ? (
                    <p className="text-xs text-muted-foreground">このメーカーは使われているので削除できません（通常商品 {form.products.toLocaleString()}・原価マスタ {form.costs.toLocaleString()}）。</p>
                  ) : confirmDelete ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs">「{form.name}」を削除します。元に戻せません。</span>
                      <Button variant="destructive" size="sm" onClick={remove} disabled={!!busy}>{busy === 'delete' && <Loader2 className="h-4 w-4 animate-spin" />}削除する</Button>
                      <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(false)}>やめる</Button>
                    </div>
                  ) : (
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" />このメーカーを削除</Button>
                  )}
                </div>
              )}
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setForm(null)}>閉じる</Button>
            <Button onClick={save} disabled={!!busy || !form?.name.trim()}>{busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" />}{form?.id ? '変更を保存' : '追加する'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
