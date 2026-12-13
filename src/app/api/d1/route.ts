// ブラウザと（移行後の）Hetzner ワーカーからのクエリを受けて D1 で実行する
// ログイン中の人（Cloudflare Access／合言葉ログイン）か、サービス鍵（Authorization: Bearer PORTAL_DB_SERVICE_KEY）だけ
import { NextResponse, type NextRequest } from 'next/server'
import { d1Execute } from '@/lib/d1/server-db'
import { userFromRequest } from '@/lib/auth/session'

function serviceOk(req: NextRequest) {
  const key = process.env.PORTAL_DB_SERVICE_KEY
  const h = req.headers.get('authorization') ?? ''
  return !!key && h === `Bearer ${key}`
}

export async function POST(req: NextRequest) {
  const ok = serviceOk(req) || (await userFromRequest((n) => req.headers.get(n), (n) => req.cookies.get(n)?.value))
  if (!ok) {
    return NextResponse.json(
      { data: null, error: { message: 'ログインしてください', code: '401', details: null, hint: null }, count: null, status: 401, statusText: 'Unauthorized' },
      { status: 401 },
    )
  }
  const spec = (await req.json()) as Record<string, unknown>
  return NextResponse.json(await d1Execute(spec))
}
