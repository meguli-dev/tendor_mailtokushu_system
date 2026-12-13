/** 業務ポータルのメンバー（権限・個人キー）の一覧と登録。表は sfa_members（名前は旧SFAのまま） */
import { createAdminClient } from '@/lib/supabase/admin'
import { d1All, d1Batch } from '@/lib/d1/server-db'
import type { Member } from './member'

export class MemberError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}

const db = () => createAdminClient()
const OWNER_TENANT_NAME = 'テンドール物流株式会社'

function must(res: { data: unknown; error: { message: string } | null }, what = '処理'): unknown {
  if (res.error) throw new MemberError(`${what}に失敗しました: ${res.error.message}`, 500)
  return res.data
}

// =============================================================
// メンバー
// =============================================================
export async function listMembers(): Promise<Array<Member & { tenant_name?: string; has_mcp_key?: boolean }>> {
  const rows = must(await db().from('sfa_members')
    .select('id, name, tenant_id, role, email, auth_user_id, chatwork_account_id, chatwork_room_id, active, mcp_key_hash, tenant:tenants(name)')
    .order('id'), 'メンバー取得') as Array<Member & { mcp_key_hash: string | null; tenant: { name: string } | null }>
  return rows.map(({ mcp_key_hash, tenant, ...m }) => ({ ...m, tenant_name: tenant?.name, has_mcp_key: !!mcp_key_hash }))
}

export async function upsertMember(input: {
  id?: number; name: string; tenant_id: string; role: 'admin' | 'sales'; email?: string | null
  chatwork_account_id?: string | null; chatwork_room_id?: string | null; active?: boolean
}) {
  const { id, ...rest } = input
  if (rest.email) rest.email = rest.email.trim().toLowerCase() || null
  const row = (id
    ? must(await db().from('sfa_members').update(rest).eq('id', id).select('id, name, email, auth_user_id, role').single(), 'メンバー更新')
    : must(await db().from('sfa_members').insert(rest).select('id, name, email, auth_user_id, role').single(), 'メンバー登録')
  ) as { id: number; name: string; email: string | null; auth_user_id: string | null; role: 'admin' | 'sales' }
  row.auth_user_id = await ensureLoginUser(row)
  return row
}

/**
 * ログインメールのあるメンバーを、ログインを通す一覧（users）にも入れてつなぐ。
 * ここに登録したメールアドレスの人が、メール認証（Cloudflare Access）で入れるようになる。
 */
async function ensureLoginUser(m: { id: number; name: string; email: string | null; auth_user_id: string | null }): Promise<string | null> {
  if (!m.email) return m.auth_user_id
  const now = new Date().toISOString()
  const found = await d1All<{ id: string }>('select id from users where lower(email) = ? limit 1', [m.email])
  let userId = found[0]?.id ?? null
  if (userId && userId !== m.auth_user_id) {
    // そのメールの人がすでにいる。ほかのメンバーにつながっていなければ、このメンバーにつなぐ
    const taken = await d1All('select 1 from sfa_members where auth_user_id = ? and id <> ? limit 1', [userId, m.id])
    if (taken.length) throw new MemberError('このメールアドレスは、ほかのメンバーが使っています')
  } else if (!userId && m.auth_user_id) {
    // メールアドレスを変えた：つながっている人のメールを書き換える
    await d1Batch([{ sql: 'update users set email = ?, updated_at = ? where id = ?', params: [m.email, now, m.auth_user_id] }])
    userId = m.auth_user_id
  } else if (!userId) {
    userId = crypto.randomUUID()
    await d1Batch([{
      sql: 'insert into users (id, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) values (?, ?, ?, ?, ?, ?)',
      params: [userId, m.email, JSON.stringify({ provider: 'email', providers: ['email'] }), JSON.stringify({ name: m.name }), now, now],
    }])
  }
  if (userId !== m.auth_user_id) {
    await d1Batch([{ sql: 'update sfa_members set auth_user_id = ? where id = ?', params: [userId, m.id] }])
  }
  return userId
}

export async function listTenants() {
  return must(await db().from('tenants').select('id, name').in('name', [OWNER_TENANT_NAME, '株式会社meguli']), 'テナント取得') as Array<{ id: string; name: string }>
}
