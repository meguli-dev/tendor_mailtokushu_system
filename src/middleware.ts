import { userFromRequest } from '@/lib/auth/session'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  // MCP / GPTs / Cron / DB直通 / メール配信の受け口 はログインではなく各routeで検証する（Bearerキー・署名・CRON_SECRET）
  const p = request.nextUrl.pathname
  if (p.startsWith('/api/mcp') || p.startsWith('/api/gpt') || p.startsWith('/api/pages/mcp') || p.startsWith('/api/cron/') ||
      p.startsWith('/api/d1') || p.startsWith('/api/mail/unsubscribe') || p.startsWith('/api/mail/webhook') || p.startsWith('/u/')) {
    return NextResponse.next({ request })
  }

  // プライバシーポリシーは公開ページ（GPTs ActionsのPrivacy Policy URL用）
  if (request.nextUrl.pathname === '/privacy') {
    return NextResponse.next({ request })
  }

  // Cloudflare 版：Supabase Auth の代わりに Cloudflare Access か合言葉ログインの Cookie
  const user = await userFromRequest((n) => request.headers.get(n), (n) => request.cookies.get(n)?.value)
  const supabaseResponse = NextResponse.next({ request })

  if (
    !user &&
    !request.nextUrl.pathname.startsWith('/login') &&
    !request.nextUrl.pathname.startsWith('/api/auth')
  ) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  const salesOnly = user?.app_metadata?.portal_role === 'sales'

  if (user && request.nextUrl.pathname.startsWith('/login')) {
    const url = request.nextUrl.clone()
    url.pathname = salesOnly ? '/members' : '/'
    return NextResponse.redirect(url)
  }

  // 外部営業（portal_role=sales）はメンバー画面（自分の個人キー）だけ。SFAは12/13に外した（再開発予定）
  if (salesOnly && !(p === '/members' || p.startsWith('/api/members') || p.startsWith('/api/auth'))) {
    if (p.startsWith('/api/')) return NextResponse.json({ error: 'この機能を使う権限がありません' }, { status: 403 })
    const url = request.nextUrl.clone()
    url.pathname = '/members'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
