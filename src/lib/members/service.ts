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

/** メンバーを指している列（sfa_members か users を参照する外部キー）を、表の定義から拾う。
 *  Cloudflare の内部の表（_cf_KV）は触ると SQLITE_AUTH で拒否されるので除く（ローカルには無いので気づきにくい） */
async function refsTo(table: 'sfa_members' | 'users') {
  return d1All<{ tbl: string; col: string; nn: number }>(
    `select m.name as tbl, f."from" as col, (select t."notnull" from pragma_table_info(m.name) t where t.name = f."from") as nn
       from (select name from sqlite_master where type = 'table' and name not like '\\_cf%' escape '\\' and name not like 'sqlite\\_%' escape '\\') m,
            pragma_foreign_key_list(m.name) f where f."table" = ?`, [table])
}

/**
 * メンバーを削除する。その人が行った操作の記録（だれが反映したか など）は残し、名前の代わりに「削除したメンバー」になる。
 * ログインもできなくなる。自分自身と、最後の管理者は削除できない。
 */
export async function deleteMember(id: number, actor: Member) {
  if (id === actor.id) throw new MemberError('自分自身は削除できません')
  const [cur] = await d1All<{ id: number; name: string; role: string; active: number; email: string | null; auth_user_id: string | null }>(
    'select id, name, role, active, email, auth_user_id from sfa_members where id = ?', [id])
  if (!cur) throw new MemberError('メンバーが見つかりません', 404)
  if (cur.role === 'admin' && cur.active) {
    const [a] = await d1All<{ n: number }>("select count(*) as n from sfa_members where role = 'admin' and active = 1 and id <> ?", [id])
    if (!a?.n) throw new MemberError('最後の管理者は削除できません')
  }
  const now = new Date().toISOString()
  const stmts: Array<{ sql: string; params: unknown[] }> = [
    // だれを消したかを先に残す（操作の記録から名前が引けなくなるため）
    { sql: "insert into dp_events (member_id, via, action, detail) values (?, 'screen', 'member_delete', ?)", params: [actor.id, JSON.stringify({ id: cur.id, name: cur.name, role: cur.role })] },
  ]
  for (const r of await refsTo('sfa_members')) {
    if (r.nn) {
      const [used] = await d1All<{ n: number }>(`select count(*) as n from "${r.tbl}" where "${r.col}" = ?`, [id])
      if (used?.n) throw new MemberError(`このメンバーの記録が残っているので削除できません（${r.tbl}）。「有効」を外してください`)
    } else stmts.push({ sql: `update "${r.tbl}" set "${r.col}" = null where "${r.col}" = ?`, params: [id] })
  }
  // 外部キーを張っていない表
  stmts.push({ sql: 'update dp_product_drafts set created_by = null where created_by = ?', params: [id] })
  stmts.push({ sql: 'update dp_notify_recipients set added_by = null where added_by = ?', params: [id] })
  stmts.push({ sql: 'delete from sfa_members where id = ?', params: [id] })
  if (cur.email) stmts.push({ sql: 'delete from login_codes where lower(email) = lower(?)', params: [cur.email] })
  if (cur.auth_user_id) {
    // ログイン用の行。その人が作ったメルマガなどが残っていれば行は残し、メールアドレスを消して入れなくする
    let owns = 0
    for (const r of await refsTo('users')) {
      if (r.tbl === 'sfa_members') continue
      const [used] = await d1All<{ n: number }>(`select count(*) as n from "${r.tbl}" where "${r.col}" = ?`, [cur.auth_user_id])
      owns += used?.n ?? 0
    }
    stmts.push(owns
      ? { sql: 'update users set email = null, updated_at = ? where id = ?', params: [now, cur.auth_user_id] }
      : { sql: 'delete from users where id = ?', params: [cur.auth_user_id] })
  }
  await d1Batch(stmts)
  return { ok: true, name: cur.name }
}

export async function listTenants() {
  return must(await db().from('tenants').select('id, name').in('name', [OWNER_TENANT_NAME, '株式会社meguli']), 'テナント取得') as Array<{ id: string; name: string }>
}
