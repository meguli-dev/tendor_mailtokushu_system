'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { ChevronRight, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { api, fmtDateTime, useMe } from '@/components/pages/shared'
import { SearchBox, Spinner } from '@/components/pages/search-list'
import { OrgTypeBadge, ORG_TYPE_LABEL } from '@/components/pages/org-type'
import type { counts, hqOverview, listOrgs, OrgType } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof listOrgs>>
type Counts = Awaited<ReturnType<typeof counts>>
type Hq = Awaited<ReturnType<typeof hqOverview>>
type Candidate = Hq['candidates'][number]

export default function OrgsPage() {
  const me = useMe()
  const [q, setQ] = useState('')
  const [type, setType] = useState<OrgType | ''>('')
  const [data, setData] = useState<Data | null>(null)
  const [c, setC] = useState<Counts | null>(null)
  const [hq, setHq] = useState<Hq | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (query: string, t: OrgType | '') => {
    setData(null)
    const sp = new URLSearchParams()
    if (query) sp.set('q', query)
    if (t) sp.set('type', t)
    setData(await api<Data>(`/api/pages/orgs${sp.size ? `?${sp}` : ''}`).catch(() => null))
  }, [])
  const loadHq = useCallback(() => api<Hq>('/api/pages/orgs/hq', { silent: true }).then(setHq).catch(() => {}), [])
  useEffect(() => {
    load('', '')
    loadHq()
    api<Counts>('/api/pages/orgs/counts', { silent: true }).then(setC).catch(() => {})
  }, [load, loadHq])

  async function sync(initial: boolean) {
    setBusy(true)
    const t = toast.loading('容器ナビの会員と配送先を読み込んでいます（容器ナビには書き込みません）')
    try {
      const r = await api<{ counts: Counts }>('/api/pages/orgs/sync', { method: 'POST', json: { initial }, silent: true })
      setC(r.counts)
      toast.success('読み込みました', { id: t })
      load(q.trim(), type); loadHq()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '読み込めませんでした', { id: t })
    } finally { setBusy(false) }
  }
  const pick = (t: OrgType | '') => { setType(t); load(q.trim(), t) }
  const empty = c && c.logins === 0
  const tally = data?.tally
  const filters: Array<{ key: OrgType | ''; label: string; n?: number }> = [
    { key: '', label: 'すべて', n: tally ? tally.hq + tally.multi + tally.single : undefined },
    { key: 'hq', label: ORG_TYPE_LABEL.hq, n: tally?.hq },
    { key: 'multi', label: ORG_TYPE_LABEL.multi, n: tally?.multi },
    { key: 'single', label: ORG_TYPE_LABEL.single, n: tally?.single },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">企業</h1>
          <p className="text-sm text-muted-foreground">本部（フランチャイズ）→ 企業 → 店舗の順に開きます。専用ページは、それぞれの行の右に出ます。</p>
        </div>
        {me?.role === 'admin' && !empty && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            {c?.synced_at && <span>最終読み込み {fmtDateTime(c.synced_at)}</span>}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => sync(false)}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}容器ナビから読み込む
            </Button>
          </div>
        )}
      </div>

      {empty ? (
        <div className="space-y-3 rounded-lg border bg-background p-6 text-sm">
          <p>まだ企業が登録されていません。容器ナビの今の会員を読み込んで、企業と店舗に登録します（数分かかります。容器ナビには書き込みません）。</p>
          {me?.role === 'admin'
            ? <Button disabled={busy} onClick={() => sync(true)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}今の会員を登録する</Button>
            : <p className="text-muted-foreground">管理者が最初の登録を行うと、ここに企業が並びます。</p>}
        </div>
      ) : (
        <>
          {hq && hq.candidates.length > 0 && <HqCandidates hq={hq} onDone={() => { loadHq(); load(q.trim(), type) }} />}
          <SearchBox q={q} setQ={setQ} onSearch={(v) => load(v, type)} placeholder="企業名・本部名・店舗名・専用ページ名・会員IDで探す" />
          <div className="flex flex-wrap gap-1.5">
            {filters.map((f) => (
              <button key={f.key} onClick={() => pick(f.key)}
                className={cn('rounded-full border px-3 py-1 text-sm', type === f.key ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:bg-muted')}>
                {f.label}{f.n !== undefined && <span className="ml-1.5 text-xs opacity-80">{f.n.toLocaleString()}</span>}
              </button>
            ))}
          </div>
          <div className="rounded-lg border bg-background">
            {!data && <Spinner />}
            {data?.orgs.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。</p>}
            {data?.orgs.map((o) => (
              <Link key={o.id} href={`/pages/orgs/${o.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3 last:border-b-0 hover:bg-muted/40">
                <div className="min-w-[220px] flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-medium">{o.name}<OrgTypeBadge type={o.type} /></div>
                  {o.sample.length > 0 && (o.type !== 'single') && (
                    <div className="truncate text-xs text-muted-foreground">{o.sample.join('、')}{(o.type === 'hq' ? o.members : o.stores) > o.sample.length ? ' ほか' : ''}</div>
                  )}
                </div>
                {o.type === 'hq' && <div className="w-24 text-right text-sm">企業 {o.members}</div>}
                <div className="w-20 text-right text-sm">店舗 {o.stores}</div>
                <div className="w-24 text-right text-sm">ページ {o.pages}</div>
                <ChevronRight className="h-4 w-4 text-muted-foreground" />
              </Link>
            ))}
          </div>
          {data && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{data.total.toLocaleString()}件{data.total > data.orgs.length ? `（上位 ${data.orgs.length}件を表示。絞り込んでください）` : ''}</span>
              {me?.role === 'admin' && <Link href="/pages" className="hover:underline">専用ページをページグループごとに一覧する（容器ナビからの取り込みもここ）</Link>}
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** 同じ専用ページを複数の企業に見せている → 同じフランチャイズかもしれない。人が決める */
function HqCandidates({ hq, onDone }: { hq: Hq; onDone: () => void }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="rounded-lg border border-amber-300 bg-amber-50 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <button className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left" onClick={() => setOpen(!open)}>
        <span>本部（フランチャイズ）の候補が {hq.candidates.length}件あります。同じ専用ページを、複数の企業に見せているものです。</span>
        <span className="shrink-0 underline">{open ? '閉じる' : '確認する'}</span>
      </button>
      {open && (
        <div className="border-t border-amber-300 bg-background text-foreground">
          {hq.candidates.map((c) => <CandidateRow key={c.group_id} c={c} onDone={onDone} />)}
        </div>
      )}
    </div>
  )
}

function CandidateRow({ c, onDone }: { c: Candidate; onDone: () => void }) {
  const [name, setName] = useState(c.group_name)
  const [busy, setBusy] = useState(false)
  async function answer(action: 'apply' | 'dismiss') {
    setBusy(true)
    try {
      const r = await api<{ moved: number }>('/api/pages/orgs/hq', { method: 'POST', json: { group_id: c.group_id, action, name: c.target ? null : name } })
      toast.success(action === 'apply' ? `${r.moved}社を「${c.target?.name ?? name}」の下にまとめました` : 'フランチャイズではない、と覚えました')
      onDone()
    } catch { /* toast済み */ } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-4 py-3 last:border-b-0">
      <div className="min-w-[240px] flex-1">
        <div className="font-medium">専用ページ「{c.group_name}」を見ている {c.total}社</div>
        <div className="truncate text-xs text-muted-foreground">
          {c.target ? `うち ${c.count}社が、まだ本部「${c.target.name}」の下に入っていません：` : ''}{c.sample.join('、')}{c.count > c.sample.length ? ' ほか' : ''}
        </div>
      </div>
      {c.target
        ? <span className="text-sm">本部「{c.target.name}」に追加</span>
        : <label className="flex items-center gap-2 text-sm">本部の名前<Input value={name} onChange={(e) => setName(e.target.value)} className="h-8 w-52" /></label>}
      <Button size="sm" disabled={busy || (!c.target && !name.trim())} onClick={() => answer('apply')}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}{c.count}社をまとめる</Button>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => answer('dismiss')}>フランチャイズではない</Button>
    </div>
  )
}
