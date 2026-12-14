import { LoginError, requestCode } from '@/lib/auth/code'
import { NextResponse } from 'next/server'

/** ログイン用のコードをメールで送る */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { email?: unknown }
    await requestCode(String(body.email ?? ''), request.headers.get('cf-connecting-ip'))
    return NextResponse.json({ ok: true })
  } catch (e) {
    if (e instanceof LoginError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('login code request failed', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
