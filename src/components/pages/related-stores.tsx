'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Check, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/components/pages/shared'
import { cn } from '@/lib/utils'
import type { relatedOf } from '@/lib/org/service'

type Data = Awaited<ReturnType<typeof relatedOf>>

/** この専用ページの会社と、その会社の会員・店舗。見せている会員には印、まだの会員はここから追加できる */
export function RelatedStores({ customerIds, onAdd }: { customerIds: number[]; onAdd: (customerId: number) => Promise<void> }) {
  const [d, setD] = useState<Data | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const key = customerIds.join(',')
  useEffect(() => {
    if (!key) return
    let alive = true
    api<Data>(`/api/pages/orgs/related?customers=${key}`, { silent: true }).then((r) => { if (alive) setD(r) }).catch(() => {})
    return () => { alive = false }
  }, [key])
  if (!key || !d || d.orgs.length === 0) return null
  const shown = new Set(customerIds)
  return (
    <section className="space-y-2">
      <div>
        <h2 className="font-semibold">この会社の店舗</h2>
        <p className="text-xs text-muted-foreground">専用ページを見せている会員と同じ会社の、会員と店舗です。まだ見せていない会員は、ここから追加できます。</p>
      </div>
      {d.orgs.map((o) => (
        <div key={o.id} className="rounded-lg border bg-background">
          <div className="flex items-center justify-between border-b bg-muted/40 px-4 py-2 text-sm">
            <Link href={`/pages/orgs/${o.id}`} className="font-medium hover:underline">{o.name}</Link>
            <span className="text-xs text-muted-foreground">会員 {o.members.length}・見せている {o.members.filter((m) => shown.has(m.customer_id)).length}</span>
          </div>
          {o.members.map((m) => (
            <div key={m.customer_id} className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-4 py-2 text-sm last:border-b-0">
              <div className="min-w-[220px] flex-1">
                <div className={cn('font-medium', m.gone && 'text-muted-foreground')}>{m.name}{m.gone && '（退会）'}<span className="ml-2 text-xs font-normal text-muted-foreground">会員 {m.customer_id}{m.pref ? `・${m.pref}` : ''}</span></div>
                {(m.stores.length > 1 || (m.stores.length === 1 && m.stores[0] !== m.name)) && (
                  <div className="text-xs text-muted-foreground">店舗 {m.stores.length}：{m.stores.slice(0, 6).join('、')}{m.stores.length > 6 ? ` ほか${m.stores.length - 6}` : ''}</div>
                )}
              </div>
              {shown.has(m.customer_id)
                ? <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><Check className="h-3.5 w-3.5" />見せている</span>
                : <Button size="sm" variant="outline" disabled={busy !== null || m.gone} onClick={async () => { setBusy(m.customer_id); try { await onAdd(m.customer_id) } finally { setBusy(null) } }}><Plus className="h-3.5 w-3.5" />追加</Button>}
            </div>
          ))}
        </div>
      ))}
    </section>
  )
}
