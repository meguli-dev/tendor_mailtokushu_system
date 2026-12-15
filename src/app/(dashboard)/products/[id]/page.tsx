'use client'

/* eslint-disable @next/next/no-img-element -- 業務ポータル側の置き場の画像をそのまま見せる */
import { use, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AlertTriangle, CheckCircle2, Eye, EyeOff, ImagePlus, Loader2, Plus, Trash2, Upload, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { api, Crumbs, selectClass, Steps, useMe, yen } from '@/components/pages/shared'
import { checkPrice } from '@/lib/dp/pricing'
import { DRAFT_STATUS_LABEL, type DraftData, type DraftSet, type ProductDraft, type ProductPlan } from '@/lib/dp/product-types'

const STEPS = ['通常商品', '通常セット', '確認', 'Bカートに登録']
interface Options { makers: string[]; categories: Array<{ id: number; path: string }>; test_mode: boolean }
type RegisterResult = { ok: boolean; message: string; failed: string[]; draft: ProductDraft }

async function upload(file: File): Promise<string | null> {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetch('/api/pages/product-drafts/image', { method: 'POST', body: fd }).catch(() => null)
  const data = await res?.json().catch(() => ({}))
  if (!res?.ok) { toast.error(data?.error ?? '画像を上げられませんでした'); return null }
  return data.url as string
}

export default function ProductRegisterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const router = useRouter()
  const me = useMe()
  const [d, setD] = useState<ProductDraft | null>(null)
  const [opt, setOpt] = useState<Options | null>(null)
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [plan, setPlan] = useState<ProductPlan | null>(null)
  const [result, setResult] = useState<RegisterResult | null>(null)
  const [busy, setBusy] = useState<'register' | 'publish' | 'delete' | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [dups, setDups] = useState<Array<{ product_id: number; product_name: string }>>([])
  const planRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api<ProductDraft>(`/api/pages/product-drafts/${id}`).then(setD).catch(() => {})
    api<Options>('/api/pages/product-drafts/options').then(setOpt).catch(() => {})
  }, [id])

  const edit = useCallback((patch: Partial<ProductDraft> | ((cur: ProductDraft) => ProductDraft)) => {
    setD((cur) => (cur ? (typeof patch === 'function' ? patch(cur) : { ...cur, ...patch }) : cur))
    setDirty(true); setPlan(null); setResult(null)
  }, [])
  const editData = useCallback((patch: Partial<DraftData>) => edit((cur) => ({ ...cur, data: { ...cur.data, ...patch } })), [edit])
  const editSet = (key: string, patch: Partial<DraftSet>) => d && editData({ sets: d.data.sets.map((s) => (s.key === key ? { ...s, ...patch } : s)) })

  async function save(): Promise<ProductDraft | null> {
    if (!d) return null
    setSaving(true)
    try {
      const r = await api<ProductDraft>(`/api/pages/product-drafts/${id}`, { method: 'PATCH', json: { name: d.name, data: d.data } })
      setD(r); setDirty(false)
      return r
    } catch { return null } finally { setSaving(false) }
  }
  async function check() {
    if (!(await save())) return
    try {
      setPlan(await api<ProductPlan>(`/api/pages/product-drafts/${id}`, { method: 'POST', json: { action: 'preview' } }))
      setTimeout(() => planRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    } catch { /* toast済み */ }
  }
  async function register() {
    if (!plan) return
    setBusy('register')
    try {
      const r = await api<RegisterResult>(`/api/pages/product-drafts/${id}`, { method: 'POST', json: { action: 'register', token: plan.token } })
      setResult(r); setD(r.draft); setPlan(null)
      if (r.ok) toast.success(r.message); else toast.error(r.message)
    } catch (e) { if ((e as { status?: number }).status === 409) setPlan(null) } finally { setBusy(null) }
  }
  async function publish(visible: boolean) {
    setBusy('publish')
    try {
      const r = await api<{ draft: ProductDraft }>(`/api/pages/product-drafts/${id}`, { method: 'POST', json: { action: 'publish', visible } })
      setD(r.draft); toast.success(visible ? '公開しました' : '非表示に戻しました')
    } catch { /* toast済み */ } finally { setBusy(null) }
  }
  async function remove() {
    setBusy('delete')
    try { await api(`/api/pages/product-drafts/${id}`, { method: 'DELETE' }); toast.success('下書きを削除しました'); router.push('/products') } catch { setBusy(null) }
  }
  async function findDups(name: string) {
    if (name.trim().length < 2) { setDups([]); return }
    const r = await api<{ duplicates: typeof dups }>(`/api/pages/product-drafts/options?name=${encodeURIComponent(name.trim())}`, { silent: true }).catch(() => null)
    setDups((r?.duplicates ?? []).filter((p) => p.product_id !== d?.bcart_product_id))
  }

  const step = !d ? 1 : d.bcart_product_id && !dirty ? 4 : plan ? 3 : d.data.sets.length ? 2 : 1
  if (!d) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
  const x = d.data
  const registered = !!d.bcart_product_id

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Crumbs items={[{ href: '/products', label: '通常商品' }, { label: d.name || '新しい通常商品' }]} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold">{d.name || '新しい通常商品'}</h1>
          <span className="rounded-full border bg-background px-2.5 py-0.5 text-xs">{DRAFT_STATUS_LABEL[d.status]}{d.bcart_product_id ? `・Bカート商品 ${d.bcart_product_id}` : ''}</span>
        </div>
        <Steps current={step} steps={STEPS} />
      </div>

      {opt?.test_mode && (
        <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          いまは試験中です。ここから登録した通常商品は、公開しても試験用の会員にしか見えません（ログインしていない人や検索エンジン、ほかの会員には出ません）。
        </p>
      )}

      {/* 1. 通常商品 */}
      <section className="space-y-3 rounded-lg border bg-background p-4">
        <h2 className="font-semibold">1. 通常商品</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="商品名（型番）" className="sm:col-span-2">
            <Input value={d.name} onChange={(e) => edit({ name: e.target.value })} onBlur={(e) => findDups(e.target.value)} placeholder="例: BF-362" />
            {dups.length > 0 && (
              <p className="mt-1 flex items-start gap-1 text-xs text-amber-700"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                同じ名前の通常商品がすでにあります：{dups.map((p) => `${p.product_name}（${p.product_id}）`).join('、')}</p>
            )}
          </Field>
          <Field label="メーカー">
            <select className={selectClass} value={x.maker} onChange={(e) => editData({ maker: e.target.value })}>
              <option value="">選んでください</option>
              {x.maker && opt && !opt.makers.includes(x.maker) && <option value={x.maker}>{x.maker}（メーカーの一覧にありません）</option>}
              {opt?.makers.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
            <p className="mt-1 text-xs text-muted-foreground">一覧にないメーカーは、<Link href="/products/makers" className="underline">メーカー</Link>の画面で追加します。</p>
          </Field>
          <Field label="カテゴリ">
            <CategoryPicker value={x.category_id} options={opt?.categories ?? null} onChange={(v) => editData({ category_id: v })} />
            <p className="mt-1 text-xs text-muted-foreground">合うカテゴリがないときは、<Link href="/products/categories" className="underline">カテゴリ</Link>の画面で追加します。</p>
          </Field>
          <Field label="サイズ"><Textarea rows={3} value={x.size} onChange={(e) => editData({ size: e.target.value })} placeholder={'例:\n本体：190×190×40mm\n嵌合蓋：高さ 15mm'} /></Field>
          <Field label="素材"><Textarea rows={3} value={x.sozai} onChange={(e) => editData({ sozai: e.target.value })} placeholder={'例:\n本体：BF\n嵌合蓋：OPS'} /></Field>
          <Field label="耐熱・レンジ" className="sm:col-span-2"><Textarea rows={2} value={x.heat} onChange={(e) => editData({ heat: e.target.value })} placeholder={'例:\n電子レンジ：〇（本体のみ）\n素材特長（本体）：耐熱105℃・断熱・保温'} /></Field>
        </div>

        <div className="space-y-2">
          <div className="text-sm font-medium">画像</div>
          <p className="text-xs text-muted-foreground">1枚目がメイン画像です。通常商品に画像を入れておくと、専用商品にも同じ画像が入ります。</p>
          <div className="flex flex-wrap gap-3">
            <ImageSlot label="メイン" src={x.image} onPick={(url) => editData({ image: url })} onClear={() => editData({ image: '' })} />
            {x.sub_images.map((s, i) => (
              <div key={i} className="w-32 space-y-1">
                <ImageSlot label={`サブ${i + 1}`} src={s.image} onPick={(url) => editData({ sub_images: x.sub_images.map((v, j) => (j === i ? { ...v, image: url } : v)) })}
                  onClear={() => editData({ sub_images: x.sub_images.filter((_, j) => j !== i) })} />
                <Input className="h-7 text-xs" value={s.caption} placeholder="説明（任意）" onChange={(e) => editData({ sub_images: x.sub_images.map((v, j) => (j === i ? { ...v, caption: e.target.value } : v)) })} />
              </div>
            ))}
            {x.image && x.sub_images.length < 8 && <ImageSlot label="サブ画像を追加" src="" onPick={(url) => editData({ sub_images: [...x.sub_images, { image: url, caption: '' }] })} />}
          </div>
        </div>
      </section>

      {/* 2. 通常セット */}
      <section className="space-y-3 rounded-lg border bg-background p-4">
        <div>
          <h2 className="font-semibold">2. 通常セット（{x.sets.length}）</h2>
          <p className="text-xs text-muted-foreground">色・入数ごとに1行です。単価は1個あたり・税抜。税込に1円未満の端数が出ない料金にします（単価 × 入数が10円単位。8%の商品は50円単位）。</p>
        </div>
        {x.sets.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr><th className="py-1 pr-2 font-normal">名前</th><th className="w-24 px-2 font-normal">入数</th><th className="w-36 px-2 font-normal">仕入先コード</th><th className="w-28 px-2 font-normal">単価</th><th className="w-20 px-2 font-normal">税</th><th className="w-40 px-2 font-normal">販売価格</th><th className="w-8" /></tr>
              </thead>
              <tbody>
                {x.sets.map((s) => {
                  const c = s.unit_price != null && s.unit_price > 0 && s.quantity ? checkPrice(s.unit_price, s.quantity, s.tax_type_id) : null
                  return (
                    <tr key={s.key} className="border-t align-top">
                      <td className="py-2 pr-2"><Input value={s.name} onChange={(e) => editSet(s.key, { name: e.target.value })} placeholder={`例: 【ケース】　${d.name || 'BF-362'}　ホワイト　（本体）`} /></td>
                      <td className="px-2 py-2"><Input inputMode="numeric" value={s.quantity ?? ''} onChange={(e) => editSet(s.key, { quantity: e.target.value ? Math.round(Number(e.target.value)) || null : null })} /></td>
                      <td className="px-2 py-2"><Input value={s.maker_code} onChange={(e) => editSet(s.key, { maker_code: e.target.value })} placeholder="163091-3" /></td>
                      <td className="px-2 py-2"><PriceInput value={s.unit_price} onChange={(v) => editSet(s.key, { unit_price: v })} /></td>
                      <td className="px-2 py-2">
                        <select className={selectClass} value={s.tax_type_id} onChange={(e) => editSet(s.key, { tax_type_id: e.target.value === '2' ? 2 : 1 })}><option value={1}>10%</option><option value={2}>8%</option></select>
                      </td>
                      <td className="px-2 py-2 text-xs">
                        {c && (c.ok
                          ? <span className="text-muted-foreground">税抜 {yen(c.pack_ex)}<br />税込 {yen(c.pack_in)}</span>
                          : <span className="text-destructive">税込 {yen(c.pack_in)}（端数あり）
                            <span className="mt-1 flex flex-wrap gap-1">{c.candidates.map((k) => (
                              <button key={k.unit_price} type="button" onClick={() => editSet(s.key, { unit_price: k.unit_price })} className="rounded border bg-background px-1.5 py-0.5 text-foreground hover:bg-muted">{k.unit_price}円にする</button>
                            ))}</span></span>)}
                      </td>
                      <td className="py-2">
                        {!s.bcart_set_id && <button type="button" title="この行を消す" onClick={() => editData({ sets: x.sets.filter((v) => v.key !== s.key) })} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-4 w-4" /></button>}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Button variant="outline" size="sm" onClick={() => editData({ sets: [...x.sets, { key: `s${Date.now()}`, name: '', quantity: x.sets.at(-1)?.quantity ?? null, maker_code: '', unit_price: null, tax_type_id: x.sets.at(-1)?.tax_type_id ?? 1 }] })}><Plus className="h-4 w-4" />セットを追加</Button>
      </section>

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={check} disabled={saving}>{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}保存して確認する</Button>
        <Button variant="outline" onClick={async () => { if (await save()) toast.success('保存しました') }} disabled={saving || !dirty}>下書きを保存</Button>
        {dirty && <span className="text-xs text-muted-foreground">まだ保存していない変更があります</span>}
        {!registered && (confirmDelete
          ? <span className="ml-auto flex items-center gap-1 text-xs">この下書きを削除します。
            <Button size="sm" variant="destructive" onClick={remove} disabled={busy === 'delete'}>削除する</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>やめる</Button></span>
          : <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => setConfirmDelete(true)}><Trash2 className="h-3.5 w-3.5" />下書きを削除</Button>)}
      </div>

      {/* 3. 確認 → 4. 登録 */}
      {plan && (
        <section ref={planRef} className="space-y-3 rounded-lg border-2 border-primary/40 bg-background p-4">
          <h2 className="font-semibold">3. 確認（Bカートに作る内容）</h2>
          {plan.problems.length > 0 && (
            <ul className="space-y-1 rounded-md bg-destructive/10 p-3 text-sm text-destructive">{plan.problems.map((p) => <li key={p}>・{p}</li>)}</ul>
          )}
          {plan.warnings.length > 0 && (
            <ul className="space-y-1 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{plan.warnings.map((p) => <li key={p}>・{p}</li>)}</ul>
          )}
          <div className="flex flex-wrap gap-4 text-sm">
            {plan.product.image && <img src={plan.product.image} alt="" className="h-24 w-24 rounded border object-contain" />}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">通常商品</dt><dd>{plan.product.name}{plan.product.exists ? '（登録済み。内容を合わせます）' : '（新しく作ります）'}</dd>
              <dt className="text-muted-foreground">メーカー</dt><dd>{plan.product.maker}</dd>
              <dt className="text-muted-foreground">カテゴリ</dt><dd>{plan.product.category}</dd>
              <dt className="text-muted-foreground">画像</dt><dd>メイン{plan.product.image ? 'あり' : 'なし'}・サブ {plan.product.sub_images}枚</dd>
              <dt className="text-muted-foreground">公開</dt><dd>非表示で作ります{plan.test_mode ? `（試験中：公開しても会員 ${plan.visible_customer_ids.join(', ')} にしか見えません）` : '（公開は、内容を確かめてから別のボタンで行います）'}</dd>
            </dl>
          </div>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1 font-normal">通常セット</th><th className="font-normal">仕入先コード</th><th className="text-right font-normal">入数</th><th className="text-right font-normal">単価</th><th className="text-right font-normal">税込販売価格</th><th /></tr></thead>
            <tbody>{plan.sets.map((s) => (
              <tr key={s.name} className="border-t"><td className="py-1.5">{s.name}</td><td>{s.maker_code}</td><td className="text-right">{s.quantity.toLocaleString()}</td><td className="text-right">{yen(s.unit_price)}</td><td className="text-right">{yen(s.pack_in)}（{s.tax}%）</td><td className="pl-3 text-xs text-muted-foreground">{s.exists ? '登録済み' : '新しく作る'}</td></tr>
            ))}</tbody>
          </table>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <h2 className="mr-2 font-semibold">4. Bカートに登録</h2>
            {me?.can_apply
              ? <Button onClick={register} disabled={plan.problems.length > 0 || busy === 'register'}>{busy === 'register' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Bカートに非表示で登録する</Button>
              : <span className="text-sm text-muted-foreground">Bカートへの登録は管理者が行います。ここまで保存してあれば、管理者がこの画面から登録できます。</span>}
            {plan.problems.length > 0 && <span className="text-sm text-destructive">上の赤い項目を直してください</span>}
          </div>
        </section>
      )}

      {result && !result.ok && (
        <ul className="space-y-1 rounded-md bg-destructive/10 p-3 text-sm text-destructive"><li>{result.message}</li>{result.failed.map((f) => <li key={f}>・{f}</li>)}</ul>
      )}

      {registered && !dirty && !plan && (
        <section className="space-y-2 rounded-lg border bg-background p-4 text-sm">
          <h2 className="font-semibold">Bカートに登録済みです（商品 {d.bcart_product_id}）</h2>
          <p className="text-muted-foreground">専用ページの「商品を追加」から、この通常商品を選べます。{d.status === 'published' ? 'いま容器ナビに表示されています。' : 'まだ非表示なので、容器ナビの通常ページには出ていません。'}</p>
          {me?.can_apply && (d.status === 'published'
            ? <Button variant="outline" size="sm" onClick={() => publish(false)} disabled={busy === 'publish'}><EyeOff className="h-4 w-4" />非表示に戻す</Button>
            : <Button size="sm" onClick={() => publish(true)} disabled={busy === 'publish'}><Eye className="h-4 w-4" />公開する</Button>)}
          <p className="text-xs text-muted-foreground">内容を直したときは、もう一度「保存して確認する」から登録すると、Bカートの内容も合わせます。</p>
        </section>
      )}
    </div>
  )
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return <label className={`block space-y-1 ${className ?? ''}`}><span className="text-sm font-medium">{label}</span>{children}</label>
}

/** 単価。小数の入力途中（「21.」など）を消さないよう、文字のまま持つ */
function PriceInput({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const [text, setText] = useState(value != null ? String(value) : '')
  // 外から値が変わったとき（候補のボタンなど）は、その値を見せる
  const typed = text.trim() === '' || Number.isNaN(Number(text)) ? null : Number(text)
  const shown = typed === value ? text : value != null ? String(value) : ''
  return <Input inputMode="decimal" value={shown} onChange={(e) => { setText(e.target.value); const n = Number(e.target.value); onChange(e.target.value.trim() === '' || Number.isNaN(n) ? null : n) }} />
}

function ImageSlot({ label, src, onPick, onClear }: { label: string; src: string; onPick: (url: string) => void; onClear?: () => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  return (
    <div className="w-32 space-y-1">
      <button type="button" onClick={() => ref.current?.click()} className="relative flex h-32 w-32 items-center justify-center overflow-hidden rounded-md border bg-muted/30 hover:border-primary">
        {busy ? <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          : src ? <img src={src} alt="" className="h-full w-full object-contain" />
            : <span className="flex flex-col items-center gap-1 text-xs text-muted-foreground"><ImagePlus className="h-5 w-5" />画像を選ぶ</span>}
      </button>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>{label}</span>
        {src && onClear && <button type="button" onClick={onClear} className="hover:text-foreground hover:underline">外す</button>}
      </div>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="hidden"
        onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setBusy(true); const url = await upload(f); setBusy(false); if (url) onPick(url) }} />
    </div>
  )
}

/** カテゴリ。言葉で絞って選ぶ（1,000件以上あるため） */
function CategoryPicker({ value, options, onChange }: { value: number | null; options: Options['categories'] | null; onChange: (v: number | null) => void }) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const current = options?.find((c) => c.id === value)
  const hits = useMemo(() => {
    const ws = q.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
    return (options ?? []).filter((c) => { const p = c.path.normalize('NFKC').toLowerCase(); return ws.every((w) => p.includes(w)) }).slice(0, 30)
  }, [q, options])
  if (current && !open) {
    return <div className="flex h-9 items-center justify-between gap-2 rounded-md border px-2 text-sm"><span className="truncate">{current.path}</span>
      <button type="button" className="shrink-0 text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => { setOpen(true); setQ('') }}>変える</button></div>
  }
  return (
    <div className="relative">
      <Input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} placeholder={options ? 'メーカー名や種類で探す（例: シーピー 米飯）' : '読み込み中…'} />
      {open && q.trim() && (
        <div className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-background shadow-md">
          {hits.length === 0 && <p className="p-2 text-xs text-muted-foreground">見つかりませんでした</p>}
          {hits.map((c) => <button key={c.id} type="button" className="block w-full px-2 py-1.5 text-left text-sm hover:bg-muted" onClick={() => { onChange(c.id); setOpen(false); setQ('') }}>{c.path}</button>)}
        </div>
      )}
    </div>
  )
}
