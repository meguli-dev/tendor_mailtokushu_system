'use client'

import Link from 'next/link'
import { useRouter, usePathname } from 'next/navigation'
import {
  CalendarClock, Factory, FolderTree, History, Image, LayoutList, LayoutTemplate, LogOut, Mail, Package, Palette, Send, SlidersHorizontal, Tag, Users,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'

type Item = { href: string; label: string; icon: LucideIcon; match: (p: string) => boolean }
type Group = { title: string; items: Item[]; sales?: boolean }

// 左のメニュー。業務ごとにまとめる
const GROUPS: Group[] = [
  {
    // 作るところから送るところまでを1つにまとめる
    title: 'メルマガ',
    items: [
      { href: '/', label: '作成', icon: Mail, match: (p) => p === '/' || p.startsWith('/newsletter') || p.startsWith('/banner') },
      { href: '/mail', label: '配信', icon: Send, match: (p) => p === '/mail' || /^\/mail\/\d/.test(p) },
      // 特集ページは機能が出来上がっていないので12/15に外した。画面とデータは残してある。戻すときは middleware.ts の /feature の転送と、トップの一覧も戻す
      { href: '/templates', label: 'テンプレート', icon: LayoutTemplate, match: (p) => p.startsWith('/templates') },
      { href: '/images', label: '画像管理', icon: Image, match: (p) => p.startsWith('/images') },
      { href: '/settings/banner-tonmana', label: 'トンマナ設定', icon: Palette, match: (p) => p.startsWith('/settings') },
      { href: '/mail/settings', label: '配信設定', icon: SlidersHorizontal, match: (p) => p.startsWith('/mail/settings') },
    ],
  },
  // 見積りAI（見積りAI・原価マスタ・見積り設定）は12/15にいったんメニューから外した。画面とデータは残してある。戻すときは middleware.ts の /quote の転送も外す
  {
    title: '専用ページ',
    items: [{ href: '/pages/orgs', label: '専用ページ', icon: LayoutList, match: (p) => p.startsWith('/pages') }],
  },
  {
    // 通常商品の管理（一覧・登録）は専用ページとは別の仕事なので、かたまりを分ける
    title: '商品',
    items: [
      { href: '/products', label: '通常商品', icon: Package, match: (p) => p.startsWith('/products') && !p.startsWith('/products/makers') && !p.startsWith('/products/categories') },
      { href: '/products/categories', label: 'カテゴリ', icon: FolderTree, match: (p) => p.startsWith('/products/categories') },
      { href: '/products/makers', label: 'メーカー', icon: Factory, match: (p) => p.startsWith('/products/makers') },
    ],
  },
  {
    title: '価格',
    items: [
      { href: '/prices/reservations', label: '価格の予約', icon: CalendarClock, match: (p) => p.startsWith('/prices/reservations') },
      { href: '/prices/history', label: '価格の履歴', icon: History, match: (p) => p.startsWith('/prices/history') },
      { href: '/prices/costs', label: '卸価格', icon: Tag, match: (p) => p.startsWith('/prices/costs') },
    ],
  },
  {
    title: '管理',
    sales: true,
    items: [{ href: '/members', label: 'メンバー', icon: Users, match: (p) => p.startsWith('/members') }],
  },
]

export function Sidebar({ salesOnly = false, envLabel = '' }: { salesOnly?: boolean; envLabel?: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const groups = salesOnly ? GROUPS.filter((g) => g.sales) : GROUPS

  async function handleLogout() {
    const res = await fetch('/api/auth/logout', { method: 'POST' })
    const data = (await res.json().catch(() => ({}))) as { access?: boolean }
    // Cloudflare Access が前に付いているあいだは、そちらの認証も切らないと、すぐ入り直した扱いになる
    window.location.href = data.access ? '/cdn-cgi/access/logout' : '/login'
  }

  return (
    <aside className="sticky top-0 flex h-screen w-56 shrink-0 flex-col border-r bg-background">
      <Link href={salesOnly ? '/members' : '/'} className="flex h-14 items-center border-b px-5 font-bold whitespace-nowrap">
        容器なび 業務ポータル
      </Link>
      {/* ステージングなど、本番でない環境はひと目で分かるようにする */}
      {envLabel && <div className="border-b bg-amber-100 px-5 py-1.5 text-xs font-medium text-amber-900">{envLabel}（テスト用の会員だけ）</div>}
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
