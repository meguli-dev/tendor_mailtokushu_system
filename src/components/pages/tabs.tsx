'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { Building2, Inbox, Package, Store } from 'lucide-react'
import { cn } from '@/lib/utils'

const TABS = [
  // ページグループ（/pages・/pages/companies）と修正画面（/pages/sheets）は、企業から入る画面なので「企業」を光らせる
  { href: '/pages/orgs', label: '企業', icon: Building2, match: (p: string) => p.startsWith('/pages/orgs') || p === '/pages' || p.startsWith('/pages/companies') || p.startsWith('/pages/sheets') },
  { href: '/pages/stores', label: '店舗', icon: Store, match: (p: string) => p.startsWith('/pages/stores') },
  { href: '/pages/products', label: '商品', icon: Package, match: (p: string) => p.startsWith('/pages/products') },
  { href: '/pages/inbox', label: '確認待ち', icon: Inbox, match: (p: string) => p.startsWith('/pages/inbox') },
]

/** 専用ページの子タブ（企業〔本部 → 企業 → 店舗〕・店舗・商品から探す・確認待ち）。専用ページは企業・店舗の画面から開く */
export function PagesTabs() {
  const path = usePathname()
  // 企業・店舗・商品の画面から修正画面に来たときは、来たほうのタブを光らせる
  const from = useSearchParams().get('from')
  const p = path.startsWith('/pages/sheets') && from?.startsWith('/pages/') ? from : path
  const [waiting, setWaiting] = useState(0)
  useEffect(() => {
    fetch('/api/pages/orgs/counts').then((r) => (r.ok ? r.json() : null))
      .then((c) => setWaiting(c ? c.pending_logins + c.pending_stores : 0)).catch(() => {})
  }, [path])
  return (
    <nav className="mb-4 flex gap-1 border-b">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href}
          className={cn('-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm',
            t.match(p) ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
          <t.icon className="h-4 w-4" />{t.label}
          {t.href === '/pages/inbox' && waiting > 0 && <span className="rounded-full bg-amber-500 px-1.5 text-xs font-medium text-white">{waiting}</span>}
        </Link>
      ))}
    </nav>
  )
}
