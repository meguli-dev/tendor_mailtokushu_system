import { LoginError, verifyCode } from '@/lib/auth/code'
import { SESSION_COOKIE, signSession } from '@/lib/auth/session'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

/** メールに届いたコードを照合して、ログインした状態にする */
export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as { email?: unknown; code?: unknown }
    const user = await verifyCode(String(body.email ?? ''), String(body.code ?? ''))
    const s = await signSession(user.email)
    ;(await cookies()).set(SESSION_COOKIE, s.value, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', expires: s.expires })
    return NextResponse.json({ ok: true, sales: user.app_metadata?.portal_role === 'sales' })
  } catch (e) {
    if (e instanceof LoginError) return NextResponse.json({ error: e.message }, { status: e.status })
    console.error('login failed', e)
    return NextResponse.json({ error: 'サーバーエラーが発生しました' }, { status: 500 })
  }
}
