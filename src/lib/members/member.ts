/**
 * 業務ポータルのメンバー（ロール）の解決。表は sfa_members（名前は旧SFAのまま）
 *
 * - 専用ページなどメンバーを確かめる機能は、sfa_members に登録されたユーザーだけが使える
 * - role=sales（外部営業）はメンバー画面以外を使えない（SFAは12/13に外した。再開発まで使える画面がない）。
 *   middlewareで止めるため、ユーザーの app_metadata.portal_role にも 'sales' を書き込む
 */
import { createHash, randomBytes } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'

export interface Member {
  id: number
  name: string
  tenant_id: string
  role: 'admin' | 'sales'
  email: string | null
  auth_user_id: string | null
  chatwork_account_id: string | null
  chatwork_room_id: string | null
  active: boolean
}

const MEMBER_COLUMNS = 'id, name, tenant_id, role, email, auth_user_id, chatwork_account_id, chatwork_room_id, active'

export class MemberAuthError extends Error {
  status: number
  constructor(message: string, status = 403) {
    super(message)
    this.status = status
  }
}

/** ログイン中ユーザーのメンバー。auth_user_id 未紐付けならメールで探して紐付ける */
export async function getCurrentMember(): Promise<Member | null> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return null

  const admin = createAdminClient()
  const { data: byId } = await admin.from('sfa_members').select(MEMBER_COLUMNS)
    .eq('auth_user_id', user.id).eq('active', true).maybeSingle()
  if (byId) return byId as Member

  if (!user.email) return null
  const { data: byEmail } = await admin.from('sfa_members').select(MEMBER_COLUMNS)
    .ilike('email', user.email).is('auth_user_id', null).eq('active', true).maybeSingle()
  if (!byEmail) return null
  await admin.from('sfa_members').update({ auth_user_id: user.id }).eq('id', byEmail.id)
  await syncPortalRole(user.id, (byEmail as Member).role)
  return { ...(byEmail as Member), auth_user_id: user.id }
}

export async function requireMember(): Promise<Member> {
  const m = await getCurrentMember()
  if (!m) throw new MemberAuthError('業務ポータルのメンバーとして登録されていません。管理者に登録を依頼してください。')
  return m
}

export function requireAdmin(m: Member) {
  if (m.role !== 'admin') throw new MemberAuthError('この操作は管理者のみ可能です')
}

// =============================================================
// MCP用の個人キー
// =============================================================
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

/** 新しい個人キーを発行して保存し、平文を返す（平文はこの1回しか見せない） */
export async function issueMcpKey(memberId: number): Promise<string> {
  // 頭の sfa_ は旧SFA時代の名残。照合はハッシュなので変えなくてよい
  const key = `sfa_${randomBytes(24).toString('base64url')}`
  const admin = createAdminClient()
  const { error } = await admin.from('sfa_members').update({ mcp_key_hash: hashKey(key) }).eq('id', memberId)
  if (error) throw new Error(error.message)
  return key
}

/**
 * Bearerキー → メンバー
 *   個人キー（sfa_...）: そのメンバー
 *   YOUKINAVI_MCP_KEY  : 管理用。SFA_MCP_DEFAULT_MEMBER（既定 meguli）として扱う
 */
export async function memberFromBearer(header: string | null): Promise<Member | null> {
  const key = (header || '').replace(/^Bearer\s+/i, '').trim()
  if (!key) return null
  const admin = createAdminClient()
  if (process.env.YOUKINAVI_MCP_KEY && key === process.env.YOUKINAVI_MCP_KEY) {
    const { data } = await admin.from('sfa_members').select(MEMBER_COLUMNS)
      .eq('name', process.env.PORTAL_MCP_DEFAULT_MEMBER || process.env.SFA_MCP_DEFAULT_MEMBER || 'meguli').eq('active', true).maybeSingle()
    return (data as Member) ?? null
  }
  const { data } = await admin.from('sfa_members').select(MEMBER_COLUMNS)
    .eq('mcp_key_hash', hashKey(key)).eq('active', true).maybeSingle()
  return (data as Member) ?? null
}

// =============================================================
// ポータル内ロール（middleware用）
// =============================================================
export async function syncPortalRole(authUserId: string, role: 'admin' | 'sales') {
  const admin = createAdminClient()
  const { data } = await admin.auth.admin.getUserById(authUserId)
  if (!data.user) return // 無効にした人・見つからない人は触らない
  const current = data.user?.app_metadata?.portal_role
  const next = role === 'sales' ? 'sales' : null
  if ((current ?? null) === next) return
  await admin.auth.admin.updateUserById(authUserId, {
    app_metadata: { ...(data.user?.app_metadata || {}), portal_role: next },
  })
}
