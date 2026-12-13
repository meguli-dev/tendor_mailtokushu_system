'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { SearchBox, Spinner, useSearchList } from '@/components/pages/search-list'
import { api, fmtDateTime, useMe } from '@/components/pages/shared'
import type { counts, listOrgs } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof listOrgs>>
type Counts = Awaited<ReturnType<typeof counts>>

export default function OrgsPage() {
  const me = useMe()
  const { q, setQ, data, load } = useSearchList<Data>('/api/pages/orgs')
  const [c, setC] = useState<Counts | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api<Counts>('/api/pages/orgs/counts', { silent: true }).then(setC).catch(() => {}) }, [])

  async function sync(initial: boolean) {
    setBusy(true)
    const t = toast.loading('容器ナビの会員と配送先を読み込んでいます（容器ナビには書き込みません）')
    try {
      const r = await api<{ counts: Counts }>('/api/pages/orgs/sync', { method: 'POST', json: { initial }, silent: true })
      setC(r.counts)
      toast.success('読み込みました', { id: t })
      load(q.trim())
    } catch (e) {
      toast.error(e instanceof Error ? e.message : '読み込めませんでした', { id: t })
    } finally { setBusy(false) }
  }

  const empty = c && c.logins === 0
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold">会社</h1>
          <p className="text-sm text-muted-foreground">会社を選ぶと、その会社の店舗と、店舗ごとの専用ページが出ます。</p>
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
          <p>まだ会社が登録されていません。容器ナビの今の会員を読み込んで、会社と店舗に登録します（数分かかります。容器ナビには書き込みません）。</p>
          {me?.role === 'admin'
            ? <Button disabled={busy} onClick={() => sync(true)}>{busy && <Loader2 className="h-4 w-4 animate-spin" />}今の会員を登録する</Button>
            : <p className="text-muted-foreground">管理者が最初の登録を行うと、ここに会社が並びます。</p>}
        </div>
      ) : (
        <>
          <SearchBox q={q} setQ={setQ} onSearch={load} placeholder="会社名・店舗名・専用ページ名・会員IDで探す" />
          <div className="rounded-lg border bg-background">
            {!data && <Spinner />}
            {data?.orgs.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。</p>}
            {data?.orgs.map((o) => (
              <Link key={o.id} href={`/pages/orgs/${o.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3 last:border-b-0 hover:bg-muted/40">
                <div className="min-w-[220px] flex-1">
                  <div className="font-medium">{o.name}</div>
                  <div className="truncate text-xs text-muted-foreground">
                    {o.pattern}{o.hq_name ? `・本部 ${o.hq_name}` : ''}{o.stores > 1 && o.store_sample.length ? `・${o.store_sample.join('、')}${o.stores > o.store_sample.length ? ' ほか' : ''}` : ''}
                  </div>
                </div>
                <div className="w-20 text-right text-sm">店舗 {o.stores}</div>
                <div className="w-24 text-right text-sm">ページ {o.pages}</div>
              </Link>
            ))}
          </div>
          {data && <p className="text-xs text-muted-foreground">{data.total.toLocaleString()}社{data.total > data.orgs.length ? `（上位 ${data.orgs.length}件を表示。絞り込んでください）` : ''}</p>}
        </>
      )}
    </div>
  )
}
