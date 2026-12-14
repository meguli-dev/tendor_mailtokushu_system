'use client'

import { use, useEffect, useState } from 'react'
import Link from 'next/link'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/pages/search-list'
import { toast } from 'sonner'
import { api, Crumbs, EditLink, selectClass, sheetHref, StatusBadge, storeLabel, yen } from '@/components/pages/shared'
import type { storeDetail } from '@/lib/dp/views'
import type { placeOfLogin } from '@/lib/org/service'

type Detail = Awaited<ReturnType<typeof storeDetail>> & { place: Awaited<ReturnType<typeof placeOfLogin>> }

export default function StoreDetailPage({ params }: { params: Promise<{ cid: string }> }) {
  const { cid } = use(params)
  const [d, setD] = useState<Detail | null>(null)
  const [filter, setFilter] = useState('')
    useEffect(() => { api<Detail>(`/api/pages/stores/${cid}`).then(setD).catch(() => {}) }, [cid])
  const [saving, setSaving] = useState<number | null>(null)
  async function setPriceList(companyId: number, priceListId: number) {
    setSaving(companyId)
    try {
      await api(`/api/pages/companies/${companyId}`, { method: 'POST', json: { action: 'update_store', customer_id: Number(cid), price_list_id: priceListId } })
      setD(await api<Detail>(`/api/pages/stores/${cid}`))
      toast.success('価格グループを変えました。専用ページを容器ナビに反映すると、単価が変わります')
    } catch { /* toast済み */ } finally { setSaving(null) }
  }
  if (!d) return <Spinner />

  const words = filter.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
  const hit = (s: string) => words.every((w) => s.normalize('NFKC').toLowerCase().includes(w))
  const sheets = d.sheets.map((s) => ({ ...s, lines: words.length ? s.lines.filter((l) => hit(`${l.name} ${l.maker_code ?? ''}`)) : s.lines }))
    .filter((s) => !words.length || s.lines.length > 0)
  const name = storeLabel(d.customer)
  const back = { href: `/pages/stores/${cid}`, label: name }

  return (
    <div className="space-y-4">
      {/* 本部 → 会社 → 店舗 の順に戻れるようにする。会社に入っていない会員は、店舗一覧から */}
      <Crumbs items={d.place
        ? [{ href: '/pages/orgs', label: '会社' }, ...(d.place.parent ? [{ href: `/pages/orgs/${d.place.parent.id}`, label: d.place.parent.name }] : []), { href: `/pages/orgs/${d.place.org.id}`, label: d.place.org.name }, { label: name }]
        : [{ href: '/pages/stores', label: '店舗' }, { label: name }]} />
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">{name}</h1>
        <p className="text-sm text-muted-foreground">会員 {d.customer.customer_id}{d.customer.pref ? `・${d.customer.pref}` : ''}・見えているページ {d.sheets.filter((s) => !s.hidden).length}{d.sheets.some((s) => s.hidden) ? `（ほかに非表示 ${d.sheets.filter((s) => s.hidden).length}）` : ''}</p>
        {d.place && d.place.stores.length > 1 && <p className="text-sm text-muted-foreground">この会員（ログイン）で発注する店舗：{d.place.stores.join('、')}。専用ページは会員ごとに見せるので、これらの店舗で共通です。</p>}
      </div>

      <section className="space-y-2">
        <h2 className="font-semibold">価格グループ</h2>
        <p className="text-xs text-muted-foreground">この店舗（会員）に、どの価格グループの単価を出すかを決めます。変えたあと、専用ページを容器ナビに反映すると単価が変わります。</p>
        <div className="rounded-lg border bg-background">
          {d.companies.length === 0 && <p className="p-4 text-sm text-muted-foreground">専用ページを見せていないので、価格グループはありません。</p>}
          {d.companies.map((c) => (
            <div key={c.company_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-2.5 last:border-b-0">
              <Link href={`/pages/companies/${c.company_id}`} className="min-w-[200px] flex-1 text-sm font-medium hover:underline">{c.name}</Link>
              {c.role === 'hq' && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">本部</span>}
              <select className={selectClass + ' h-8 w-52'} value={c.price_list_id ?? ''} disabled={saving === c.company_id || c.price_lists.length <= 1}
                onChange={(e) => setPriceList(c.company_id, Number(e.target.value))}>
                {c.price_lists.map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_default && p.name !== '標準' ? '（標準）' : ''}</option>)}
              </select>
              <Link href={`/pages/companies/${c.company_id}/prices`} className="text-xs text-muted-foreground hover:text-foreground hover:underline">
                {c.price_lists.length <= 1 ? '価格グループを追加する' : '価格グループの単価を見る'}
              </Link>
            </div>
          ))}
        </div>
      </section>

      {d.sheets.length > 3 && <Input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="この店舗の商品を絞り込む（商品名・型番）" />}

      {d.sheets.length === 0 && <p className="rounded-lg border bg-background p-6 text-center text-sm text-muted-foreground">この店舗に見せているページはありません。</p>}
      {sheets.map((sh) => (
        <div key={sh.sheet_id} className={`rounded-lg border bg-background ${sh.hidden ? 'opacity-60' : ''}`}>
          <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
            <Link href={sheetHref(sh.sheet_id, back)} className="font-medium hover:underline">{sh.sheet_name}</Link>
            <StatusBadge status={sh.status} />
            {sh.hidden && <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">非表示</span>}
            <span className="ml-auto text-xs text-muted-foreground">{sh.company_name}{sh.price_list !== '標準' ? `・価格グループ「${sh.price_list}」` : ''}・商品 {sh.lines.length}</span>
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
