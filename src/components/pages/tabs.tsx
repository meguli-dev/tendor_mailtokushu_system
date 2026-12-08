'use client'

import Link from 'next/link'
import { usePathname, useSearchParams } from 'next/navigation'
import { Building2, Package, Store } from 'lucide-react'
import { cn } from '@/lib/utils'

const TABS = [
  { href: '/pages', label: '企業', icon: Building2, match: (p: string) => p === '/pages' || p.startsWith('/pages/companies') || p.startsWith('/pages/sheets') },
  { href: '/pages/stores', label: '店舗', icon: Store, match: (p: string) => p.startsWith('/pages/stores') },
  { href: '/pages/products', label: '商品', icon: Package, match: (p: string) => p.startsWith('/pages/products') },
]

/** 専用ページの子タブ（企業から・店舗から・商品から探す） */
export function PagesTabs() {
  const path = usePathname()
  // 店舗・商品の画面から修正画面に来たときは、来たほうのタブを光らせる
  const from = useSearchParams().get('from')
  const p = path.startsWith('/pages/sheets') && from?.startsWith('/pages/') ? from : path
  return (
    <nav className="mb-4 flex gap-1 border-b">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href}
          className={cn('-mb-px flex items-center gap-1.5 border-b-2 px-4 py-2 text-sm',
            t.match(p) ? 'border-primary font-medium text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
          <t.icon className="h-4 w-4" />{t.label}
        </Link>
      ))}
    </nav>
  )
}
