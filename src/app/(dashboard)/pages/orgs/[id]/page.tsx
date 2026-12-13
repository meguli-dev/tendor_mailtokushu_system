'use client'

import Link from 'next/link'
import { use, useCallback, useEffect, useState } from 'react'
import { Check, Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/pages/search-list'
import { api, Crumbs, sheetHref } from '@/components/pages/shared'
import { cn } from '@/lib/utils'
import type { orgDetail } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof orgDetail>>
type Page = Data['pages'][number]

function PageChip({ p, from }: { p: Page; from: { href: string; label: string } }) {
  return (
    <Link href={sheetHref(p.sheet_id, from)}
      className={cn('inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-sm hover:bg-muted', (p.disabled || p.hidden) && 'text-muted-foreground')}>
      {p.name}
      {p.disabled && <span className="rounded-full border px-1.5 text-xs">無効</span>}
      {!p.disabled && p.hidden && <span className="rounded-full border px-1.5 text-xs">非表示</span>}
      {!p.applied && <span className="rounded-full border px-1.5 text-xs">下書き</span>}
    </Link>
  )
}

function EditableName({ value, onSave, className }: { value: string; onSave: (v: string) => Promise<void>; className?: string }) {
  const [editing, setEditing] = useState(false)
  const [v, setV] = useState(value)
  if (!editing) return (
    <span className={cn('group inline-flex items-center gap-1.5', className)}>
      {value}
      <button aria-label="名前を修正" className="text-muted-foreground opacity-0 hover:text-foreground group-hover:opacity-100" onClick={() => { setV(value); setEditing(true) }}><Pencil className="h-3.5 w-3.5" /></button>
    </span>
  )
  const save = async () => { if (v.trim() && v.trim() !== value) await onSave(v.trim()); setEditing(false) }
  return (
    <span className="inline-flex items-center gap-1">
      <Input autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') setEditing(false) }} className="h-8 w-72" />
      <Button size="sm" variant="outline" onClick={save}><Check className="h-4 w-4" /></Button>
    </span>
  )
}

export default function OrgPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [d, setD] = useState<Data | null>(null)
  const [q, setQ] = useState('')
  const load = useCallback(() => api<Data>(`/api/pages/orgs/${id}`).then(setD).catch(() => {}), [id])
  useEffect(() => { load() }, [load])
  if (!d) return <Spinner />

  const patch = async (json: unknown) => setD(await api<Data>(`/api/pages/orgs/${id}`, { method: 'PATCH', json }))
  const from = { href: `/pages/orgs/${id}`, label: d.org.name }
  const pageOf = new Map(d.pages.map((p) => [p.sheet_id, p]))
  const stores = d.stores.filter((s) => s.status === 'ok' && (!q.trim() || `${s.name} ${s.pref ?? ''} ${s.customer_id}`.toLowerCase().includes(q.trim().toLowerCase())))
  const loginsWithPages = d.logins.length > 1
  const unassigned = d.unassigned_sheet_ids.map((i) => pageOf.get(i)!).filter(Boolean)
  const groups = [...new Map(d.pages.map((p) => [p.group_id, p.group_name])).entries()]

  return (
    <div className="space-y-5">
      <Crumbs items={[{ href: '/pages/orgs', label: '会社' }, { label: d.org.name }]} />
      <div className="space-y-1">
        <h1 className="text-2xl font-bold"><EditableName value={d.org.name} onSave={(name) => patch({ name })} /></h1>
        <p className="text-sm text-muted-foreground">
          {d.org.pattern}{d.org.hq_name ? `・本部 ${d.org.hq_name}` : ''}・店舗 {d.stores.filter((s) => s.status === 'ok' && !s.gone).length}・専用ページ {d.pages.length}
        </p>
      </div>

      {d.hints.map((h) => (
        <div key={h.id} className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {h.kind === 'agent' ? 'この会社は、ほかの会社の代わりに発注している（代行）かもしれません。' : 'ほかに、同じ会社かもしれない登録があります。'}
          {h.status === 'escalated' ? '（平岡に連携済み）' : <>　<Link href="/pages/inbox" className="underline">確認待ちで見る</Link></>}
        </div>
      ))}

      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">店舗と専用ページ</h2>
          {d.stores.length > 12 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="店舗名で絞り込む" className="h-8 w-56" />}
        </div>
        <div className="rounded-lg border bg-background">
          {stores.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">店舗がありません。</p>}
          {stores.map((s) => (
            <div key={s.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b px-4 py-3 last:border-b-0">
              <div className="min-w-[220px] flex-1">
                <div className={cn('font-medium', s.gone && 'text-muted-foreground')}>
                  <EditableName value={s.name} onSave={(name) => patch({ store: { id: s.id, name } })} />
                  {s.gone && <span className="ml-2 rounded-full border px-1.5 text-xs font-normal">無効（容器ナビにありません）</span>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {s.pref ? `${s.pref}・` : ''}<Link href={`/pages/stores/${s.customer_id}`} className="hover:underline">発注する会員 {s.customer_id}</Link>
                </div>
              </div>
              <div className="flex max-w-[640px] flex-wrap justify-end gap-1.5">
                {s.sheet_ids.map((i) => pageOf.get(i)).filter(Boolean).map((p) => <PageChip key={p!.sheet_id} p={p!} from={from} />)}
                {s.sheet_ids.length === 0 && <span className="text-xs text-muted-foreground">専用ページなし</span>}
              </div>
            </div>
          ))}
        </div>
      </section>

      {unassigned.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">会社のページ（店舗未割り当て）</h2>
          <p className="text-xs text-muted-foreground">この会社の会員には見えていますが、どの店舗のページか名前から決められなかったものです。</p>
          <div className="flex flex-wrap gap-1.5 rounded-lg border bg-background p-4">{unassigned.map((p) => <PageChip key={p.sheet_id} p={p} from={from} />)}</div>
        </section>
      )}

      {groups.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">専用ページを追加・まとめて直す</h2>
          <div className="flex flex-wrap gap-2 text-sm">
            {groups.map(([gid, name]) => <Link key={gid} href={`/pages/companies/${gid}`} className="rounded-md border bg-background px-3 py-1.5 hover:bg-muted">{name} の専用ページを開く</Link>)}
          </div>
        </section>
      )}

      {loginsWithPages && (
        <section className="space-y-2">
          <h2 className="font-semibold">発注する会員（容器ナビのログイン）</h2>
          <div className="rounded-lg border bg-background">
            {d.logins.map((l) => (
              <Link key={l.customer_id} href={`/pages/stores/${l.customer_id}`} className="flex flex-wrap items-center gap-x-4 border-b px-4 py-2 text-sm last:border-b-0 hover:bg-muted/40">
                <span className={cn('min-w-[220px] flex-1', l.gone && 'text-muted-foreground')}>{[l.comp_name, l.department].filter(Boolean).join(' ') || `会員 ${l.customer_id}`}{l.gone && '（退会）'}</span>
                <span className="text-xs text-muted-foreground">会員 {l.customer_id}</span>
                <span className="w-16 text-right">店舗 {l.store_count}</span>
                <span className="w-20 text-right">ページ {l.page_count}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}
