// 外部（移行後のスクリプト・Hetzner など）からのクエリを受けて D1 で実行する
// 何でも実行できる入口なので、サービス鍵（Authorization: Bearer PORTAL_DB_SERVICE_KEY）だけ。ブラウザ・ログイン中の人には開けない
import { NextResponse, type NextRequest } from 'next/server'
import { d1Execute } from '@/lib/d1/server-db'

function serviceOk(req: NextRequest) {
  const key = process.env.PORTAL_DB_SERVICE_KEY
  const h = req.headers.get('authorization') ?? ''
  if (!key || h.length !== key.length + 7) return false
  let r = 0
  const want = `Bearer ${key}`
  for (let i = 0; i < want.length; i++) r |= want.charCodeAt(i) ^ h.charCodeAt(i)
  return r === 0
}

export async function POST(req: NextRequest) {
  if (!serviceOk(req)) {
    return NextResponse.json(
      { data: null, error: { message: 'Unauthorized', code: '401', details: null, hint: null }, count: null, status: 401, statusText: 'Unauthorized' },
      { status: 401 },
    )
  }
  const spec = (await req.json()) as Record<string, unknown>
  return NextResponse.json(await d1Execute(spec))
}
