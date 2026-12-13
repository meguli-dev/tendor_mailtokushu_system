'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Check, Loader2, Plus, Search } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/components/pages/shared'
import { cn } from '@/lib/utils'
import type { listOrgs, relatedOfGroup } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof relatedOfGroup>>
type Orgs = Awaited<ReturnType<typeof listOrgs>>

/** 会社を探して選ぶ（専用ページの会社がまだ決まっていないとき・変えるとき） */
function OrgChooser({ onPick }: { onPick: (orgId: number) => void }) {
  const [q, setQ] = useState('')
  const [hits, setHits] = useState<Orgs['orgs'] | null>(null)
  const [loading, setLoading] = useState(false)
  const search = async () => {
    if (!q.trim()) return
    setLoading(true)
    try { setHits((await api<Orgs>(`/api/pages/orgs?q=${encodeURIComponent(q.trim())}`)).orgs.slice(0, 30)) } catch { /* toast済み */ } finally { setLoading(false) }
  }
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); search() } }} placeholder="会社名・店舗名・会員IDで会社を探す" />
        <Button type="button" variant="outline" onClick={search} disabled={loading}>{loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}</Button>
      </div>
      {hits && (
        <div className="max-h-64 overflow-y-auto rounded-md border">
          {hits.length === 0 && <p className="p-3 text-sm text-muted-foreground">見つかりませんでした。</p>}
          {hits.map((o) => (
            <button key={o.id} type="button" className="flex w-full items-center justify-between gap-3 border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted/50" onClick={() => onPick(o.id)}>
              <span className="min-w-0"><span className="font-medium">{o.name}</span>{o.store_sample.length > 0 && <span className="ml-2 truncate text-xs text-muted-foreground">{o.store_sample.join('、')}</span>}</span>
              <span className="shrink-0 text-xs text-muted-foreground">店舗 {o.stores}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * この専用ページの会社と、その会社の会員・店舗。
 * 見せている会員には印、まだの会員はここから追加できる。会社が決まっていなければ、先に会社を選ぶ
 */
export function RelatedStores({ groupId, shownKey, onAdd, heading = true }: { groupId: number; shownKey: string; onAdd: (customerId: number) => Promise<void>; heading?: boolean }) {
  const [d, setD] = useState<Data | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const [changing, setChanging] = useState(false)
  const load = useCallback(() => api<Data>(`/api/pages/orgs/related?group=${groupId}`, { silent: true }).then(setD).catch(() => {}), [groupId])
  useEffect(() => { load() }, [load, shownKey])
  const pick = async (orgId: number) => {
    try { setD(await api<Data>('/api/pages/orgs/related', { method: 'POST', json: { group: groupId, org_id: orgId } })); setChanging(false) } catch { /* toast済み */ }
  }
  if (!d) return <div className="flex justify-center p-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
  return (
    <section className="space-y-2">
      {heading && (
        <div>
          <h2 className="font-semibold">この会社の店舗</h2>
          <p className="text-xs text-muted-foreground">この専用ページの会社の、会員と店舗です。まだ見せていない会員は、ここから追加できます。</p>
        </div>
      )}
      {(!d.org || changing) && (
        <div className="space-y-2 rounded-lg border bg-background p-4">
          <p className="text-sm">{d.org ? '会社を選び直します。' : 'この専用ページの会社がまだ決まっていません。先に会社を選んでください。'}</p>
          <OrgChooser onPick={pick} />
          {changing && <Button size="sm" variant="ghost" onClick={() => setChanging(false)}>やめる</Button>}
        </div>
      )}
      {!changing && d.orgs.map((o) => (
        <div key={o.id} className="rounded-lg border bg-background">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2 text-sm">
            <Link href={`/pages/orgs/${o.id}`} className="font-medium hover:underline">{o.name}</Link>
            <span className="flex items-center gap-3 text-xs text-muted-foreground">
              会員 {o.members.length}・見せている {o.members.filter((m) => m.shown).length}
              {o.id === d.org?.id && <button type="button" className="underline hover:text-foreground" onClick={() => setChanging(true)}>会社を変える</button>}
            </span>
          </div>
          {o.members.map((m) => (
            <div key={m.customer_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-sm last:border-b-0">
              <div className="min-w-[220px] flex-1">
                <div className={cn('font-medium', m.gone && 'text-muted-foreground')}>{m.name}{m.gone && '（退会）'}<span className="ml-2 text-xs font-normal text-muted-foreground">会員 {m.customer_id}{m.pref ? `・${m.pref}` : ''}</span></div>
                {(m.stores.length > 1 || (m.stores.length === 1 && m.stores[0] !== m.name)) && (
                  <div className="text-xs text-muted-foreground">店舗 {m.stores.length}：{m.stores.slice(0, 6).join('、')}{m.stores.length > 6 ? ` ほか${m.stores.length - 6}` : ''}</div>
                )}
              </div>
              {m.shown
                ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><Check className="h-3.5 w-3.5" />見せている</span>
                : <Button size="sm" variant="outline" disabled={busy !== null || m.gone} onClick={async () => { setBusy(m.customer_id); try { await onAdd(m.customer_id) } finally { setBusy(null) } }}><Plus className="h-3.5 w-3.5" />追加</Button>}
            </div>
          ))}
        </div>
      ))}
    </section>
  )
}
