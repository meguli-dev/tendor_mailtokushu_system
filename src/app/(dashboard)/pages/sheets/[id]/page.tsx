'use client'

import { use, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, ArrowRightLeft, CheckCircle2, ChevronRight, Copy, Download, Eye, EyeOff, ExternalLink, Loader2, Plus, RotateCcw, Search, Trash2, Upload, X } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api, Crumbs, useGroupCrumbs, fmtDateTime, StatusBadge, Steps, storeLabel, useMe, yen } from '@/components/pages/shared'
import { LineImageButton, LineImageDialog } from '@/components/pages/line-image'
import { SheetPreview } from '@/components/pages/sheet-preview'
import { PriceHistoryButton } from '@/components/prices/parts'
import { hasOldDomain, noteIn, otherText } from '@/lib/dp/images'
import { FREIGHT_LABEL, SHEET_KINDS, type Freight } from '@/lib/dp/constants'
import type { Plan } from '@/lib/dp/apply'
import type { CatalogHit, SheetDetail, SheetLine } from '@/lib/dp/service'
import { cn } from '@/lib/utils'

const ACTION_LABEL: Record<string, string> = {
  'sheet.create': '専用ページを作成', 'sheet.update': '専用ページを変更', 'line.add': '商品を追加', 'line.update': '商品を変更（名前・送料・画像など）', 'line.fix_images': '旧ドメインの画像を直す', 'line.remove': '商品を外す',
  'sheet.hide': 'ページを非表示', 'sheet.show': 'ページを表示', 'sheet.refresh': 'Bカートから取り込み直し', 'sheet.move': 'ページグループを移動', 'sheet.copy': 'コピーして作成',
  'price.set': '価格を変更', 'price.reserved': '予約した価格に切り替え', 'apply.ok': 'Bカートに反映', 'apply.partial': '反映（一部失敗）', 'apply.error': '反映失敗',
}
const VIA_LABEL: Record<string, string> = { screen: '画面', mcp: 'Claude', gpt: 'GPT', system: '自動' }

export default function SheetPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; fromLabel?: string }> }) {
  const { id } = use(params)
  const sp = use(searchParams)
  // 店舗・商品の画面から来たときの戻り先（/pages/ の中だけ）
  const from = sp.from?.startsWith('/pages/') ? { href: sp.from, label: sp.fromLabel || '戻る' } : null
  const fromTab = from?.href.startsWith('/pages/stores') ? { href: '/pages/stores', label: '店舗' } : from?.href.startsWith('/pages/products') ? { href: '/pages/products', label: '商品' } : null
  const me = useMe()
  const router = useRouter()
  const [confirming, setConfirming] = useState<'refresh' | 'delete' | 'cancel' | null>(null)
  const [moving, setMoving] = useState(false)
  const [copying, setCopying] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [imgLine, setImgLine] = useState<SheetLine | null>(null)
  const [s, setS] = useState<SheetDetail | null>(null)
  const groupCrumbs = useGroupCrumbs(s?.company.id)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [checking, setChecking] = useState(false)
  const [applying, setApplying] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; message: string; page_url: string | null } | null>(null)

  const load = useCallback(async () => setS(await api<SheetDetail>(`/api/pages/sheets/${id}`)), [id])
  useEffect(() => { load().catch(() => {}) }, [load])

  /** 中身を変える操作。変えたら確認結果は古くなるので消す */
  async function act(body: Record<string, unknown>) {
    try { setS(await api<SheetDetail>(`/api/pages/sheets/${id}`, { method: 'POST', json: body })); setPlan(null); setResult(null) } catch { await load() }
  }
  async function patch(body: Record<string, unknown>) {
    try { setS(await api<SheetDetail>(`/api/pages/sheets/${id}`, { method: 'PATCH', json: body })); setPlan(null); setResult(null) } catch { await load() }
  }

  const applyRef = useRef<HTMLElement>(null)
  /** 確定：料金の抜けを確かめ、Bカートとの違いを出して、反映の欄へ進む（ここではBカートは変わらない） */
  async function confirm() {
    if (!s) return
    const def = s.price_lists.find((p) => p.is_default)!
    const missing = s.lines.filter((l) => !l.removed_at && l.prices[String(def.id)] == null)
    if (missing.length) { toast.error(`料金が入っていない商品が${missing.length}件あります（${missing[0].name}）`); return }
    setChecking(true); setResult(null)
    try {
      setPlan(await api<Plan>(`/api/pages/sheets/${id}/preview`))
      setTimeout(() => applyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    } catch { /* toast済み */ } finally { setChecking(false) }
  }
  async function apply() {
    if (!plan) return
    setApplying(true)
    try {
      const r = await api<{ ok: boolean; message: string; page_url: string | null }>(`/api/pages/sheets/${id}/apply`, { method: 'POST', json: { token: plan.token } })
      setResult(r); setPlan(null)
      if (r.ok) toast.success(r.message)
      else toast.error(r.message)
      await load()
    } catch (e) {
      if ((e as { status?: number }).status === 409) setPlan(null)
    } finally { setApplying(false) }
  }

  if (!s) return <div className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>

  const def = s.price_lists.find((p) => p.is_default)!
  const others = s.price_lists.filter((p) => !p.is_default)
  const active = s.lines.filter((l) => !l.removed_at)
  const removed = s.lines.filter((l) => l.removed_at)
  const visible = new Set(s.visible_customer_ids)
  const oldImages = active.filter((l) => hasOldDomain(l.description)).length
  const noPrice = active.filter((l) => l.prices[String(def.id)] == null).length
  const step = plan || result ? 3 : active.length === 0 || s.status === 'applied' || noPrice > 0 ? 1 : 2
  const pricesHref = `/pages/companies/${s.company.id}/prices`

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Crumbs items={[...(from ? [...(fromTab ? [fromTab] : []), from] : groupCrumbs), { href: `/pages/companies/${s.company.id}`, label: s.company.name }, { label: s.name }]} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <EditableText value={s.name} className="text-2xl font-bold" onSave={(name) => patch({ name })} />
            <StatusBadge status={s.status} />
            <span className="text-xs text-muted-foreground">{SHEET_KINDS[s.kind].label}</span>
            {s.bcart_product_id && (
              <a href={`https://youki-navi.com/product.php?id=${s.bcart_product_id}`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-primary hover:underline">
                Bカートで見る（商品 {s.bcart_product_id}）<ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <Steps current={step} />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button size="sm" onClick={() => setPreviewing(true)}><Eye className="h-3.5 w-3.5" />プレビュー</Button>
          <SheetPreview sheet={s} open={previewing} onOpenChange={setPreviewing} />
          <Button size="sm" variant="outline" onClick={() => act({ action: 'set_hidden', hidden: !s.hidden })}>
            {s.hidden ? <><Eye className="h-3.5 w-3.5" />ページを表示に戻す</> : <><EyeOff className="h-3.5 w-3.5" />ページを非表示にする</>}
          </Button>
          {s.bcart_product_id && (confirming === 'refresh'
            ? <span className="flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                業務ポータルのまだ反映していない変更は消えます。
                <Button size="sm" variant="outline" onClick={async () => { setConfirming(null); await act({ action: 'refresh' }); toast.success('Bカートの今の内容で取り込み直しました') }}>取り込み直す</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>やめる</Button>
              </span>
            : <Button size="sm" variant="outline" onClick={() => setConfirming('refresh')}><Download className="h-3.5 w-3.5" />Bカートの今の内容で取り込み直す</Button>)}
          <Button size="sm" variant="outline" onClick={() => setCopying(true)}><Copy className="h-3.5 w-3.5" />このページをコピー</Button>
          <Button size="sm" variant="outline" onClick={() => setMoving(true)}><ArrowRightLeft className="h-3.5 w-3.5" />別のページグループに移す</Button>
          {!s.bcart_product_id && (confirming === 'delete'
            ? <span className="flex items-center gap-1 text-xs">この下書きを削除します。
                <Button size="sm" variant="destructive" onClick={async () => { try { await api(`/api/pages/sheets/${id}`, { method: 'DELETE' }); toast.success('削除しました'); router.push(`/pages/companies/${s.company.id}`) } catch { /* toast済み */ } }}>削除する</Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>やめる</Button>
              </span>
            : <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setConfirming('delete')}><Trash2 className="h-3.5 w-3.5" />下書きを削除</Button>)}
        </div>
        {s.hidden && <p className="flex items-center gap-2 rounded-md bg-muted p-2 text-sm text-muted-foreground"><EyeOff className="h-4 w-4" />このページは非表示です（反映するとBカートでも非表示になります）。お客様には見えません。</p>}
      </div>
      <CopyDialog key={copying ? 'open' : 'closed'} open={copying} onOpenChange={setCopying} sheet={s}
        onCopy={async (name, customerIds) => {
          const made = await api<SheetDetail>(`/api/pages/sheets/${id}`, { method: 'POST', json: { action: 'copy', name, customer_ids: customerIds } })
          setCopying(false); toast.success('コピーを下書きで作りました。商品を直してから反映してください'); router.push(`/pages/sheets/${made.id}`)
        }} />
      <MoveDialog open={moving} onOpenChange={setMoving} currentCompanyId={s.company.id}
        onMove={async (companyId) => { await act({ action: 'move', company_id: companyId }); setMoving(false); toast.success('別のページグループに移しました') }} />

      {/* 商品と価格 */}
      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">商品（{active.length}）</h2>
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            ここでは商品を追加・外します。料金は価格グループで決めます（単価は1個あたり・税抜）。
            <Link href={pricesHref} className="inline-flex items-center gap-1 rounded-md border bg-background px-2.5 py-1 font-medium text-foreground hover:bg-muted">価格グループで料金を直す<ChevronRight className="h-3 w-3" /></Link>
          </p>
        </div>
        {noPrice > 0 && (
          <p className="flex flex-wrap items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4" />料金が入っていない商品が{noPrice}件あります。
            <Link href={pricesHref} className="font-medium underline">価格グループで料金を入れる</Link>
          </p>
        )}
        {oldImages > 0 && (
          <p className="flex flex-wrap items-center gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-2 text-sm">
            <AlertTriangle className="h-4 w-4 text-destructive" />
            {oldImages}件の商品の画像が旧ドメイン（yo-ki-navi.com）で書かれていて、今はBカートで表示されていません。
            <Button size="sm" variant="outline" onClick={async () => { await act({ action: 'fix_old_images' }); toast.success('画像のパスを直しました。反映するとBカートで表示されます') }}>まとめて直す</Button>
          </p>
        )}
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">商品（Bカートのセット名）</th>
                <th className="px-2 py-2 text-right">入数</th>
                <th className="px-2 py-2">送料</th>
                <th className="px-2 py-2 text-right">{def.name}</th>
                {others.map((p) => <th key={p.id} className="px-2 py-2 text-right">{p.name}</th>)}
                <th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {active.map((l) => (
                <LineRow key={l.id} line={l} lists={[def, ...others]}
                  onName={(name) => act({ action: 'update_line', line_id: l.id, name })}
                  onFreight={(freight) => act({ action: 'update_line', line_id: l.id, freight })}
                  onRemove={() => act({ action: 'remove_line', line_id: l.id })}
                  onImage={() => setImgLine(l)}
                  onNote={(note) => act({ action: 'update_line', line_id: l.id, note })} />
              ))}
              {active.length === 0 && <tr><td colSpan={5 + others.length} className="p-4 text-sm text-muted-foreground">下の「商品を追加」で、通常ページの商品を探して追加してください。</td></tr>}
              {removed.map((l) => (
                <tr key={l.id} className="border-b bg-muted/30 text-muted-foreground last:border-b-0">
                  <td className="px-3 py-2 line-through" colSpan={4 + others.length}>{l.name}<span className="ml-2 text-xs no-underline">外した（反映するとBカートで非表示）</span></td>
                  <td className="px-2"><Button variant="ghost" size="sm" title="戻す" onClick={() => act({ action: 'update_line', line_id: l.id, restore: true })}><RotateCcw className="h-4 w-4" /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <ProductSearch onAdd={(set) => act({ action: 'add_lines', items: [{ source_set_id: set.id }] })} />
        <p className="text-xs text-muted-foreground">追加した商品には、同じ商品の画像（他の専用ページで使っているもの、無ければ通常品の写真）を自動で付けます。画像を押すと変えられます。</p>
        <LineImageDialog line={imgLine} onOpenChange={(v) => { if (!v) setImgLine(null) }}
          onPick={(image) => act({ action: 'update_line', line_id: imgLine!.id, image })}
          onDescription={(description) => act({ action: 'update_line', line_id: imgLine!.id, description })} />
      </section>

      {/* 見せる会員 */}
      <section className="space-y-2">
        <h2 className="font-semibold">見せる会員{s.stores.length > 1 && `（${visible.size} / ${s.stores.length}）`}</h2>
        {s.stores.length === 0 && <p className="rounded-lg border bg-background p-3 text-sm text-muted-foreground">会員がまだいません。<Link href={`/pages/companies/${s.company.id}`} className="text-primary hover:underline">ページグループの画面</Link>で会員を追加してください。</p>}
        {s.stores.length === 1 && (() => {
          const st = s.stores[0]
          const pl = s.price_lists.find((p) => p.id === st.price_list_id) ?? def
          return (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3 text-sm">
              <span>{storeLabel(st)}<span className="ml-2 text-xs text-muted-foreground">会員 {st.customer_id}・料金は「{pl.name}」</span></span>
              {!visible.has(st.customer_id) && (
                <span className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4" />まだこの会員に見せていません
                  <Button size="sm" variant="outline" onClick={() => patch({ customer_ids: [st.customer_id] })}>この会員に見せる</Button>
                </span>
              )}
            </div>
          )
        })()}
        {s.stores.length > 1 && (
        <>
        <p className="text-xs text-muted-foreground">このページを見せる会員にチェックを入れます。料金は会員ごとの価格グループで決まります（名前の右に出ています）。</p>
        <div className="flex flex-wrap gap-2 rounded-lg border bg-background p-3">
          {s.stores.map((st) => {
            const pl = s.price_lists.find((p) => p.id === st.price_list_id) ?? def
            return (
              <label key={st.customer_id} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1 text-sm', visible.has(st.customer_id) ? 'border-primary/50 bg-primary/5' : 'text-muted-foreground')}>
                <input type="checkbox" checked={visible.has(st.customer_id)}
                  onChange={() => patch({ customer_ids: visible.has(st.customer_id) ? s.visible_customer_ids.filter((c) => c !== st.customer_id) : [...s.visible_customer_ids, st.customer_id] })} />
                {storeLabel(st)}<span className="text-xs text-muted-foreground">{st.customer_id}・{pl.name}</span>
              </label>
            )
          })}
        </div>
        </>
        )}
      </section>

      {/* 確定（未反映の変更があるときだけ） */}
      {!plan && s.status === 'applied' && !result && (
        <p className="rounded-lg border bg-background p-4 text-sm text-muted-foreground">Bカートに出ている内容と同じです。商品を追加するか、価格グループで料金を変えると、ここに「確定する」が出ます。</p>
      )}
      {!plan && s.status !== 'applied' && (
        <section className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-primary/30 bg-background p-4">
          <Button size="lg" onClick={confirm} disabled={checking || active.length === 0 || noPrice > 0}>{checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}確定する</Button>
          <p className="text-sm text-muted-foreground">
            {active.length === 0 ? '先に商品を追加してください。' : noPrice > 0 ? `料金が入っていない商品が${noPrice}件あります。先に価格グループで料金を入れてください。` : '商品を入れ終わったら押します。まだBカートには出ません（次に内容を確かめてから反映します）。'}
          </p>
          {s.status === 'changed' && (
            <div className="ml-auto flex flex-wrap items-center gap-2 text-sm">
              {confirming === 'cancel' ? (
                <>
                  <span>追加・変更した内容を取り消して、Bカートに出ている内容に戻します。</span>
                  <Button size="sm" variant="destructive" onClick={async () => { setConfirming(null); await act({ action: 'refresh' }); toast.success('変更を取り消しました') }}>取り消す</Button>
                  <Button size="sm" variant="ghost" onClick={() => setConfirming(null)}>やめる</Button>
                </>
              ) : <Button variant="outline" onClick={() => setConfirming('cancel')}><X className="h-4 w-4" />キャンセル（変更を取り消す）</Button>}
            </div>
          )}
        </section>
      )}

      {/* 反映 */}
      {(plan || result) && (
      <section ref={applyRef} className="scroll-mt-4 space-y-3 rounded-lg border-2 border-primary/30 bg-background p-4">
        <div>
          <h2 className="font-semibold">Bカートに反映</h2>
          <p className="text-xs text-muted-foreground">{plan ? '下の内容でBカートに出します。直したいときは「キャンセル」で確定前に戻ります。' : ''}{s.last_applied_at && `前回の反映: ${fmtDateTime(s.last_applied_at)}`}</p>
        </div>

        {plan && (
          <div className="space-y-3">
            {plan.blocked && <p className="flex items-start gap-2 rounded-md bg-destructive/10 p-3 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{plan.blocked}</p>}
            <ul className="space-y-1 text-sm">{plan.summary.map((x, i) => <li key={i} className="rounded bg-muted/50 px-3 py-1.5">{x}</li>)}</ul>
            {plan.warnings.map((w, i) => <p key={i} className="flex items-start gap-2 text-xs text-amber-700"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{w}</p>)}
            {plan.store_prices.length > 0 && plan.ops.length > 0 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-muted-foreground">店舗ごとに見える単価</summary>
                <div className="mt-2 overflow-x-auto">
                  <table className="text-xs">
                    <thead><tr className="text-left text-muted-foreground"><th className="px-2 py-1">店舗</th><th className="px-2 py-1">価格グループ</th>{active.map((l) => <th key={l.id} className="max-w-[160px] truncate px-2 py-1">{l.name}</th>)}</tr></thead>
                    <tbody>
                      {plan.store_prices.map((sp) => (
                        <tr key={sp.customer_id} className="border-t">
                          <td className="px-2 py-1">{sp.name}</td><td className="px-2 py-1">{sp.price_list}</td>
                          {sp.lines.map((x, i) => <td key={i} className={cn('px-2 py-1 text-right', x.special && 'font-medium text-primary')}>{yen(x.unit_price)}{x.special && '*'}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="mt-1 text-xs text-muted-foreground">* はBカートの会員特別価格で出します</p>
                </div>
              </details>
            )}
            {!plan.blocked && plan.ops.length === 0 && <p className="text-sm text-muted-foreground">Bカートに出ている内容と同じです。反映するものはありません。</p>}
            <div className="flex flex-wrap items-center gap-2">
              {!plan.blocked && plan.ops.length > 0 && (
                me?.can_apply
                  ? <Button onClick={apply} disabled={applying}>{applying ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}Bカートに反映する</Button>
                  : <p className="text-sm text-muted-foreground">反映は管理者が行います。</p>
              )}
              <Button variant="outline" disabled={applying} onClick={() => setPlan(null)}><X className="h-4 w-4" />キャンセル（確定前に戻る）</Button>
            </div>
          </div>
        )}

        {result && (
          <p className={cn('flex flex-wrap items-center gap-2 rounded-md p-3 text-sm', result.ok ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200' : 'bg-destructive/10 text-destructive')}>
            {result.ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}{result.message}
            {result.page_url && <a href={result.page_url} target="_blank" rel="noreferrer" className="underline">Bカートで見る</a>}
          </p>
        )}
      </section>
      )}

      {/* 履歴 */}
      <section className="space-y-2">
        <h2 className="font-semibold">履歴</h2>
        <ul className="space-y-1 text-xs text-muted-foreground">
          {s.events.map((e) => (
            <li key={e.id}>{fmtDateTime(e.created_at)}　{e.member ?? '-'}（{VIA_LABEL[e.via] ?? e.via}）　{ACTION_LABEL[e.action] ?? e.action}</li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function LineRow({ line, lists, onName, onFreight, onRemove, onImage, onNote }: {
  line: SheetLine
  lists: Array<{ id: number; name: string; is_default: boolean }>
  onName: (v: string) => void
  onFreight: (v: Freight) => void
  onRemove: () => void
  onImage: () => void
  onNote: (v: string) => void
}) {
  const other = otherText(line.description)
  return (
    <tr className="border-b last:border-b-0">
      <td className="px-3 py-1.5">
        <div className="flex items-center gap-2">
          <LineImageButton description={line.description} onClick={onImage} />
          <div className="min-w-0">
            <EditableText value={line.name} onSave={onName} />
            <div className="text-xs text-muted-foreground">{line.maker_code}{line.bcart_set_id ? `・セット ${line.bcart_set_id}` : '・未反映'}{line.bcart_set_id && <PriceHistoryButton setId={line.bcart_set_id} label="価格の履歴" />}</div>
            <NoteInput key={noteIn(line.description)} value={noteIn(line.description)} onSave={onNote} />
            {other && other !== '0' && <div className="mt-0.5 max-w-md truncate text-xs text-muted-foreground" title={other}>前からの説明：{other}</div>}
          </div>
        </div>
      </td>
      <td className="px-2 py-1.5 text-right">{line.quantity}</td>
      <td className="px-2 py-1.5">
        <select className="rounded border bg-transparent px-1 py-0.5 text-xs" value={line.freight} onChange={(e) => onFreight(e.target.value as Freight)}>
          {(Object.keys(FREIGHT_LABEL) as Freight[]).map((f) => <option key={f} value={f}>{FREIGHT_LABEL[f]}</option>)}
        </select>
      </td>
      {lists.map((p) => (
        <td key={p.id} className="px-2 py-1.5 text-right">
          {line.prices[String(p.id)] != null ? yen(line.prices[String(p.id)])
            : p.is_default ? <span className="text-xs text-amber-700">未登録</span> : <span className="text-xs text-muted-foreground">標準と同じ</span>}
        </td>
      ))}
      <td className="px-2 py-1.5"><Button variant="ghost" size="sm" title="外す" onClick={onRemove}><X className="h-4 w-4" /></Button></td>
    </tr>
  )
}

/** 注意書き（1行）。容器ナビの、この商品の画像の上に出る。反映で効く */
function NoteInput({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value)
  const commit = () => { if (v.trim() !== value) onSave(v.trim()) }
  return (
    <input aria-label="注意書き" maxLength={200} value={v} placeholder="注意書き（なければ空のまま）" onChange={(e) => setV(e.target.value)} onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setV(value) }}
      className={cn('mt-1 h-7 w-full max-w-md rounded border px-2 text-xs', value ? 'bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200' : 'border-dashed bg-transparent')} />
  )
}

function EditableText({ value, onSave, className }: { value: string; onSave: (v: string) => void; className?: string }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(value)
  if (!editing) return <button type="button" title="クリックで直す" className={cn('text-left hover:underline hover:decoration-dotted', className)} onClick={() => { setV(value); setEditing(true) }}>{value}</button>
  return (
    <Input autoFocus className="h-8" value={v} onChange={(e) => setV(e.target.value)}
      onBlur={() => { setEditing(false); if (v.trim() && v.trim() !== value) onSave(v.trim()) }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(value); setEditing(false) } }} />
  )
}

function ProductSearch({ onAdd }: { onAdd: (s: CatalogHit) => Promise<void> }) {
  const [q, setQ] = useState('')
  const [hidden, setHidden] = useState(false)
  const [hits, setHits] = useState<CatalogHit[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [adding, setAdding] = useState<number | null>(null)

  async function search() {
    if (!q.trim()) return
    setLoading(true)
    try { setHits(await api<CatalogHit[]>(`/api/pages/search?type=products&q=${encodeURIComponent(q.trim())}${hidden ? '&hidden=1' : ''}`)) } finally { setLoading(false) }
  }

  return (
    <div className="space-y-2 rounded-lg border border-dashed p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1 text-sm font-medium"><Plus className="h-4 w-4" />商品を追加</span>
        <div className="flex min-w-[240px] flex-1 gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="型番・商品名・メーカー（例: BF-362 ホワイト）" />
          <Button variant="outline" onClick={search} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}</Button>
        </div>
        <label className="flex items-center gap-1 text-xs text-muted-foreground"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />非表示の商品も探す</label>
      </div>
      {hits && (
        <div className="max-h-72 overflow-y-auto rounded-md border bg-background">
          {hits.length === 0 && <p className="p-3 text-sm text-muted-foreground">見つかりませんでした</p>}
          {hits.map((h) => (
            <div key={h.id} className="flex items-center gap-3 border-b px-3 py-2 text-sm last:border-b-0">
              <div className="min-w-0 flex-1">
                <div className="truncate">{h.name}</div>
                <div className="text-xs text-muted-foreground">
                  {h.product_name}・入数 {h.quantity ?? '-'}・通常 {yen(h.unit_price)}{h.maker_code ? `・${h.maker_code}` : ''}
                  {(h.set_flag !== '表示' || h.product_flag !== '表示') && <span className="ml-1 text-amber-700">（非表示）</span>}
                </div>
              </div>
              <Button size="sm" variant="outline" disabled={adding === h.id} onClick={async () => { setAdding(h.id); try { await onAdd(h) } finally { setAdding(null) } }}>
                {adding === h.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : '追加'}
              </Button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function CopyDialog({ open, onOpenChange, sheet, onCopy }: { open: boolean; onOpenChange: (v: boolean) => void; sheet: SheetDetail; onCopy: (name: string, customerIds: number[]) => Promise<void> }) {
  const [name, setName] = useState(`${sheet.name}（コピー）`)
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const n = sheet.lines.filter((l) => !l.removed_at).length
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>このページをコピー</DialogTitle>
          <DialogDescription>商品 {n} 件と単価・画像を写して、下書きを作ります。容器ナビには、反映するまで出ません。元のページは変わりません。</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <label className="block space-y-1 text-sm"><span className="font-medium">ページの名前</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <div className="space-y-1 text-sm">
            <p className="font-medium">コピーを見せる会員<span className="ml-2 text-xs font-normal text-muted-foreground">あとからでも変えられます</span></p>
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
              {sheet.stores.map((st) => (
                <label key={st.customer_id} className="flex items-center gap-2">
                  <input type="checkbox" checked={picked.includes(st.customer_id)}
                    onChange={(e) => setPicked(e.target.checked ? [...picked, st.customer_id] : picked.filter((x) => x !== st.customer_id))} />
                  <span>{storeLabel(st)}</span>
                  {sheet.visible_customer_ids.includes(st.customer_id) && <span className="text-xs text-muted-foreground">元のページも見えている</span>}
                </label>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">元のページも見えている会員を選ぶと、その会員には両方のページが並びます。入れ替えるときは、元のページの「見せる会員」から外してください。</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>やめる</Button>
          <Button disabled={busy || !name.trim()} onClick={async () => { setBusy(true); try { await onCopy(name.trim(), picked) } catch { /* toast済み */ } finally { setBusy(false) } }}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}コピーを作る
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function MoveDialog({ open, onOpenChange, currentCompanyId, onMove }: { open: boolean; onOpenChange: (v: boolean) => void; currentCompanyId: number; onMove: (companyId: number) => Promise<void> }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Array<{ id: number; name: string; store_count: number; sheets: Array<{ name: string }> }> | null>(null)
  async function search() {
    if (!q.trim()) return
    setHits(await api(`/api/pages/companies?q=${encodeURIComponent(q.trim())}`).catch(() => []) as typeof hits)
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>別のページグループに移す</DialogTitle>
          <DialogDescription>取り込みでページグループのまとめ方が違っていたときに使います。見せる会員は移す先のページグループにも追加します。元のページグループに専用ページが無くなると、そのページグループは消えます。</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && search()} placeholder="移す先のページグループ名・ページ名・店舗名" />
          <Button variant="outline" onClick={search}><Search className="h-4 w-4" /></Button>
        </div>
        <div className="max-h-72 overflow-y-auto">
          {hits?.filter((h) => h.id !== currentCompanyId).map((h) => (
            <div key={h.id} className="flex items-center gap-2 border-b py-2 text-sm last:border-b-0">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{h.name}</div>
                <div className="truncate text-xs text-muted-foreground">店舗 {h.store_count}・{h.sheets.map((x) => x.name).join('、')}</div>
              </div>
              <Button size="sm" variant="outline" onClick={() => onMove(h.id)}>ここに移す</Button>
            </div>
          ))}
          {hits && hits.filter((h) => h.id !== currentCompanyId).length === 0 && <p className="py-2 text-sm text-muted-foreground">見つかりませんでした</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>やめる</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
