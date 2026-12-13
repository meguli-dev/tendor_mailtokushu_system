'use client'

import Link from 'next/link'
import { SearchBox, Spinner, useSearchList } from '@/components/pages/search-list'
import { cn } from '@/lib/utils'
import type { listStores } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof listStores>>

export default function StoresPage() {
  const { q, setQ, data, load } = useSearchList<Data>('/api/pages/orgs/stores')
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h1 className="text-2xl font-bold">店舗</h1>
        <p className="text-sm text-muted-foreground">店舗を選ぶと、その店舗が発注するときに見えている専用ページと単価が出ます。問い合わせの電話を受けたときなどに使います。</p>
      </div>
      <SearchBox q={q} setQ={setQ} onSearch={load} placeholder="店舗名・都道府県・会社名・専用ページ名・会員IDで探す" />
      <div className="rounded-lg border bg-background">
        {!data && <Spinner />}
        {data?.stores.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">見つかりませんでした。会社の登録がまだのときは「会社」から登録してください。</p>}
        {data?.stores.map((s) => (
          <Link key={s.id} href={`/pages/stores/${s.customer_id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-3 last:border-b-0 hover:bg-muted/40">
            <div className="min-w-[220px] flex-1">
              <div className={cn('font-medium', s.gone && 'text-muted-foreground')}>{s.name}{s.gone && <span className="ml-2 rounded-full border px-1.5 text-xs font-normal">無効</span>}</div>
              <div className="text-xs text-muted-foreground">{s.pref ? `${s.pref}・` : ''}会員 {s.customer_id}</div>
            </div>
            <div className="max-w-[360px] truncate text-xs text-muted-foreground">{s.org_name}</div>
            <div className="w-24 text-right text-sm">ページ {s.login_pages}</div>
          </Link>
        ))}
      </div>
      {data && <p className="text-xs text-muted-foreground">{data.total.toLocaleString()}店舗{data.total > data.stores.length ? `（上位 ${data.stores.length}件を表示。絞り込んでください）` : ''}</p>}
    </div>
  )
}
