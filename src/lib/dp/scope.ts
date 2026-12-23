/**
 * ステージング用：Bカートから取り込む会員をしぼる。
 * DP_SYNC_CUSTOMER_IDS（カンマ区切りの会員ID）があるときは、その会員と、画面から追加したテスト用の会員（dp_sync_scope）、
 * それらの会員だけに見える商品しか取り込まない。実際のお客様の情報をステージングに持ち込まないためのもの。
 * 本番では設定しない（＝全部取り込む）。
 */
import { d1All } from '@/lib/d1/server-db'
import { bcart, type BcartCustomer } from './bcart'
import { DpError, type DpCtx } from './errors'

const idList = (s: string | null | undefined) => (s || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)

/** 設定で決めてある会員（外せない）。設定がなければ、しぼらない（null） */
export function baseScope(): number[] | null {
  const ids = idList(process.env.DP_SYNC_CUSTOMER_IDS)
  return ids.length ? ids : null
}
export const scopeEnabled = () => baseScope() !== null

/** 取り込む会員。しぼらないときは null */
export async function loadScope(): Promise<Set<number> | null> {
  const base = baseScope()
  if (!base) return null
  const added = await d1All<{ customer_id: number }>('SELECT customer_id FROM dp_sync_scope').catch(() => [])
  return new Set([...base, ...added.map((r) => r.customer_id)])
}

/** 商品の「見せる会員」（カンマ区切り）が、取り込む範囲に入っているか。見せる会員の指定がない商品（通常商品）はいつも入る */
export function productInScope(visibleCustomerId: string | null | undefined, scope: Set<number> | null): boolean {
  if (!scope) return true
  const ids = idList(String(visibleCustomerId ?? ''))
  return ids.length === 0 || ids.some((id) => scope.has(id))
}

/** 画面に出す環境の名前（例「ステージング」）。本番では設定しない */
export const envLabel = () => (process.env.PORTAL_ENV_LABEL ?? '').trim()

// =============================================================
// テスト用の会員を画面から追加する（ステージングだけ）
// =============================================================
export interface ScopeCandidate {
  customer_id: number; comp_name: string; department: string | null; parent_name: string | null; pref: string | null
  ok: boolean; reason: string | null
}

/** 容器ナビの会員を1件読み、テスト用として追加してよいかを返す（読むだけ） */
export async function checkScopeCustomer(customerId: number): Promise<ScopeCandidate> {
  if (!scopeEnabled()) throw new DpError('この環境では使えません（ステージング専用です）')
  let c: BcartCustomer | undefined
  try {
    const res = await bcart<{ customers?: BcartCustomer[] }>('GET', `/customers?id=${customerId}&limit=5`)
    c = res.customers?.find((x) => Number(x.id) === customerId)
  } catch { /* 下で「見つかりません」にする */ }
  if (!c) throw new DpError(`会員 ${customerId} が容器ナビに見つかりません`, 404)
  const scope = await loadScope()
  // 会員の名前ではテスト用かどうか分からない（会員情報に「テスト」とは入れない）。追加する前に、画面で会社名を見て人が確かめる
  const reason = scope?.has(c.id) ? 'すでに追加されています' : null
  return { customer_id: c.id, comp_name: c.comp_name ?? '', department: c.department ?? null, parent_name: c.parent_id ?? null, pref: c.pref ?? null, ok: !reason, reason }
}

export async function addScopeCustomer(customerId: number, ctx: DpCtx) {
  if (ctx.role !== 'admin') throw new DpError('テスト用の会員を追加できるのは管理者だけです', 403)
  const c = await checkScopeCustomer(customerId)
  if (!c.ok) throw new DpError(c.reason ?? '追加できません')
  await d1All('INSERT INTO dp_sync_scope (customer_id, comp_name, added_by) VALUES (?, ?, ?) ON CONFLICT (customer_id) DO NOTHING', [c.customer_id, c.comp_name, ctx.memberId])
  return c
}

export async function removeScopeCustomer(customerId: number, ctx: DpCtx) {
  if (ctx.role !== 'admin') throw new DpError('テスト用の会員を外せるのは管理者だけです', 403)
  if (baseScope()?.includes(customerId)) throw new DpError('この会員は設定で決めてあるので外せません')
  await d1All('DELETE FROM dp_sync_scope WHERE customer_id = ?', [customerId])
  return { ok: true }
}

/** いま取り込んでいるテスト用の会員の一覧 */
export async function listScope() {
  const base = baseScope()
  if (!base) return { enabled: false as const, customers: [] }
  const added = await d1All<{ customer_id: number; comp_name: string }>('SELECT customer_id, comp_name FROM dp_sync_scope ORDER BY customer_id').catch(() => [])
  const names = await d1All<{ id: number; comp_name: string; department: string | null }>('SELECT id, comp_name, department FROM dp_bcart_customers').catch(() => [])
  const nameOf = new Map(names.map((n) => [n.id, [n.comp_name, n.department].filter(Boolean).join(' ')]))
  // 確認待ち（OKを出す前）の会員は、まだ企業の一覧に並ばない。画面でそれと分かるように返す
  const logins = await d1All<{ customer_id: number; status: string }>('SELECT customer_id, status FROM dp_logins').catch(() => [])
  const waiting = new Set(logins.filter((l) => l.status === 'pending' || l.status === 'hold').map((l) => l.customer_id))
  return {
    enabled: true as const,
    customers: [
      ...base.map((id) => ({ customer_id: id, name: nameOf.get(id) ?? '', fixed: true, waiting: waiting.has(id) })),
      ...added.filter((a) => !base.includes(a.customer_id)).map((a) => ({ customer_id: a.customer_id, name: nameOf.get(a.customer_id) || a.comp_name, fixed: false, waiting: waiting.has(a.customer_id) })),
    ],
  }
}
