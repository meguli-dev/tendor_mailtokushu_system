/** 業務ポータルのメンバー（権限・個人キー）の一覧と登録。表は sfa_members（名前は旧SFAのまま） */
import { createAdminClient } from '@/lib/supabase/admin'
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
  const row = id
    ? must(await db().from('sfa_members').update(rest).eq('id', id).select('id, auth_user_id, role').single(), 'メンバー更新')
    : must(await db().from('sfa_members').insert(rest).select('id, auth_user_id, role').single(), 'メンバー登録')
  return row as { id: number; auth_user_id: string | null; role: 'admin' | 'sales' }
}

export async function listTenants() {
  return must(await db().from('tenants').select('id, name').in('name', [OWNER_TENANT_NAME, '株式会社meguli']), 'テナント取得') as Array<{ id: string; name: string }>
}
