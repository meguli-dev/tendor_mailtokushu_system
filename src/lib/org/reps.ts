/**
 * 営業担当（サーバー専用）
 *   本部があれば本部に1人、なければ企業に1人。店舗ごとには持たない。dp_orgs.sales_rep：NULL = 未入力 / '' = 該当なし
 *   容器ナビでは、会員の「親会員ID」の欄に担当の名前（代理店の名前）を入れる。
 *     空・ほかの担当の名前 → 書き換える／本部の名前が入っている → 触らない／該当なし → 担当の名前が入っていれば空にする
 *   書く直前に読み直し、誰が・いつ・何から何に変えたかを履歴に残す。書けるのは管理者だけ（試験中は試験用の会員だけ）
 */
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { allowedIds } from '@/lib/dp/apply'
import { bcart, type BcartCustomer } from '@/lib/dp/bcart'
import { DpError, type DpCtx } from '@/lib/dp/errors'

const now = () => new Date().toISOString()

export async function repNames(): Promise<string[]> {
  return (await d1All<{ name: string }>('SELECT name FROM dp_sales_reps ORDER BY sort, name')).map((r) => r.name)
}

/** 担当の一覧と、候補（容器ナビで代理店になっている会員の名前） */
export async function listReps() {
  const reps = await repNames()
  const agents = await d1All<{ name: string }>(`SELECT DISTINCT comp_name name FROM dp_bcart_customers WHERE agent_id IS NOT NULL AND gone_at IS NULL AND comp_name <> '' ORDER BY comp_name`)
  return { reps, candidates: agents.map((a) => a.name).filter((n) => !reps.includes(n)) }
}
export async function addRep(_ctx: DpCtx, name: string) {
  const n = name.trim()
  if (!(await listReps()).candidates.includes(n)) throw new DpError(`「${n}」は容器ナビの代理店に見つかりません。先に容器ナビで代理店として登録してください`)
  await d1All('INSERT INTO dp_sales_reps (name) VALUES (?) ON CONFLICT (name) DO NOTHING', [n])
  return listReps()
}
export async function removeRep(_ctx: DpCtx, name: string) {
  const [{ n }] = await d1All<{ n: number }>('SELECT count(*) n FROM dp_orgs WHERE sales_rep = ? AND merged_into IS NULL', [name])
  if (n) throw new DpError(`「${name}」が担当の企業が${n}件あります。先に担当を変えてください`)
  await d1All('DELETE FROM dp_sales_reps WHERE name = ?', [name])
  return listReps()
}

interface Root { id: number; name: string; sales_rep: string | null; is_parent: boolean }
/** 担当を持つ段：本部があれば本部、なければその企業 */
export async function repRoot(orgId: number): Promise<Root> {
  const [r] = await d1All<{ id: number; name: string; sales_rep: string | null; pid: number | null; pname: string | null; prep: string | null }>(
    `SELECT o.id, o.name, o.sales_rep, p.id pid, p.name pname, p.sales_rep prep FROM dp_orgs o LEFT JOIN dp_orgs p ON p.id = o.parent_id AND p.merged_into IS NULL WHERE o.id = ?`, [orgId])
  if (!r) throw new DpError('この企業は見つかりません', 404)
  return r.pid ? { id: r.pid, name: r.pname ?? '', sales_rep: r.prep, is_parent: true } : { id: r.id, name: r.name, sales_rep: r.sales_rep, is_parent: false }
}

interface Login { customer_id: number; name: string; parent_name: string | null }
/** その企業（本部なら下の企業も）の会員と、容器ナビの親会員IDの欄 */
const loginsUnder = (rootId: number) => d1All<Login>(
  `SELECT l.customer_id, trim(c.comp_name || ' ' || coalesce(c.department, '')) name, c.parent_name FROM dp_logins l JOIN dp_orgs o ON o.id = l.org_id
   JOIN dp_bcart_customers c ON c.id = l.customer_id WHERE l.status = 'ok' AND c.gone_at IS NULL AND (o.id = ?1 OR (o.parent_id = ?1 AND o.merged_into IS NULL)) ORDER BY l.customer_id`, [rootId])

/** 容器ナビの欄が、決めた担当と合っているか。hq = 本部の名前が入っているので触らない */
function stateOf(current: string | null, rep: string | null, reps: Set<string>): 'ok' | 'differs' | 'hq' {
  const cur = (current ?? '').trim()
  if (cur && !reps.has(cur)) return 'hq'
  if (rep === null) return cur ? 'differs' : 'ok'
  return cur === rep ? 'ok' : 'differs'
}

/** 企業の画面に出す、担当のようす */
export async function repOfOrg(orgId: number) {
  const root = await repRoot(orgId)
  const [names, logins, allow] = await Promise.all([repNames(), loginsUnder(root.id), allowedIds()])
  const set = new Set(names)
  const inBcart = [...new Set(logins.map((l) => (l.parent_name ?? '').trim()).filter((n) => set.has(n)))]
  const differs = logins.filter((l) => stateOf(l.parent_name, root.sales_rep, set) === 'differs')
  return {
    rep: root.sales_rep, root: { id: root.id, name: root.name }, from_hq: root.is_parent, reps: names,
    members: logins.length, hq_named: logins.filter((l) => stateOf(l.parent_name, root.sales_rep, set) === 'hq').length,
    /** 未入力のとき、容器ナビに入っている担当（分かれているときは人が決める） */
    in_bcart: inBcart,
    differs: root.sales_rep === null ? 0 : differs.length,
    writable: allow === '*' ? differs.length : differs.filter((l) => allow.has(l.customer_id)).length,
    testing: allow !== '*',
  }
}

async function logRep(memberId: number | null, via: string, detail: unknown) {
  await d1All('INSERT INTO dp_events (member_id, via, action, detail) VALUES (?, ?, ?, ?)', [memberId, via, 'org.rep', JSON.stringify(detail)])
}

export interface PushResult { written: number; skipped_hq: number; same: number; held: number; failed: Array<{ customer_id: number; error: string }> }
/** 容器ナビの親会員IDの欄に入れる。customerIds だけ */
async function push(ctx: DpCtx, customerIds: number[], rep: string, org: { id: number; name: string }): Promise<PushResult> {
  const r: PushResult = { written: 0, skipped_hq: 0, same: 0, held: 0, failed: [] }
  const names = new Set(await repNames())
  const allow = await allowedIds()
  const changes: Array<{ customer_id: number; before: string | null; after: string | null }> = []
  for (const id of customerIds) {
    if (ctx.role !== 'admin' || (allow !== '*' && !allow.has(id))) { r.held++; continue }
    try {
      const res = await bcart<{ customers?: BcartCustomer[] }>('GET', `/customers?id=${id}&limit=5`)
      const cur = res.customers?.find((c) => Number(c.id) === id)
      if (!cur) throw new Error('容器ナビに見つかりません')
      const before = cur.parent_id?.trim() || null
      const st = stateOf(before, rep, names)
      if (st === 'hq') r.skipped_hq++
      else if (st === 'ok') r.same++
      else {
        await bcart('PATCH', `/customers/${id}`, { parent_id: rep || null })
        r.written++
        changes.push({ customer_id: id, before, after: rep || null })
      }
      await d1All('UPDATE dp_bcart_customers SET parent_name = ? WHERE id = ?', [st === 'differs' ? rep || null : before, id])
    } catch (e) { r.failed.push({ customer_id: id, error: e instanceof Error ? e.message : String(e) }) }
  }
  if (changes.length || r.failed.length) await logRep(ctx.memberId, ctx.via, { org_id: org.id, name: org.name, bcart: changes, failed: r.failed })
  return r
}

export function pushMessage(p: PushResult): string {
  const parts = [
    p.written ? `容器ナビの会員 ${p.written}件に入れました` : '',
    p.skipped_hq ? `${p.skipped_hq}件は、親会員IDに本部の名前が入っているので触っていません` : '',
    p.held ? `${p.held}件は、容器ナビにはまだ入れていません（試験中は試験用の会員だけ・入れられるのは管理者だけ）` : '',
    p.failed.length ? `${p.failed.length}件は入れられませんでした（${p.failed[0].error}）` : '',
  ].filter(Boolean)
  return parts.join('。')
}

const assertRep = async (rep: string) => {
  const v = rep.trim()
  if (v && !(await repNames()).includes(v)) throw new DpError(`営業担当「${v}」は一覧にありません`)
  return v
}

/** 担当を決める（'' = 該当なし）。本部の下の企業なら本部に入れる。そのあと容器ナビにも入れる */
export async function setSalesRep(ctx: DpCtx, orgId: number, rep: string) {
  const v = await assertRep(rep)
  const root = await repRoot(orgId)
  if (root.sales_rep !== v) {
    await d1Batch([{ sql: 'UPDATE dp_orgs SET sales_rep = ?, updated_at = ? WHERE id = ?', params: [v, now(), root.id] }])
    await logRep(ctx.memberId, ctx.via, { org_id: root.id, name: root.name, before: root.sales_rep, after: v })
  }
  const names = new Set(await repNames())
  const logins = (await loginsUnder(root.id)).map((l) => ({ id: l.customer_id, state: stateOf(l.parent_name, v, names) }))
  const pushed = await push(ctx, logins.filter((l) => l.state === 'differs').map((l) => l.id), v, root)
  pushed.skipped_hq += logins.filter((l) => l.state === 'hq').length   // 本部の名前が入っている会員は、読みにも行かない
  return { rep: v, pushed, message: pushMessage(pushed) }
}

/** 新しい会員を登録したとき：企業の担当がもう決まっていればその名前を、まだなら選んでもらった名前を入れる */
export async function repForNewLogin(ctx: DpCtx, orgId: number, customerId: number, chosen: string | null | undefined) {
  const root = await repRoot(orgId)
  if (root.sales_rep === null) return chosen == null ? null : setSalesRep(ctx, orgId, chosen)
  const pushed = await push(ctx, [customerId], root.sales_rep, root)
  return { rep: root.sales_rep, pushed, message: pushMessage(pushed) }
}

/** 企業をまとめた・本部の下に入れたとき：行き先の担当が未入力なら、元の担当を引き継ぐ（分かれているときは人が決める） */
export async function inheritRep(targetId: number, fromIds: number[]) {
  if (!fromIds.length) return
  const rows = await d1All<{ sales_rep: string }>('SELECT DISTINCT sales_rep FROM dp_orgs WHERE sales_rep IS NOT NULL AND id IN (SELECT value FROM json_each(?))', [JSON.stringify(fromIds)])
  if (rows.length === 1) await d1All('UPDATE dp_orgs SET sales_rep = ? WHERE id = ? AND sales_rep IS NULL', [rows[0].sales_rep, targetId])
}

/**
 * 朝の読み込みのあと：担当が未入力の企業に、容器ナビの親会員IDの欄の担当を入れる（1人にそろっているときだけ）。
 * changed = 容器ナビで親会員IDが変わった会員。その企業の会員がみな同じ新しい担当になっていれば、業務ポータルも合わせる
 */
export async function adoptReps(changed: number[] = []) {
  const rows = await d1All<{ root: number; rep: string; current: string | null; customer_id: number }>(
    `SELECT coalesce(p.id, o.id) root, trim(c.parent_name) rep, CASE WHEN p.id IS NULL THEN o.sales_rep ELSE p.sales_rep END current, l.customer_id
       FROM dp_logins l JOIN dp_orgs o ON o.id = l.org_id AND o.merged_into IS NULL LEFT JOIN dp_orgs p ON p.id = o.parent_id AND p.merged_into IS NULL
       JOIN dp_bcart_customers c ON c.id = l.customer_id AND c.gone_at IS NULL JOIN dp_sales_reps r ON r.name = trim(c.parent_name)
      WHERE l.status = 'ok'`)
  const m = new Map<number, { reps: Set<string>; current: string | null; ids: number[] }>()
  for (const r of rows) { const g = m.get(r.root) ?? m.set(r.root, { reps: new Set(), current: r.current, ids: [] }).get(r.root)!; g.reps.add(r.rep); g.ids.push(r.customer_id) }
  const moved = new Set(changed)
  let adopted = 0
  for (const [root, g] of m) {
    if (g.reps.size !== 1) continue
    const rep = [...g.reps][0]
    if (g.current === rep || (g.current !== null && !g.ids.some((i) => moved.has(i)))) continue
    await d1All('UPDATE dp_orgs SET sales_rep = ?, updated_at = ? WHERE id = ?', [rep, now(), root])
    await logRep(null, 'system', { org_id: root, before: g.current, after: rep, from: '容器ナビ' })
    adopted++
  }
  return adopted
}
