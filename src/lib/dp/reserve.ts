/**
 * 価格の予約と、通常セットの価格変更（サーバー専用）
 *   対象は3種類：専用商品（ページグループ × 価格グループ × 商品）／通常セット／卸価格。
 *   決めた日時（1時間きざみ）になったら、価格だけをBカートに入れる。専用ページのほかの未反映の変更は出さない。
 *   「今すぐ」も同じ道を通る（日時＝今）。同じ対象・同じ日時の予約は、新しいほうに置き換える。
 *
 * 安全装置は反映・商品登録と同じ：管理者だけ／試験中は決めた会員のページと、業務ポータルで登録した通常商品だけ
 */
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { createAdminClient } from '@/lib/supabase/admin'
import { allowedIds } from './apply'
import { bcart, getProduct, getSetsOfProduct, type BcartSet, type BcartSpecialPrice } from './bcart'
import { DpError, type DpCtx } from './errors'
import { recordQuietly, type PriceVia } from './price-history'
import { rowKey } from './price-table'
import { priceRuleMessage } from './pricing'
import { productTestMode } from './products'
import { searchWords } from './service'
import { mirrorProduct } from './sync'
import type { ReserveCheck, ReserveInput, ReserveWhen } from './reserve-types'

const now = () => new Date().toISOString()
const likeEsc = (w: string) => w.replace(/[\\%_]/g, (m) => '\\' + m)
const same = (a: unknown, b: unknown) => a != null && b != null && Math.abs(Number(a) - Number(b)) < 0.0001

/** 日本時間の日付と時 → UTC の日時 */
export function runAtOf(w: ReserveWhen): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(w.date)
  if (!m || !Number.isInteger(w.hour) || w.hour < 0 || w.hour > 23) throw new DpError('切り替える日時を選んでください')
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), w.hour - 9))
  if (Number.isNaN(t.getTime()) || new Date(t.getTime() + 9 * 3600_000).toISOString().slice(0, 10) !== w.date) throw new DpError('切り替える日時を選んでください')
  return t.toISOString()
}

interface Target {
  kind: 'page' | 'regular' | 'cost'; target_key: string
  company_id: number | null; item_key: string | null; price_list_id: number | null; set_id: number | null; cost_id: number | null
  name: string; place: string; group_name: string; quantity: number | null; tax_type_id: number; before_price: number | null
  blocked: string | null
}
const targetError = (message: string): Target => ({ kind: 'regular', target_key: '', company_id: null, item_key: null, price_list_id: null, set_id: null, cost_id: null, name: '', place: '', group_name: '', quantity: null, tax_type_id: 1, before_price: null, blocked: message })

/** 通常セットのうち、価格を変えてよいもの。試験中は、業務ポータルで登録した通常商品だけ */
async function regularProductGate(): Promise<(productId: number) => string | null> {
  if (!productTestMode()) return () => null
  const mine = new Set((await d1All<{ p: number }>('SELECT bcart_product_id p FROM dp_product_drafts WHERE bcart_product_id IS NOT NULL')).map((r) => r.p))
  return (id) => (mine.has(id) ? null : '試験中のため、価格を変えられる通常商品は、業務ポータルで登録したものだけです')
}

/** 予約の対象を、まとめて名前・いまの価格つきに直す */
async function resolveTargets(items: ReserveInput[]): Promise<Target[]> {
  const setIds = items.flatMap((i) => (i.target.kind === 'set' ? [i.target.set_id] : []))
  const costIds = items.flatMap((i) => (i.target.kind === 'cost' ? [i.target.cost_id] : []))
  const lineIds = items.flatMap((i) => (i.target.kind === 'line' ? [i.target.line_id] : []))
  const groupIds = items.flatMap((i) => (i.target.kind === 'page' ? [i.target.company_id] : []))

  const sets = new Map((setIds.length ? await d1All<{ id: number; product_id: number; product_name: string; name: string; quantity: number | null; tax_type_id: number | null; unit_price: number | null; is_dedicated: number }>(
    'SELECT id, product_id, product_name, name, quantity, tax_type_id, unit_price, is_dedicated FROM dp_bcart_sets WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(setIds)]) : []).map((r) => [r.id, r]))
  const gate = setIds.length ? await regularProductGate() : () => null
  const costs = new Map((costIds.length ? await d1All<{ id: number; maker_name: string | null; code: string | null; name: string; nyusu: number | null; price_new: number | null; active: number }>(
    'SELECT id, maker_name, code, name, nyusu, price_new, active FROM youkinavi_cost_master WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(costIds)]) : []).map((r) => [r.id, r]))

  // 専用商品：行のIDは「ページグループ × 商品」に直す。同じ商品が何ページにあっても、まとめて1つの予約にする
  type L = { id: number; sheet_id: number; company_id: number; company_name: string; name: string; quantity: number; maker_code: string | null; tax_type_id: number; applied: number }
  const companies = new Set(groupIds)
  if (lineIds.length) for (const r of await d1All<{ c: number }>('SELECT DISTINCT s.company_id c FROM dp_sheet_lines l JOIN dp_sheets s ON s.id = l.sheet_id WHERE l.id IN (SELECT value FROM json_each(?))', [JSON.stringify(lineIds)])) companies.add(r.c)
  const cj = JSON.stringify([...companies])
  const [lines, lists, prices, shown, allow] = companies.size ? await Promise.all([
    d1All<L>(`SELECT l.id, l.sheet_id, s.company_id, g.name company_name, l.name, l.quantity, l.maker_code, l.tax_type_id, (s.bcart_product_id IS NOT NULL AND l.bcart_set_id IS NOT NULL) applied
       FROM dp_sheet_lines l JOIN dp_sheets s ON s.id = l.sheet_id JOIN dp_companies g ON g.id = s.company_id
      WHERE s.company_id IN (SELECT value FROM json_each(?)) AND l.removed_at IS NULL ORDER BY s.id, l.sort, l.id`, [cj]),
    d1All<{ id: number; company_id: number; name: string; is_default: number }>('SELECT id, company_id, name, is_default FROM dp_price_lists WHERE company_id IN (SELECT value FROM json_each(?))', [cj]),
    d1All<{ line_id: number; price_list_id: number; unit_price: number }>(`SELECT p.line_id, p.price_list_id, p.unit_price FROM dp_prices p JOIN dp_sheet_lines l ON l.id = p.line_id JOIN dp_sheets s ON s.id = l.sheet_id
      WHERE s.company_id IN (SELECT value FROM json_each(?)) AND l.removed_at IS NULL`, [cj]),
    d1All<{ sheet_id: number; customer_id: number }>('SELECT ss.sheet_id, ss.customer_id FROM dp_sheet_stores ss JOIN dp_sheets s ON s.id = ss.sheet_id WHERE s.company_id IN (SELECT value FROM json_each(?))', [cj]),
    allowedIds(),
  ]) : [[], [], [], [], '*' as const]
  const byKey = new Map<string, L[]>()
  const keyOfLine = new Map<number, string>()
  for (const l of lines) {
    const k = `${l.company_id}:${rowKey(l)}`
    ;(byKey.get(k) ?? byKey.set(k, []).get(k)!).push(l)
    keyOfLine.set(l.id, k)
  }
  const listOf = new Map(lists.map((p) => [p.id, p]))
  const priceOf = new Map(prices.map((p) => [`${p.line_id}:${p.price_list_id}`, Number(p.unit_price)]))
  const viewers = new Map<number, number[]>()
  for (const s of shown) (viewers.get(s.sheet_id) ?? viewers.set(s.sheet_id, []).get(s.sheet_id)!).push(s.customer_id)

  return items.map((it): Target => {
    const t = it.target
    if (t.kind === 'cost') {
      const c = costs.get(t.cost_id)
      if (!c) return targetError(`卸価格 ${t.cost_id} が見つかりません`)
      return { kind: 'cost', target_key: `cost:${c.id}`, company_id: null, item_key: null, price_list_id: null, set_id: null, cost_id: c.id, name: [c.code, c.name].filter(Boolean).join(' '), place: c.maker_name ?? '', group_name: '', quantity: c.nyusu, tax_type_id: 1, before_price: c.price_new == null ? null : Number(c.price_new), blocked: null }
    }
    if (t.kind === 'set') {
      const s = sets.get(t.set_id)
      if (!s) return targetError(`セット ${t.set_id} が見つかりません`)
      return {
        kind: 'regular', target_key: `set:${s.id}`, company_id: null, item_key: null, price_list_id: null, set_id: s.id, cost_id: null, name: s.name, place: s.product_name, group_name: '',
        quantity: s.quantity, tax_type_id: s.tax_type_id ?? 1, before_price: s.unit_price == null ? null : Number(s.unit_price),
        blocked: s.is_dedicated ? '専用商品の価格は、価格グループの画面から予約してください' : gate(s.product_id),
      }
    }
    const pl = listOf.get(t.price_list_id)
    const key = t.kind === 'line' ? keyOfLine.get(t.line_id) : `${t.company_id}:${t.key}`
    const ls = key ? byKey.get(key) : undefined
    if (!ls?.length) return targetError('この商品は、どの専用ページにも載っていません')
    const head = ls[0]
    if (!pl || pl.company_id !== head.company_id) return targetError('価格グループが見つかりません')
    const each = ls.map((l) => priceOf.get(`${l.id}:${pl.id}`) ?? null)
    const ng = allow === '*' ? [] : [...new Set(ls.filter((l) => l.applied).flatMap((l) => viewers.get(l.sheet_id) ?? []).filter((c) => !allow.has(c)))]
    return {
      kind: 'page', target_key: `page:${head.company_id}:${pl.id}:${rowKey(head)}`, company_id: head.company_id, item_key: rowKey(head), price_list_id: pl.id, set_id: null, cost_id: null,
      name: head.name, place: head.company_name, group_name: pl.name, quantity: head.quantity, tax_type_id: head.tax_type_id, before_price: each.every((p) => p === each[0]) ? each[0] : null,
      blocked: ng.length ? '試験中のため、価格を変えられるのは、試験用の会員にだけ見せる専用ページです' : null,
    }
  })
}

/** 入れてよいかを確かめる（書き込まない） */
export async function checkReservations(items: ReserveInput[]): Promise<{ targets: Target[]; checks: ReserveCheck[] }> {
  const targets = await resolveTargets(items)
  const t0 = Date.now()
  const runAts = items.map((i) => { try { return i.when === 'now' ? now() : runAtOf(i.when) } catch { return null } })
  const waiting = targets.length ? await d1All<{ id: number; target_key: string; run_at: string; unit_price: number }>(
    `SELECT id, target_key, run_at, unit_price FROM dp_price_reservations WHERE status = 'waiting' AND target_key IN (SELECT value FROM json_each(?))`, [JSON.stringify([...new Set(targets.map((t) => t.target_key).filter(Boolean))])]) : []
  const waitOf = new Map<string, typeof waiting>()
  for (const w of waiting) (waitOf.get(w.target_key) ?? waitOf.set(w.target_key, []).get(w.target_key)!).push(w)
  const seen = new Map<string, number>()
  const checks = items.map((it, i): ReserveCheck => {
    const t = targets[i], run_at = runAts[i]
    const price = Number(it.unit_price)
    let error: string | null = t.blocked
    if (!error && (!Number.isFinite(price) || price <= 0)) error = '新しい単価を入れてください'
    if (!error && Math.round(price * 100) / 100 !== price) error = '単価は小数2桁までです'
    if (!error && t.kind !== 'cost') error = priceRuleMessage(price, t.quantity ?? 1, t.tax_type_id)
    if (!error && !run_at) error = '切り替える日時を選んでください'
    if (!error && it.when !== 'now' && Date.parse(run_at!) <= t0) error = '切り替える日時が過ぎています。これからの時刻を選んでください'
    const k = `${t.target_key}@${it.when === 'now' ? 'now' : run_at}`
    if (!error && seen.has(k) && seen.get(k) !== price) error = '同じ商品・同じ日時に、違う価格が入っています'
    if (!error) seen.set(k, price)
    const ws = waitOf.get(t.target_key) ?? []
    const big = t.before_price != null && t.before_price > 0 && Math.abs(price - t.before_price) > t.before_price * 0.5
    return {
      index: i, ok: !error, error, kind: t.kind, name: t.name, place: t.place, group_name: t.group_name, quantity: t.quantity, before_price: t.before_price, unit_price: price, run_at,
      same_price: same(t.before_price, price),
      warning: error ? null : big ? `いまの価格から5割を超えて変わります（${t.before_price}円 → ${price}円）` : null,
      replaces: it.when === 'now' ? null : ws.find((w) => w.run_at === run_at)?.unit_price ?? null,
      others: ws.filter((w) => w.run_at !== run_at).map((w) => ({ run_at: w.run_at, unit_price: w.unit_price })),
    }
  })
  return { targets, checks }
}

const adminOnly = (ctx: DpCtx) => { if (ctx.role !== 'admin') throw new DpError('価格の変更・予約ができるのは管理者だけです', 403) }

/** 予約を入れる。1件でも入れられないものがあれば、全部入れない */
export async function createReservations(items: ReserveInput[], ctx: DpCtx) {
  adminOnly(ctx)
  if (!items.length) throw new DpError('予約する価格がありません')
  const { targets, checks } = await checkReservations(items)
  const bad = checks.filter((c) => !c.ok)
  if (bad.length) throw new DpError(`${bad[0].name ? `${bad[0].name}: ` : ''}${bad[0].error}${bad.length > 1 ? `（ほか ${bad.length - 1}件）` : ''}`)
  const t = now()
  const rows = new Map<string, Record<string, unknown>>()
  checks.forEach((c, i) => {
    const g = targets[i]
    rows.set(`${g.target_key}@${c.run_at}`, {
      kind: g.kind, target_key: g.target_key, company_id: g.company_id, item_key: g.item_key, price_list_id: g.price_list_id, set_id: g.set_id, cost_id: g.cost_id,
      name: g.name, place: g.place, group_name: g.group_name, quantity: g.quantity, before_price: g.before_price, unit_price: c.unit_price, run_at: c.run_at,
    })
  })
  const list = [...rows.values()]
  const ids: number[] = []
  const pick = (k: string) => `json_extract(j.value, '$.${k}')`
  const cols = ['kind', 'target_key', 'company_id', 'item_key', 'price_list_id', 'set_id', 'cost_id', 'name', 'place', 'group_name', 'quantity', 'before_price', 'unit_price', 'run_at']
  for (let i = 0; i < list.length; i += 500) {
    const j = JSON.stringify(list.slice(i, i + 500))
    const r = await d1All<{ id: number }>(
      `INSERT INTO dp_price_reservations (${cols.join(', ')}, created_by, via, created_at)
       SELECT ${cols.map(pick).join(', ')}, ?2, ?3, ?4 FROM json_each(?1) j WHERE true
       ON CONFLICT (target_key, run_at) WHERE status = 'waiting' DO UPDATE SET unit_price = excluded.unit_price, before_price = excluded.before_price, created_by = excluded.created_by, via = excluded.via, created_at = excluded.created_at, attempts = 0, error = NULL
       RETURNING id`, [j, ctx.memberId, ctx.via, t])
    ids.push(...r.map((x) => x.id))
  }
  return { ids, count: list.length }
}

/** 予約を取り消す（まだ切り替わっていないものだけ） */
export async function cancelReservations(ids: number[], ctx: DpCtx) {
  adminOnly(ctx)
  const r = await d1All<{ id: number }>(`UPDATE dp_price_reservations SET status = 'canceled', canceled_by = ?, done_at = ? WHERE status = 'waiting' AND id IN (SELECT value FROM json_each(?)) RETURNING id`, [ctx.memberId, now(), JSON.stringify(ids)])
  return { canceled: r.length }
}

const PAGE = 100
export async function listReservations(f: { state?: 'waiting' | 'past'; q?: string; company_id?: number; set_ids?: number[]; page?: number } = {}) {
  const where = [f.state === 'past' ? `r.status IN ('done', 'failed', 'canceled')` : `r.status IN ('waiting', 'running')`]
  const args: unknown[] = []
  if (f.company_id) { where.push('r.company_id = ?'); args.push(f.company_id) }
  if (f.set_ids) { where.push('r.set_id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(f.set_ids)) }
  for (const w of searchWords(f.q ?? '')) { where.push(`lower(r.name || ' ' || r.place || ' ' || r.group_name) LIKE ? ESCAPE '\\'`); args.push(`%${likeEsc(w)}%`) }
  const page = Math.max(0, f.page ?? 0)
  const [rows, [count], groups] = await Promise.all([
    d1All<{ id: number; kind: 'page' | 'regular' | 'cost'; company_id: number | null; item_key: string | null; price_list_id: number | null; set_id: number | null; name: string; place: string; group_name: string; quantity: number | null; before_price: number | null; unit_price: number; run_at: string; status: string; error: string | null; done_at: string | null; member: string | null }>(
      `SELECT r.id, r.kind, r.company_id, r.item_key, r.price_list_id, r.set_id, r.name, r.place, r.group_name, r.quantity, r.before_price, r.unit_price, r.run_at, r.status, r.error, r.done_at, m.name member
         FROM dp_price_reservations r LEFT JOIN sfa_members m ON m.id = r.created_by WHERE ${where.join(' AND ')}
        ORDER BY ${f.state === 'past' ? 'coalesce(r.done_at, r.run_at) DESC, r.id DESC' : 'r.run_at, r.place, r.id'} LIMIT ? OFFSET ?`, [...args, PAGE, page * PAGE]),
    d1All<{ n: number }>(`SELECT count(*) n FROM dp_price_reservations r WHERE ${where.join(' AND ')}`, args),
    f.state === 'past' ? Promise.resolve([]) : d1All<{ run_at: string; n: number }>(`SELECT r.run_at, count(*) n FROM dp_price_reservations r WHERE ${where.join(' AND ')} GROUP BY r.run_at ORDER BY r.run_at`, args),
  ])
  return { rows, total: count?.n ?? 0, page, page_size: PAGE, groups }
}

// =============================================================
// 切り替え
// =============================================================
interface ResRow { id: number; kind: 'page' | 'regular' | 'cost'; company_id: number | null; item_key: string | null; price_list_id: number | null; set_id: number | null; cost_id: number | null; name: string; unit_price: number; run_at: string; attempts: number; created_by: number | null; via: string; member: string | null }
type Special = Record<string, BcartSpecialPrice>
interface SetState { product_id: number; unit0: number | null; special0: Special; unit: number | null; special: Special; by: number[] }

const MAX_TRIES = 3
// 1回に処理する件数。Cloudflare は1回の処理で D1 を1000回までしか呼べない（1件で最大9回ほど使う）。残りは worker.ts が続けて呼ぶ
const RUN_LIMIT = 100
const READ_FIRST_LIMIT = 20   // このくらいの商品数までなら、切り替える前にBカートの今の中身を読み直す
const canonSpecial = (s: Special) => JSON.stringify(Object.entries(s).sort(([a], [b]) => Number(a) - Number(b)).map(([c, v]) => [c, Number(v.unit_price), v.volume_discount ?? null]))
const cleanSpecial = (s: Record<string, BcartSpecialPrice> | null | undefined): Special =>
  Object.fromEntries(Object.entries(s ?? {}).map(([c, v]) => [c, v.volume_discount ? { unit_price: Number(v.unit_price), volume_discount: v.volume_discount } : { unit_price: Number(v.unit_price) }]))

/**
 * 時間になった予約を実行する。ids を渡すと、その予約だけをすぐ実行する（「今すぐ」用。失敗してもやり直さない）。
 * 途中で止まっても、単価は「この値にする」という書き込みなので、やり直して二重になることはない。
 */
export async function runReservations(opts: { ids?: number[]; limit?: number } = {}) {
  const t = now()
  // 途中で止まったものを戻す
  await d1All(`UPDATE dp_price_reservations SET status = 'waiting' WHERE status = 'running' AND claimed_at < ?`, [new Date(Date.now() - 30 * 60_000).toISOString()])
  // うまくいかなかったものは、続けてではなく次の時間にやり直す
  const pick = opts.ids ? 'id IN (SELECT value FROM json_each(?))' : `run_at <= ? AND (attempts = 0 OR claimed_at < '${new Date(Date.now() - 30 * 60_000).toISOString()}')`
  const claimed = await d1All<{ id: number }>(
    `UPDATE dp_price_reservations SET status = 'running', claimed_at = ?, attempts = attempts + 1
      WHERE id IN (SELECT id FROM dp_price_reservations WHERE status = 'waiting' AND ${pick} ORDER BY run_at, id LIMIT ?) RETURNING id`,
    [t, opts.ids ? JSON.stringify(opts.ids) : t, opts.limit ?? RUN_LIMIT])
  if (!claimed.length) return { done: 0, failed: 0, retry: 0, remaining: 0 }
  const rows = await d1All<ResRow>(
    `SELECT r.id, r.kind, r.company_id, r.item_key, r.price_list_id, r.set_id, r.cost_id, r.name, r.unit_price, r.run_at, r.attempts, r.created_by, r.via, m.name member
       FROM dp_price_reservations r LEFT JOIN sfa_members m ON m.id = r.created_by WHERE r.id IN (SELECT value FROM json_each(?)) ORDER BY r.run_at, r.id`, [JSON.stringify(claimed.map((c) => c.id))])
  const errors = new Map<number, string>()
  const fail = (id: number, e: unknown) => { if (!errors.has(id)) errors.set(id, e instanceof Error ? e.message : String(e)) }

  // 卸価格：違う商品は6件ずつ同時に。同じ商品の予約が続くときは、時刻の順のまま
  const costs = new Map<number, ResRow[]>()
  for (const r of rows) if (r.kind === 'cost') (costs.get(r.cost_id!) ?? costs.set(r.cost_id!, []).get(r.cost_id!)!).push(r)
  const queue = [...costs.values()]
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let g = queue.shift(); g; g = queue.shift()) for (const r of g) { try { await applyCost(r, !!opts.ids) } catch (e) { fail(r.id, e) } }
  }))
  const priced = rows.filter((x) => x.kind !== 'cost')
  if (priced.length) { try { await applySets(priced, errors, fail, opts.ids ? 'now' : 'reserve') } catch (e) { for (const r of priced) fail(r.id, e) } }

  const end = now()
  const ok = rows.filter((r) => !errors.has(r.id)), ng = rows.filter((r) => errors.has(r.id))
  const giveUp = ng.filter((r) => opts.ids || r.attempts >= MAX_TRIES)
  const giveUpIds = new Set(giveUp.map((r) => r.id))
  if (ok.length) await d1All(`UPDATE dp_price_reservations SET status = 'done', done_at = ?, error = NULL WHERE id IN (SELECT value FROM json_each(?))`, [end, JSON.stringify(ok.map((r) => r.id))])
  await d1Batch(ng.map((r) => giveUpIds.has(r.id)
    ? { sql: `UPDATE dp_price_reservations SET status = 'failed', done_at = ?, error = ? WHERE id = ?`, params: [end, errors.get(r.id)!.slice(0, 500), r.id] }
    : { sql: `UPDATE dp_price_reservations SET status = 'waiting', error = ? WHERE id = ?`, params: [errors.get(r.id)!.slice(0, 500), r.id] }))
  const [{ n }] = opts.ids ? [{ n: 0 }] : await d1All<{ n: number }>(`SELECT count(*) n FROM dp_price_reservations WHERE status = 'waiting' AND run_at <= ? AND attempts = 0`, [t])
  return { done: ok.length, failed: giveUp.length, retry: ng.length - giveUp.length, remaining: n, first_error: ng.length ? errors.get(ng[0].id) : undefined }
}

/** 卸価格：いまの保存処理をそのまま使う（前の価格と、誰がいつ変えたかが履歴に残る） */
async function applyCost(r: ResRow, immediate: boolean) {
  const { data, error } = await createAdminClient().rpc('youkinavi_master_save', {
    p_id: r.cost_id, p_price_new: Number(r.unit_price), p_operator: r.member ?? '業務ポータル', p_source: immediate ? '業務ポータル' : '業務ポータルの予約', p_force: true,
  })
  if (error) throw new Error(error.message)
  const res = data as { result?: string; reason?: string } | null
  if (res?.result === 'blocked') throw new Error(res.reason ?? '卸価格を保存できませんでした')
}

async function applySets(rows: ResRow[], errors: Map<number, string>, fail: (id: number, e: unknown) => void, how: 'now' | 'reserve') {
  const pageRows = rows.filter((r) => r.kind === 'page')
  // 入れてよい対象かを、切り替えるときにも確かめる（予約したあとに見せる会員が変わることがあるため）
  const targets = await resolveTargets(rows.map((r): ReserveInput => ({
    target: r.kind === 'regular' ? { kind: 'set', set_id: r.set_id! } : { kind: 'page', company_id: r.company_id!, key: r.item_key!, price_list_id: r.price_list_id! }, unit_price: r.unit_price, when: 'now',
  })))
  const live = rows.filter((r, i) => { if (targets[i].blocked) { fail(r.id, new Error(targets[i].blocked!)); return false } return true })

  // ---- 専用商品の行・会員・価格グループ ----
  const cj = JSON.stringify([...new Set(pageRows.map((r) => r.company_id))])
  type L = { id: number; sheet_id: number; company_id: number; name: string; quantity: number; maker_code: string | null; bcart_set_id: number | null; product_id: number | null }
  const [lines, lists, stores, shown, prices] = pageRows.length ? await Promise.all([
    d1All<L>(`SELECT l.id, l.sheet_id, s.company_id, l.name, l.quantity, l.maker_code, l.bcart_set_id, s.bcart_product_id product_id FROM dp_sheet_lines l JOIN dp_sheets s ON s.id = l.sheet_id
      WHERE s.company_id IN (SELECT value FROM json_each(?)) AND l.removed_at IS NULL`, [cj]),
    d1All<{ id: number; is_default: number }>('SELECT id, is_default FROM dp_price_lists WHERE company_id IN (SELECT value FROM json_each(?))', [cj]),
    d1All<{ company_id: number; customer_id: number; price_list_id: number | null }>('SELECT company_id, customer_id, price_list_id FROM dp_company_stores WHERE company_id IN (SELECT value FROM json_each(?))', [cj]),
    d1All<{ sheet_id: number; customer_id: number }>('SELECT ss.sheet_id, ss.customer_id FROM dp_sheet_stores ss JOIN dp_sheets s ON s.id = ss.sheet_id WHERE s.company_id IN (SELECT value FROM json_each(?))', [cj]),
    d1All<{ line_id: number; price_list_id: number }>('SELECT p.line_id, p.price_list_id FROM dp_prices p JOIN dp_sheet_lines l ON l.id = p.line_id JOIN dp_sheets s ON s.id = l.sheet_id WHERE s.company_id IN (SELECT value FROM json_each(?))', [cj]),
  ]) : [[], [], [], [], []]
  const isDefault = new Map(lists.map((p) => [p.id, !!p.is_default]))
  const groupOf = new Map(stores.map((s) => [`${s.company_id}:${s.customer_id}`, s.price_list_id]))
  const hasPrice = new Set(prices.map((p) => `${p.line_id}:${p.price_list_id}`))
  const viewersOf = (l: L) => shown.filter((s) => s.sheet_id === l.sheet_id).map((s) => s.customer_id)
  const linesOf = new Map(live.filter((r) => r.kind === 'page').map((r) => [r.id, lines.filter((l) => l.company_id === r.company_id && rowKey(l) === r.item_key)]))

  // ---- 触るセットの、いまの価格 ----
  const setIds = [...new Set(live.flatMap((r) => (r.kind === 'regular' ? [r.set_id!] : linesOf.get(r.id)!.map((l) => l.bcart_set_id).filter((x): x is number => !!x))))]
  const readMirror = () => d1All<{ id: number; product_id: number; unit_price: number | null; special_price: string | null }>(
    'SELECT id, product_id, unit_price, special_price FROM dp_bcart_sets WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(setIds)])
  let mirror = await readMirror()
  const productOf = new Map(mirror.map((m) => [m.id, m.product_id]))
  for (const l of lines) if (l.bcart_set_id && l.product_id) productOf.set(l.bcart_set_id, l.product_id)
  const products = [...new Set(setIds.map((i) => productOf.get(i)).filter((x): x is number => !!x))]
  // 会員ごとの価格は丸ごと置き換わるので、それを送る商品は必ず読み直す。件数が少ないときは全部読み直す
  const needsSpecial = new Set(live.filter((r) => r.kind === 'page').flatMap((r) => linesOf.get(r.id)!.filter((l) => l.product_id && (!isDefault.get(r.price_list_id!) || viewersOf(l).some((c) => { const g = groupOf.get(`${l.company_id}:${c}`); return !!g && !isDefault.get(g) && hasPrice.has(`${l.id}:${g}`) }))).map((l) => l.product_id!)))
  const broken = new Map<number, string>()
  for (const pid of products.length <= READ_FIRST_LIMIT ? products : products.filter((p) => needsSpecial.has(p))) {
    try {
      const [p, sets] = await Promise.all([getProduct(pid), getSetsOfProduct(pid)])
      await mirrorProduct(p, sets, { via: 'bcart' })
      const alive = new Set(sets.map((s) => s.id))
      for (const s of setIds) if (productOf.get(s) === pid && !alive.has(s)) broken.set(s, `セット ${s} がBカートに見つかりません`)
    } catch (e) { for (const s of setIds) if (productOf.get(s) === pid) broken.set(s, e instanceof Error ? e.message : String(e)) }
  }
  mirror = await readMirror()
  const state = new Map<number, SetState>(mirror.map((m) => {
    const special = cleanSpecial(m.special_price ? JSON.parse(m.special_price) as Special : null)
    return [m.id, { product_id: m.product_id, unit0: m.unit_price == null ? null : Number(m.unit_price), special0: special, unit: m.unit_price == null ? null : Number(m.unit_price), special: { ...special }, by: [] }]
  }))

  // ---- 予約の順に、新しい価格を重ねる ----
  for (const r of live) {
    const price = Number(r.unit_price)
    const ids = r.kind === 'regular' ? [r.set_id!] : linesOf.get(r.id)!.map((l) => l.bcart_set_id).filter((x): x is number => !!x)
    const bad = ids.find((i) => broken.has(i) || !state.has(i))
    if (bad) { fail(r.id, new Error(broken.get(bad) ?? `セット ${bad} がBカートに見つかりません`)); continue }
    if (r.kind === 'regular') { const s = state.get(r.set_id!)!; s.unit = price; s.by.push(r.id); continue }
    for (const l of linesOf.get(r.id)!) {
      if (!l.bcart_set_id) continue   // まだ反映していない行は、業務ポータルの中の価格だけ変える
      const s = state.get(l.bcart_set_id)!
      s.by.push(r.id)
      if (isDefault.get(r.price_list_id!)) {
        // 自分の価格グループに価格がある会員は、標準を変えても今の価格のままにする
        for (const c of viewersOf(l)) {
          const g = groupOf.get(`${l.company_id}:${c}`)
          if (g && !isDefault.get(g) && hasPrice.has(`${l.id}:${g}`) && !s.special[String(c)] && s.unit != null) s.special[String(c)] = { unit_price: s.unit }
        }
        s.unit = price
        for (const c of viewersOf(l)) if (s.special[String(c)] && !s.special[String(c)].volume_discount && same(s.special[String(c)].unit_price, price)) delete s.special[String(c)]
      } else {
        for (const c of viewersOf(l)) if (groupOf.get(`${l.company_id}:${c}`) === r.price_list_id) {
          const vd = s.special[String(c)]?.volume_discount
          if (same(s.unit, price) && !vd) delete s.special[String(c)]
          else s.special[String(c)] = vd ? { unit_price: price, volume_discount: vd } : { unit_price: price }
        }
      }
    }
  }

  // ---- Bカートに送る（まとめて50セットずつ。断られたら1つずつ） ----
  const writes = [...state].filter(([, s]) => s.by.length).map(([id, s]) => ({
    id, s, body: { ...(same(s.unit0, s.unit) ? {} : { unit_price: s.unit }), ...(canonSpecial(s.special0) === canonSpecial(s.special) ? {} : { special_price: s.special }) } as Record<string, unknown>,
  })).filter((w) => Object.keys(w.body).length)
  const wrote: number[] = []
  const saved = async (sets: Array<Pick<BcartSet, 'id' | 'unit_price' | 'special_price'>>) => {
    const t = now()
    await d1Batch(sets.map((x) => ({ sql: 'UPDATE dp_bcart_sets SET unit_price = ?, special_price = ?, synced_at = ? WHERE id = ?', params: [x.unit_price, x.special_price && Object.keys(x.special_price).length ? JSON.stringify(x.special_price) : null, t, x.id] })))
    wrote.push(...sets.map((x) => x.id))
  }
  const listOf = (json: unknown): BcartSet[] => { const j = json as { product_sets?: BcartSet[]; product_set?: BcartSet }; return j.product_sets ?? (j.product_set ? [j.product_set] : []) }
  for (let i = 0; i < writes.length; i += 50) {
    const part = writes.slice(i, i + 50)
    const confirm = async (list: BcartSet[], ws: typeof part) => {
      const got = new Map(list.map((x) => [x.id, x]))
      for (const w of ws) if (!got.has(w.id) || (w.body.unit_price !== undefined && !same(got.get(w.id)!.unit_price, w.body.unit_price))) for (const id of w.s.by) fail(id, new Error(`セット ${w.id} の価格が、Bカートで変わったことを確かめられませんでした`))
      await saved(ws.filter((w) => got.has(w.id)).map((w) => got.get(w.id)!))
    }
    try {
      await confirm(listOf(await bcart('PATCH', '/product_sets', { product_sets: part.map((w) => ({ id: w.id, ...w.body })) })), part)
    } catch {
      for (const w of part) {
        try { await confirm(listOf(await bcart('PATCH', `/product_sets/${w.id}`, w.body)), [w]) } catch (e) { for (const id of w.s.by) fail(id, e) }
      }
    }
  }
  // 履歴：どの予約・どの人で変わったか
  const byMember = new Map<string, number[]>()
  const reservationOf = new Map<number, number>()
  for (const id of wrote) {
    const rid = state.get(id)!.by.at(-1)!
    const r = rows.find((x) => x.id === rid)!
    if (how === 'reserve') reservationOf.set(id, rid)
    const k = `${r.created_by ?? ''}|${r.via}`
    ;(byMember.get(k) ?? byMember.set(k, []).get(k)!).push(id)
  }
  for (const [k, ids] of byMember) {
    const [m, via] = k.split('|')
    await recordQuietly({ via: how === 'reserve' ? 'reserve' : (via as PriceVia), memberId: m ? Number(m) : null, setIds: ids, reservationOf: how === 'reserve' ? reservationOf : undefined })
  }
  await saveInPortal(live.filter((r) => !errors.has(r.id)), linesOf)
}

/** 業務ポータルの中の価格もそろえる（このあとの「反映」で前の価格に戻らないように）。専用ページの「未反映の変更あり」は付けない */
async function saveInPortal(live: ResRow[], linesOf: Map<number, Array<{ id: number; sheet_id: number }>>) {
  const t = now()
  // 専用商品：予約の順のまま、まとめて流す
  await d1Batch(live.filter((r) => r.kind === 'page').flatMap((r) => {
    const price = Number(r.unit_price), ls = linesOf.get(r.id) ?? []
    return [
      ...ls.map((l) => ({
        sql: `INSERT INTO dp_prices (line_id, price_list_id, unit_price, updated_at) VALUES (?, ?, ?, ?)
              ON CONFLICT (line_id, price_list_id) DO UPDATE SET unit_price = excluded.unit_price, updated_at = excluded.updated_at`, params: [l.id, r.price_list_id, price, t] as unknown[],
      })),
      ...[...new Set(ls.map((l) => l.sheet_id))].map((sid) => ({
        sql: 'INSERT INTO dp_events (company_id, sheet_id, member_id, via, action, detail) VALUES (?, ?, ?, ?, ?, ?)',
        params: [r.company_id, sid, r.created_by, 'system', 'price.reserved', JSON.stringify({ name: r.name, unit_price: price, reservation_id: r.id })] as unknown[],
      })),
    ]
  }))
  // 通常セット：業務ポータルで登録した商品だけ、登録の内容（下書き）の単価もそろえる
  const regular = live.filter((r) => r.kind === 'regular')
  if (!regular.length) return
  const owners = new Map((await d1All<{ set_id: number; id: number }>(
    'SELECT s.id set_id, d.id FROM dp_bcart_sets s JOIN dp_product_drafts d ON d.bcart_product_id = s.product_id WHERE s.id IN (SELECT value FROM json_each(?))', [JSON.stringify(regular.map((r) => r.set_id))])).map((x) => [x.set_id, x.id]))
  for (const r of regular) {
    const id = owners.get(r.set_id!)
    if (!id) continue
    try {
      const [d] = await d1All<{ data: string }>('SELECT data FROM dp_product_drafts WHERE id = ?', [id])
      const data = JSON.parse(d.data) as { sets?: Array<{ bcart_set_id?: number | null; unit_price?: number | null }> }
      const hit = data.sets?.find((s) => s.bcart_set_id === r.set_id)
      if (hit) { hit.unit_price = Number(r.unit_price); await d1All('UPDATE dp_product_drafts SET data = ? WHERE id = ?', [JSON.stringify(data), id]) }
    } catch { /* 登録の内容が読めないときは、そのまま */ }
  }
}

/** 価格を今すぐ変える（予約と同じ道を通る） */
export async function changePricesNow(items: ReserveInput[], ctx: DpCtx) {
  const made = await createReservations(items.map((i) => ({ ...i, when: 'now' as const })), ctx)
  const r = await runReservations({ ids: made.ids, limit: made.ids.length })
  if (r.failed) throw new DpError(`${r.failed}件の価格を変えられませんでした: ${r.first_error ?? ''}`, 502)
  return { ok: true, changed: r.done }
}

// =============================================================
// まとめて予約するための一覧（CSV）
// =============================================================
export interface BulkRow { id: string; kind: string; place: string; name: string; quantity: number | null; group_name: string; price: number | null }
/** まとめて予約する表の中身。新しい単価を入れて戻してもらう */
export async function bulkRows(f: { kind: 'page' | 'regular' | 'cost'; q?: string }): Promise<BulkRow[]> {
  const ws = searchWords(f.q ?? '')
  if (f.kind === 'regular') {
    const gate = await regularProductGate()
    const rows = await d1All<{ id: number; product_id: number; product_name: string; name: string; quantity: number | null; unit_price: number | null }>(
      `SELECT id, product_id, product_name, name, quantity, unit_price FROM dp_bcart_sets WHERE is_dedicated = 0 AND set_flag = '表示' ${ws.map(() => "AND search_key LIKE ? ESCAPE '\\'").join(' ')} ORDER BY product_id, id LIMIT 20000`, ws.map((w) => `%${likeEsc(w)}%`))
    return rows.filter((r) => !gate(r.product_id)).map((r) => ({ id: `S${r.id}`, kind: '通常セット', place: r.product_name, name: r.name, quantity: r.quantity, group_name: '', price: r.unit_price }))
  }
  if (f.kind === 'cost') {
    const rows = await d1All<{ id: number; maker_name: string | null; code: string | null; name: string; nyusu: number | null; price_new: number | null }>(
      `SELECT id, maker_name, code, name, nyusu, price_new FROM youkinavi_cost_master WHERE active = 1 ${ws.map(() => `AND lower(coalesce(maker_name, '') || ' ' || coalesce(code, '') || ' ' || name) LIKE ? ESCAPE '\\'`).join(' ')} ORDER BY maker_id, code, id LIMIT 20000`, ws.map((w) => `%${likeEsc(w)}%`))
    return rows.map((r) => ({ id: `C${r.id}`, kind: '卸価格', place: r.maker_name ?? '', name: [r.code, r.name].filter(Boolean).join(' '), quantity: r.nyusu, group_name: '', price: r.price_new }))
  }
  const rows = await d1All<{ line_id: number; pl: number; grp: string; company_id: number; name: string; quantity: number; maker_code: string | null; pl_name: string; unit_price: number }>(
    `SELECT l.id line_id, pl.id pl, g.name grp, g.id company_id, l.name, l.quantity, l.maker_code, pl.name pl_name, p.unit_price
       FROM dp_prices p JOIN dp_sheet_lines l ON l.id = p.line_id AND l.removed_at IS NULL JOIN dp_sheets s ON s.id = l.sheet_id JOIN dp_companies g ON g.id = s.company_id
       JOIN dp_price_lists pl ON pl.id = p.price_list_id
      ${ws.length ? `WHERE ${ws.map(() => "lower(g.name || ' ' || s.name || ' ' || l.name || ' ' || coalesce(l.maker_code, '')) LIKE ? ESCAPE '\\'").join(' AND ')}` : ''}
      ORDER BY g.name, g.id, l.sort, l.id, pl.is_default DESC, pl.id LIMIT 20000`, ws.map((w) => `%${likeEsc(w)}%`))
  const seen = new Set<string>()
  return rows.filter((r) => { const k = `${r.company_id}:${r.pl}:${rowKey(r)}`; if (seen.has(k)) return false; seen.add(k); return true })
    .map((r) => ({ id: `L${r.line_id}-${r.pl}`, kind: '専用商品', place: r.grp, name: r.name, quantity: r.quantity, group_name: r.pl_name, price: r.unit_price }))
}
