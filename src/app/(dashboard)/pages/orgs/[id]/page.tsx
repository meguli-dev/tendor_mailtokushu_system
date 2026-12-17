'use client'

import Link from 'next/link'
import { use, useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Building2, Check, ChevronRight, Loader2, Pencil, Plus, Store } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/pages/search-list'
import { api, Crumbs, selectClass, sheetHref } from '@/components/pages/shared'
import { OrgTypeBadge } from '@/components/pages/org-type'
import { RepSetter } from '@/components/pages/sales-rep'
import { cn } from '@/lib/utils'
import type { hqOverview, orgDetail } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof orgDetail>>
type Page = Pick<Data['pages'][number], 'sheet_id' | 'name' | 'hidden' | 'applied' | 'disabled'>
type Hqs = Awaited<ReturnType<typeof hqOverview>>['hqs']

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

/** 店舗の下にぶら下げて出す専用ページ（企業 → 店舗 → 専用ページ） */
function PagesUnder({ pages, from, label = '専用ページ' }: { pages: Page[]; from: { href: string; label: string }; label?: string }) {
  return (
    <div className="ml-5 mt-1.5 flex flex-wrap items-center gap-1.5 border-l-2 pl-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      {pages.map((p) => <PageChip key={p.sheet_id} p={p} from={from} />)}
      {pages.length === 0 && <span className="text-xs text-muted-foreground">なし</span>}
    </div>
  )
}

/** この企業の本部（フランチャイズ本部）を決める・変える・外す */
function ParentSetter({ parent, onSave }: { parent: { id: number; name: string } | null; onSave: (p: { id?: number; name?: string } | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false)
  const [hqs, setHqs] = useState<Hqs | null>(null)
  const [pick, setPick] = useState('')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (editing && !hqs) api<{ hqs: Hqs }>('/api/pages/orgs/hq', { silent: true }).then((r) => setHqs(r.hqs)).catch(() => setHqs([])) }, [editing, hqs])
  const run = async (p: { id?: number; name?: string } | null) => { setBusy(true); try { await onSave(p); setEditing(false); setPick(''); setName('') } catch { /* toast済み */ } finally { setBusy(false) } }
  if (!editing) return (
    <p className="text-sm text-muted-foreground">
      {parent ? <>本部：<Link href={`/pages/orgs/${parent.id}`} className="text-foreground hover:underline">{parent.name}</Link></> : '本部：なし'}
      <button className="ml-3 underline underline-offset-2 hover:text-foreground" onClick={() => setEditing(true)}>{parent ? '本部を変える' : '本部を決める'}</button>
    </p>
  )
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-background p-3 text-sm">
      <span>本部</span>
      <select className={cn(selectClass, 'h-8 w-56')} value={pick} onChange={(e) => setPick(e.target.value)}>
        <option value="">{hqs ? '選んでください' : '読み込み中…'}</option>
        {hqs?.filter((h) => h.id !== parent?.id).map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        <option value="new">新しい本部を追加</option>
      </select>
      {pick === 'new' && <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="本部の名前" className="h-8 w-56" />}
      <Button size="sm" disabled={busy || !pick || (pick === 'new' && !name.trim())} onClick={() => run(pick === 'new' ? { name: name.trim() } : { id: Number(pick) })}>決める</Button>
      {parent && <Button size="sm" variant="outline" disabled={busy} onClick={() => run(null)}>本部から外す</Button>}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(false)}>やめる</Button>
    </div>
  )
}

export default function OrgPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const [d, setD] = useState<Data | null>(null)
  const router = useRouter()
  const [q, setQ] = useState('')
  const [kq, setKq] = useState('')
  const [adding, setAdding] = useState(false)
  const load = useCallback(() => api<Data>(`/api/pages/orgs/${id}`).then(setD).catch(() => {}), [id])
  useEffect(() => { load() }, [load])
  if (!d) return <Spinner />

  const patch = async (json: unknown) => setD(await api<Data>(`/api/pages/orgs/${id}`, { method: 'PATCH', json }))
  const from = { href: `/pages/orgs/${id}`, label: d.org.name }
  const pageOf = new Map(d.pages.map((p) => [p.sheet_id, p]))
  const stores = d.stores.filter((s) => s.status === 'ok' && (!q.trim() || `${s.name} ${s.pref ?? ''} ${s.customer_id}`.toLowerCase().includes(q.trim().toLowerCase())))
  const loginsWithPages = d.logins.length > 1
  const unassigned = d.unassigned_sheet_ids.map((i) => pageOf.get(i)!).filter(Boolean)
  const isHq = d.org.type === 'hq'
  const kidPagesOf = (c: Data['children'][number]) => [...c.stores.flatMap((x) => x.pages), ...c.unassigned]
  const kids = d.children.filter((c) => !kq.trim() || `${c.name} ${c.stores.map((x) => x.name).join(' ')} ${kidPagesOf(c).map((p) => p.name).join(' ')}`.toLowerCase().includes(kq.trim().toLowerCase()))
  // ページグループ（自分の分＋下の企業の分）
  const groups = [...new Map([...d.pages.map((p) => [p.group_id, p.group_name] as const), ...d.children.flatMap((c) => c.groups.map((g) => [g.id, g.name] as const))]).entries()]
  const liveStores = d.stores.filter((s) => s.status === 'ok' && !s.gone).length
  const allPages = new Set([...d.pages.map((p) => p.sheet_id), ...d.children.flatMap((c) => kidPagesOf(c).map((p) => p.sheet_id))]).size

  async function addPage() {
    setAdding(true)
    try {
      const c = await api<{ id: number }>('/api/pages/companies', { method: 'POST', json: { name: d!.org.name, customer_ids: d!.logins.filter((l) => !l.gone).map((l) => l.customer_id) } })
      toast.success('ページグループを追加しました。続けて、専用ページを作ってください')
      router.push(`/pages/companies/${c.id}`)
    } catch { setAdding(false) }
  }

  return (
    <div className="space-y-5">
      <Crumbs items={[{ href: '/pages/orgs', label: '企業' }, ...(d.parent ? [{ href: `/pages/orgs/${d.parent.id}`, label: d.parent.name }] : []), { label: d.org.name }]} />
      <div className="space-y-1">
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold">
          <EditableName value={d.org.name} onSave={(name) => patch({ name })} />
          <OrgTypeBadge type={d.org.type} className="text-sm" />
        </h1>
        <p className="text-sm text-muted-foreground">
          {isHq ? `企業 ${d.children.length}・店舗 ${liveStores + d.children.reduce((a, c) => a + c.stores.length, 0)}・専用ページ ${allPages}` : `${d.org.pattern}・店舗 ${liveStores}・専用ページ ${d.pages.length}`}
        </p>
        {!isHq && <ParentSetter parent={d.parent} onSave={(parent) => patch({ parent })} />}
        <RepSetter key={`${d.org.id}-${d.sales.rep}`} orgId={d.org.id} sales={d.sales} isHq={isHq} onSaved={setD} />
      </div>

      {/* 同じ種類の知らせは1つにまとめる */}
      {(['same', 'agent'] as const).map((kind) => {
        const hs = d.hints.filter((h) => (h.kind === 'agent') === (kind === 'agent'))
        if (!hs.length) return null
        return (
          <div key={kind} className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
            {kind === 'agent' ? 'この企業は、ほかの企業の代わりに発注している（代行）かもしれません。' : `ほかに、同じ企業かもしれない登録があります${hs.length > 1 ? `（${hs.length}件）` : ''}。`}
            {hs.every((h) => h.status === 'escalated') ? '（平岡に連携済み）' : <>　<Link href="/pages/inbox" className="underline">確認待ちで見る</Link></>}
          </div>
        )
      })}

      {isHq && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">この本部の企業</h2>
            {d.children.length > 12 && <Input value={kq} onChange={(e) => setKq(e.target.value)} placeholder="企業名・店舗名・ページ名で絞り込む" className="h-8 w-64" />}
          </div>
          {kids.length === 0 && <p className="rounded-lg border bg-background p-6 text-center text-sm text-muted-foreground">{d.children.length ? '見つかりませんでした。' : 'まだ企業がありません。企業の画面で「本部を決める」から、この本部を選んでください。'}</p>}
          <div className="space-y-3">
            {kids.map((c) => (
              <div key={c.id} className="rounded-lg border bg-background">
                <Link href={`/pages/orgs/${c.id}`} className="flex items-center gap-2 border-b bg-muted/40 px-4 py-2.5 hover:bg-muted">
                  <Building2 className="h-4 w-4 text-muted-foreground" />
                  <span className="flex-1 font-medium">{c.name}</span>
                  <span className="text-xs text-muted-foreground">店舗 {c.stores.length}・専用ページ {c.page_count}</span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground" />
                </Link>
                {c.stores.length === 0 && <p className="px-4 py-3 text-sm text-muted-foreground">店舗がありません。</p>}
                {c.stores.map((st) => (
                  <div key={st.id} className="border-b px-4 py-3 pl-8 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Store className="h-4 w-4 text-muted-foreground" />
                      <Link href={`/pages/stores/${st.customer_id}`} className="font-medium hover:underline">{st.name}</Link>
                      <span className="text-xs text-muted-foreground">{st.pref ? `${st.pref}・` : ''}発注する会員 {st.customer_id}</span>
                    </div>
                    <PagesUnder pages={st.pages} from={from} />
                  </div>
                ))}
                {c.unassigned.length > 0 && (
                  <div className="border-t px-4 py-3 pl-8">
                    <div className="text-sm text-muted-foreground">どの店舗のページか決められなかったもの</div>
                    <PagesUnder pages={c.unassigned} from={from} />
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {(!isHq || d.stores.length > 0) && (
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{isHq ? '本部じたいの店舗と専用ページ' : '店舗と専用ページ'}</h2>
          {d.stores.length > 12 && <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="店舗名で絞り込む" className="h-8 w-56" />}
        </div>
        <div className="rounded-lg border bg-background">
          {stores.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">店舗がありません。</p>}
          {stores.map((s) => (
            <div key={s.id} className="border-b px-4 py-3 last:border-b-0">
              <div className="flex flex-wrap items-center gap-2">
                <Store className="h-4 w-4 text-muted-foreground" />
                <span className={cn('font-medium', s.gone && 'text-muted-foreground')}>
                  <EditableName value={s.name} onSave={(name) => patch({ store: { id: s.id, name } })} />
                  {s.gone && <span className="ml-2 rounded-full border px-1.5 text-xs font-normal">無効（容器ナビにありません）</span>}
                </span>
                <span className="text-xs text-muted-foreground">
                  {s.pref ? `${s.pref}・` : ''}発注する会員 {s.customer_id}
                </span>
                <Link href={`/pages/stores/${s.customer_id}`} className="ml-auto inline-flex items-center gap-0.5 text-sm text-muted-foreground hover:text-foreground hover:underline">店舗の画面を開く<ChevronRight className="h-4 w-4" /></Link>
              </div>
              <PagesUnder pages={s.sheet_ids.map((i) => pageOf.get(i)).filter((p): p is NonNullable<typeof p> => !!p)} from={from} />
            </div>
          ))}
        </div>
      </section>
      )}

      {unassigned.length > 0 && (
        <section className="space-y-2">
          <h2 className="font-semibold">どの店舗のページか決められなかったもの</h2>
          <p className="text-xs text-muted-foreground">この企業の会員には見えていますが、どの店舗のページか名前から決められなかったものです。</p>
          <div className="flex flex-wrap gap-1.5 rounded-lg border bg-background p-4">{unassigned.map((p) => <PageChip key={p.sheet_id} p={p} from={from} />)}</div>
        </section>
      )}

      <section className="space-y-2">
        <h2 className="font-semibold">専用ページを追加・まとめて直す</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          {groups.map(([gid, name]) => <Link key={gid} href={`/pages/companies/${gid}`} className="rounded-md border bg-background px-3 py-1.5 hover:bg-muted">{name} の専用ページを開く</Link>)}
          {!isHq && d.logins.some((l) => !l.gone) && (
            <Button variant="outline" size="sm" disabled={adding} onClick={addPage}>
              {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}この企業の専用ページを追加
            </Button>
          )}
        </div>
        {isHq && groups.length === 0 && <p className="text-xs text-muted-foreground">専用ページは、下の企業を開いて追加します。</p>}
      </section>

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
