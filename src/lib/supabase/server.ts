// Cloudflare 版：中身は D1（互換層）。呼び出し側は Supabase の時と同じ書き方のまま
import { cookies, headers } from 'next/headers'
import { createD1Client } from '@/lib/d1/server-db'
import { SESSION_COOKIE, userFromRequest } from '@/lib/auth/session'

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
    // ログインは /api/auth/login（メールに届くコード）で行う。合言葉でのログインは閉じた
    async signInWithPassword(_: { email: string; password: string }) {
      return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } }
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
