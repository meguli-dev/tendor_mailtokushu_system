// Cloudflare 版：中身は D1（互換層）。呼び出し側は Supabase の時と同じ書き方のまま
import { cookies, headers } from 'next/headers'
import { createD1Client } from '@/lib/d1/server-db'
import { SESSION_COOKIE, checkPasscode, signSession, userByEmail, userFromRequest } from '@/lib/auth/session'

const missing = { message: 'Auth session missing!', name: 'AuthSessionMissingError', status: 400 }

function serverAuth() {
  return {
    async getUser() {
      const h = await headers()
      const c = await cookies()
      const user = await userFromRequest((n) => h.get(n), (n) => c.get(n)?.value)
      return user ? { data: { user }, error: null } : { data: { user: null }, error: missing }
    },
    async getSession() {
      const r = await this.getUser()
      return { data: { session: r.data.user ? { user: r.data.user, access_token: '', token_type: 'bearer' } : null }, error: null }
    },
    // ログイン画面（/api/auth/login）から：メール＋合言葉。Cloudflare Access を付けたら使わなくなる
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      const user = checkPasscode(email, password) ? await userByEmail(email) : null
      if (!user) return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } }
      const s = await signSession(user.email)
      ;(await cookies()).set(SESSION_COOKIE, s.value, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', expires: s.expires })
      return { data: { user, session: { user } }, error: null }
    },
    async signOut() {
      try { (await cookies()).delete(SESSION_COOKIE) } catch { /* Server Component からは消せない */ }
      return { error: null }
    },
  }
}

export async function createClient() {
  return createD1Client(serverAuth())
}
