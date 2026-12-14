'use client'

import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import {
  Calculator, Database, Image, LayoutList, LayoutTemplate, LogOut, Mail, Newspaper, Palette, Send, Settings, SlidersHorizontal, Users,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type Item = { href: string; label: string; icon: LucideIcon; match: (p: string) => boolean }
type Group = { title: string; items: Item[]; sales?: boolean }

// 左のメニュー。業務ごとにまとめる
const GROUPS: Group[] = [
  {
    title: 'メルマガ',
    items: [
      { href: '/', label: 'メルマガ', icon: Mail, match: (p) => p === '/' || p.startsWith('/newsletter') || p.startsWith('/banner') },
      { href: '/#feature-pages', label: '特集ページ', icon: Newspaper, match: (p) => p.startsWith('/feature') },
      { href: '/templates', label: 'テンプレート', icon: LayoutTemplate, match: (p) => p.startsWith('/templates') },
      { href: '/images', label: '画像管理', icon: Image, match: (p) => p.startsWith('/images') },
      { href: '/settings/banner-tonmana', label: 'トンマナ設定', icon: Palette, match: (p) => p.startsWith('/settings') },
    ],
  },
  {
    title: 'メール配信',
    items: [
      { href: '/mail', label: '配信', icon: Send, match: (p) => p === '/mail' || /^\/mail\/\d/.test(p) },
      { href: '/mail/settings', label: '配信設定', icon: SlidersHorizontal, match: (p) => p.startsWith('/mail/settings') },
    ],
  },
  {
    title: '見積り',
    items: [
      { href: '/quote', label: '見積りAI', icon: Calculator, match: (p) => p === '/quote' },
      { href: '/quote/master', label: '原価マスタ', icon: Database, match: (p) => p.startsWith('/quote/master') },
      { href: '/quote/settings', label: '見積り設定', icon: Settings, match: (p) => p.startsWith('/quote/settings') },
    ],
  },
  {
    title: '専用ページ',
    items: [{ href: '/pages/orgs', label: '専用ページ', icon: LayoutList, match: (p) => p.startsWith('/pages') }],
  },
  {
    title: '管理',
    sales: true,
    items: [{ href: '/members', label: 'メンバー', icon: Users, match: (p) => p.startsWith('/members') }],
  },
]

export function Sidebar({ salesOnly = false }: { salesOnly?: boolean }) {
  const router = useRouter()
  const pathname = usePathname()
  const groups = salesOnly ? GROUPS.filter((g) => g.sales) : GROUPS

  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    // メール認証（Cloudflare Access）の側も切らないと、すぐ入り直した扱いになる
    const local = ['localhost', '127.0.0.1'].includes(window.location.hostname)
    if (local) {
      router.push('/login')
      router.refresh()
    } else {
      window.location.href = '/cdn-cgi/access/logout'
    }
  }

  return (
    <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col border-r bg-background">
      <Link href={salesOnly ? '/members' : '/'} className="flex h-14 items-center border-b px-5 font-bold whitespace-nowrap">
        容器なび 業務ポータル
      </Link>
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {groups.map((g) => (
          <div key={g.title}>
            <div className="px-2 pb-1 text-xs font-medium text-muted-foreground">{g.title}</div>
            <ul className="space-y-0.5">
              {g.items.map((it) => {
                const active = it.match(pathname)
                return (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      className={cn(
                        'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm whitespace-nowrap transition-colors',
                        active ? 'bg-secondary font-medium text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                      )}
                    >
                      <it.icon className="h-4 w-4 shrink-0" />
                      {it.label}
                    </Link>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}
      </nav>
      <div className="border-t p-3">
        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <LogOut className="h-4 w-4" />
          ログアウト
        </button>
      </div>
    </aside>
  )
}
