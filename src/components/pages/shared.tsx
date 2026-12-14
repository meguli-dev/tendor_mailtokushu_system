'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Pencil } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { SheetStatus } from '@/lib/dp/service'

export { api, fmtDateTime, selectClass } from '@/components/common/utils'

export const STATUS_LABEL: Record<SheetStatus, string> = { draft: '下書き', applied: '反映済み', changed: '未反映の変更あり' }

export function StatusBadge({ status }: { status: SheetStatus }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-xs',
      status === 'applied' && 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
      status === 'changed' && 'border-amber-300 bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
      status === 'draft' && 'text-muted-foreground')}>
      {STATUS_LABEL[status]}
    </span>
  )
}

export const PAGE_STEPS = ['商品を追加', '確定', 'Bカートに反映']
export const PRICE_STEPS = ['価格グループを追加', '料金を入力', '会員に割り当て', '専用ページに反映']
export function Steps({ current, steps = PAGE_STEPS }: { current: number; steps?: string[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      {steps.map((s, i) => (
        <li key={s} className="flex items-center gap-2">
          <span className={cn('flex h-5 w-5 items-center justify-center rounded-full border', i + 1 === current && 'border-primary bg-primary text-primary-foreground', i + 1 < current && 'border-primary text-primary')}>{i + 1}</span>
          <span className={cn(i + 1 === current && 'font-medium text-foreground')}>{s}</span>
          {i < steps.length - 1 && <span className="text-muted-foreground/50">›</span>}
        </li>
      ))}
    </ol>
  )
}

type GroupPlace = { org: { id: number; name: string } | null; parent: { id: number; name: string } | null } | null

/** ページグループの手前に出すパンくず：企業 / 本部 / 企業。置き場所が1つに決まらないときは一覧（ページグループ）に戻す */
export function useGroupCrumbs(companyId: number | string | null | undefined) {
  const [place, setPlace] = useState<GroupPlace | undefined>(undefined)
  useEffect(() => {
    if (!companyId) return
    fetch(`/api/pages/companies/${companyId}/place`).then((r) => (r.ok ? r.json() : null)).then((d) => setPlace(d?.place ?? null)).catch(() => setPlace(null))
  }, [companyId])
  if (place === undefined) return []
  if (!place) return [{ href: '/pages', label: 'ページグループ' }]
  return [{ href: '/pages/orgs', label: '企業' },
    ...(place.parent ? [{ href: `/pages/orgs/${place.parent.id}`, label: place.parent.name }] : []),
    ...(place.org ? [{ href: `/pages/orgs/${place.org.id}`, label: place.org.name }] : [])]
}

export function Crumbs({ items }: { items: Array<{ href?: string; label: string }> }) {
  return (
    <nav className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
      {items.map((it, i) => (
        <span key={i} className="flex items-center gap-1">
          {it.href ? <Link href={it.href} className="hover:text-foreground hover:underline">{it.label}</Link> : <span className="text-foreground">{it.label}</span>}
          {i < items.length - 1 && <span>/</span>}
        </span>
      ))}
    </nav>
  )
}

export interface Me { id: number; name: string; role: 'admin' | 'sales'; can_apply: boolean }
export function useMe() {
  const [me, setMe] = useState<Me | null>(null)
  useEffect(() => { fetch('/api/pages/me').then((r) => (r.ok ? r.json() : null)).then(setMe).catch(() => setMe(null)) }, [])
  return me
}

/** 専用ページ（既存の専用ページ）の修正画面へのURL。from を付けると、修正画面の上部に戻り先が出る */
export function sheetHref(id: number, from?: { href: string; label: string }) {
  if (!from) return `/pages/sheets/${id}`
  return `/pages/sheets/${id}?from=${encodeURIComponent(from.href)}&fromLabel=${encodeURIComponent(from.label)}`
}

export function EditLink({ href, className }: { href: string; className?: string }) {
  return (
    <Link href={href} className={cn('inline-flex shrink-0 items-center gap-1 rounded-md border bg-background px-2.5 py-1 text-xs font-medium hover:bg-muted', className)}>
      <Pencil className="h-3 w-3" />修正する
    </Link>
  )
}

export const yen = (n: number | null | undefined) => (n == null ? '' : `${Number(n).toLocaleString('ja-JP')}円`)
export const storeLabel = (s: { comp_name: string; department?: string | null; customer_id?: number; id?: number }) =>
  [s.comp_name, s.department].filter(Boolean).join(' ') || `会員 ${s.customer_id ?? s.id}`
