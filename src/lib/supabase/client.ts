// Cloudflare 版のブラウザ用クライアント：クエリは /api/d1 に送り、Worker の中で D1 に対して実行する
import type { SupabaseClient } from '@supabase/supabase-js'
import { createPgrstClient, httpTransport } from '@/lib/d1/client.mjs'

const browserAuth = {
  async getUser() {
    const res = await fetch('/api/auth/me', { credentials: 'include' })
    const j = (await res.json().catch(() => ({}))) as { user?: unknown }
    return j.user ? { data: { user: j.user }, error: null } : { data: { user: null }, error: { message: 'Auth session missing!' } }
  },
  onAuthStateChange() {
    return { data: { subscription: { unsubscribe() {} } } }
  },
}

let cached: SupabaseClient | null = null

export function createClient(): SupabaseClient {
  if (!cached) cached = createPgrstClient(httpTransport('/api/d1'), { auth: browserAuth }) as unknown as SupabaseClient
  return cached
}
