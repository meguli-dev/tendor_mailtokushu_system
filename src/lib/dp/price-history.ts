/**
 * 販売価格の履歴（サーバー専用）
 *   Bカートのセット1つにつき「この価格だった期間」を1件ずつ残す（dp_price_versions）。valid_to が空のものが今の価格。
 *   Bカートの写し（dp_bcart_sets）を書き換えたあとに recordPriceChanges を呼ぶと、前と違うものだけ記録する。
 *   だから、業務ポータル・予約・Bカートの管理画面のどこで変えても同じ形で残る（管理画面の分は朝の読み込みで気づく）。
 */
import { d1All, d1Batch } from '@/lib/d1/server-db'
import type { DpCtx } from './errors'
import { searchWords } from './service'

export type PriceVia = 'start' | 'new' | 'bcart' | 'screen' | 'mcp' | 'gpt' | 'system' | 'reserve'
/** 価格が変わったとみなすもの（記録を始めた日の価格と、初回登録は入れない） */
export const CHANGE_WHERE = "v.via NOT IN ('start', 'new')"

const STARTED = 'price_history_started'
const now = () => new Date().toISOString()
const likeEsc = (w: string) => w.replace(/[\\%_]/g, (m) => '\\' + m)

/** 会員ごとの価格を、比べられる形（会員ID → 単価）にする */
export function specialPrices(json: string | null | undefined): Map<number, number> {
  const out = new Map<number, number>()
  if (!json) return out
  try {
    for (const [cid, v] of Object.entries(JSON.parse(json) as Record<string, { unit_price?: number | string } | null>)) {
      const n = Number(v?.unit_price)
      if (v?.unit_price != null && Number.isFinite(n)) out.set(Number(cid), n)
    }
  } catch { /* 壊れていたら会員ごとの価格なしとして扱う */ }
  return out
}
const num = (v: unknown) => (v == null ? null : Math.round(Number(v) * 10000) / 10000)
const canon = (json: string | null) => [...specialPrices(json)].sort((a, b) => a[0] - b[0]).map(([c, p]) => `${c}:${num(p)}`).join(',')

/** 記録を始めた日時。まだなら null（始めるのは、Bカートを全部読み直した直後） */
export async function priceHistoryStartedAt(): Promise<string | null> {
  return (await d1All<{ value: string }>('SELECT value FROM dp_marks WHERE key = ?', [STARTED]))[0]?.value ?? null
}

interface DiffRow {
  id: number; product_id: number; product_name: string; name: string; is_dedicated: number; product_visible_customer_id: string | null
  quantity: number | null; unit_price: number | null; special_price: string | null
  vid: number; v_quantity: number | null; v_unit_price: number | null; v_special_price: string | null
}

/**
 * 写しと「今の価格」を比べ、変わったものを記録する。
 *   full     : Bカートを全部読み直した直後だけ true。最初の1回は、いまの価格を「記録を始めた日の価格」として入れる
 *   productIds / setIds : 書き換えた範囲だけ見るとき
 */
export async function recordPriceChanges(opts: { via: PriceVia; memberId?: number | null; full?: boolean; productIds?: number[]; setIds?: number[]; reservationOf?: Map<number, number> }) {
  const started = await priceHistoryStartedAt()
  if (!started && !opts.full) return { changed: 0, added: 0, started: false }
  const t = now()
  if (opts.productIds && !opts.productIds.length) return { changed: 0, added: 0, started: true }
  if (opts.setIds && !opts.setIds.length) return { changed: 0, added: 0, started: true }
  // 範囲の指定は、バインドの数（100個まで）に当たらないよう JSON で1つにして渡す
  const scope = opts.setIds ? 'AND s.id IN (SELECT value FROM json_each(?))' : opts.productIds ? 'AND s.product_id IN (SELECT value FROM json_each(?))' : ''
  const args = opts.setIds ? [JSON.stringify(opts.setIds)] : opts.productIds ? [JSON.stringify(opts.productIds)] : []

  const rows = await d1All<DiffRow>(
    `SELECT s.id, s.product_id, s.product_name, s.name, s.is_dedicated, s.product_visible_customer_id, s.quantity, s.unit_price, s.special_price,
            v.id vid, v.quantity v_quantity, v.unit_price v_unit_price, v.special_price v_special_price
       FROM dp_bcart_sets s JOIN dp_price_versions v ON v.set_id = s.id AND v.valid_to IS NULL
      WHERE (s.unit_price IS NOT v.unit_price OR s.quantity IS NOT v.quantity OR s.special_price IS NOT v.special_price) ${scope}`, args)
  const diff = rows.filter((r) => num(r.unit_price) !== num(r.v_unit_price) || r.quantity !== r.v_quantity || canon(r.special_price) !== canon(r.v_special_price))
  for (let i = 0; i < diff.length; i += 20) {
    // 閉じる → 新しく開く を1つのまとまりで。同時に2つ動いても、先に閉じた方だけが入る
    await d1Batch(diff.slice(i, i + 20).flatMap((r) => [
      { sql: 'UPDATE dp_price_versions SET valid_to = ? WHERE id = ? AND valid_to IS NULL', params: [t, r.vid] },
      {
        sql: `INSERT INTO dp_price_versions (set_id, product_id, product_name, set_name, is_dedicated, visible_customer_id, quantity, unit_price, special_price,
                prev_quantity, prev_unit_price, prev_special_price, valid_from, via, member_id, reservation_id)
              SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM dp_price_versions WHERE set_id = ? AND valid_to IS NULL)`,
        params: [r.id, r.product_id, r.product_name, r.name, r.is_dedicated ? 1 : 0, r.product_visible_customer_id, r.quantity, r.unit_price, r.special_price,
          r.v_quantity, r.v_unit_price, r.v_special_price, t, opts.reservationOf?.has(r.id) ? 'reserve' : opts.via, opts.memberId ?? null, opts.reservationOf?.get(r.id) ?? null, r.id],
      },
    ]))
  }

  // まだ記録のないセット：最初の1回は「記録を始めた日の価格」、そのあとは「初回登録」
  const [{ n: before }] = await d1All<{ n: number }>('SELECT count(*) n FROM dp_price_versions')
  await d1All(
    `INSERT INTO dp_price_versions (set_id, product_id, product_name, set_name, is_dedicated, visible_customer_id, quantity, unit_price, special_price, valid_from, via, member_id)
     SELECT s.id, s.product_id, s.product_name, s.name, s.is_dedicated, s.product_visible_customer_id, s.quantity, s.unit_price, s.special_price, ?, ?, ?
       FROM dp_bcart_sets s WHERE NOT EXISTS (SELECT 1 FROM dp_price_versions v WHERE v.set_id = s.id) ${scope}`,
    [t, started ? 'new' : 'start', started ? opts.memberId ?? null : null, ...args])
  const [{ n: after }] = await d1All<{ n: number }>('SELECT count(*) n FROM dp_price_versions')
  if (!started) await d1All('INSERT INTO dp_marks (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING', [STARTED, t])
  return { changed: diff.length, added: Math.max(0, after - before), started: true }
}

/** 記録に失敗しても、元の仕事（反映・登録）は止めない */
export async function recordQuietly(opts: Parameters<typeof recordPriceChanges>[0]) {
  try { await recordPriceChanges(opts) } catch (e) { console.warn('[dp] 価格の履歴に残せませんでした', e) }
}
export const viaOf = (ctx: DpCtx): PriceVia => ctx.via

// =============================================================
// 見る
// =============================================================
export interface PriceVersion {
  id: number; set_id: number; product_id: number | null; product_name: string; set_name: string; is_dedicated: number; visible_customer_id: string | null
  quantity: number | null; unit_price: number | null; special_price: string | null
  prev_quantity: number | null; prev_unit_price: number | null; prev_special_price: string | null
  valid_from: string; valid_to: string | null; via: PriceVia; member_id: number | null; reservation_id: number | null; member: string | null
}
const COLS = `v.id, v.set_id, v.product_id, v.product_name, v.set_name, v.is_dedicated, v.visible_customer_id, v.quantity, v.unit_price, v.special_price,
  v.prev_quantity, v.prev_unit_price, v.prev_special_price, v.valid_from, v.valid_to, v.via, v.member_id, v.reservation_id, m.name member`

export interface MemberChange { customer_ids: number[]; before: number | null; after: number | null }
/** 会員から見た価格の変わり方。同じ変わり方の会員はまとめる。会員ごとの価格がない会員は、セットの単価で見る */
export function memberChanges(v: Pick<PriceVersion, 'unit_price' | 'special_price' | 'prev_unit_price' | 'prev_special_price' | 'visible_customer_id'>): { base: { before: number | null; after: number | null } | null; members: MemberChange[] } {
  const a = specialPrices(v.prev_special_price), b = specialPrices(v.special_price)
  const base = num(v.prev_unit_price) !== num(v.unit_price) ? { before: num(v.prev_unit_price), after: num(v.unit_price) } : null
  const groups = new Map<string, MemberChange>()
  for (const cid of new Set([...a.keys(), ...b.keys()])) {
    const before = num(a.get(cid) ?? v.prev_unit_price), after = num(b.get(cid) ?? v.unit_price)
    if (before === after) continue
    if (base && before === base.before && after === base.after) continue
    const k = `${before}>${after}`
    ;(groups.get(k) ?? groups.set(k, { customer_ids: [], before, after }).get(k)!).customer_ids.push(cid)
  }
  return { base, members: [...groups.values()] }
}

/** 会員の名前（会員ID → 名前） */
export async function customerNames(ids: number[]): Promise<Map<number, string>> {
  const uniq = [...new Set(ids)]
  if (!uniq.length) return new Map()
  const rows = await d1All<{ id: number; comp_name: string; department: string | null }>(
    'SELECT id, comp_name, department FROM dp_bcart_customers WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(uniq)])
  return new Map(rows.map((r) => [r.id, [r.comp_name, r.department].filter(Boolean).join(' ') || `会員 ${r.id}`]))
}
const idList = (s: string | null | undefined) => [...new Set((s || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0))]

const PAGE = 50
/** 変わった記録の一覧（新しい順）。q は商品名・ページ名・セットID・会員ID */
export async function listPriceChanges(f: { q?: string; kind?: 'page' | 'regular'; page?: number } = {}) {
  const where = [CHANGE_WHERE]; const args: unknown[] = []
  if (f.kind) where.push(`v.is_dedicated = ${f.kind === 'page' ? 1 : 0}`)
  for (const w of searchWords(f.q ?? '')) {
    where.push(`(lower(v.product_name || ' ' || v.set_name) LIKE ? ESCAPE '\\' OR v.set_id = ? OR (',' || coalesce(v.visible_customer_id, '') || ',') LIKE ?
      OR EXISTS (SELECT 1 FROM dp_bcart_sets s WHERE s.id = v.set_id AND s.search_key LIKE ? ESCAPE '\\'))`)
    args.push(`%${likeEsc(w)}%`, /^\d+$/.test(w) ? Number(w) : -1, /^\d+$/.test(w) ? `%,${w},%` : '-', `%${likeEsc(w)}%`)
  }
  const page = Math.max(0, f.page ?? 0)
  const [rows, [count], startedAt] = await Promise.all([
    d1All<PriceVersion>(`SELECT ${COLS} FROM dp_price_versions v LEFT JOIN sfa_members m ON m.id = v.member_id WHERE ${where.join(' AND ')} ORDER BY v.valid_from DESC, v.id DESC LIMIT ? OFFSET ?`, [...args, PAGE, page * PAGE]),
    d1All<{ n: number }>(`SELECT count(*) n FROM dp_price_versions v WHERE ${where.join(' AND ')}`, args),
    priceHistoryStartedAt(),
  ])
  const changes = rows.map((v) => ({ v, c: memberChanges(v) }))
  const names = await customerNames(changes.flatMap(({ v, c }) => [...c.members.flatMap((m) => m.customer_ids), ...(v.is_dedicated ? idList(v.visible_customer_id).slice(0, 5) : [])]))
  return {
    started_at: startedAt, total: count?.n ?? 0, page, page_size: PAGE,
    rows: changes.map(({ v, c }) => ({
      id: v.id, set_id: v.set_id, product_id: v.product_id, product_name: v.product_name, set_name: v.set_name, dedicated: !!v.is_dedicated,
      quantity: v.quantity, prev_quantity: v.prev_quantity, at: v.valid_from, until: v.valid_to, via: v.via, member: v.member,
      base: c.base, unit_price: v.unit_price,
      members: c.members.map((m) => ({ ...m, names: m.customer_ids.slice(0, 5).map((i) => names.get(i) ?? `会員 ${i}`), count: m.customer_ids.length, customer_ids: m.customer_ids.slice(0, 5) })),
      viewers: v.is_dedicated ? { count: idList(v.visible_customer_id).length, names: idList(v.visible_customer_id).slice(0, 5).map((i) => `${names.get(i) ?? ''}（${i}）`) } : null,
    })),
  }
}

/** 1つのセットが、いつ・いくらだったか（新しい順） */
export async function priceTimeline(setId: number) {
  const rows = await d1All<PriceVersion>(`SELECT ${COLS} FROM dp_price_versions v LEFT JOIN sfa_members m ON m.id = v.member_id WHERE v.set_id = ? ORDER BY v.valid_from DESC, v.id DESC`, [setId])
  const names = await customerNames(rows.flatMap((r) => [...specialPrices(r.special_price).keys()]))
  return {
    set_id: setId, name: rows[0]?.set_name ?? '', product_name: rows[0]?.product_name ?? '',
    periods: rows.map((r) => ({
      id: r.id, from: r.valid_from, to: r.valid_to, via: r.via, member: r.member, unit_price: r.unit_price, quantity: r.quantity,
      members: [...specialPrices(r.special_price)].map(([cid, p]) => ({ customer_id: cid, name: names.get(cid) ?? '', unit_price: p })),
    })),
  }
}

/** 専用ページの作成・削除の記録（新しい順） */
export async function pageCreations(f: { q?: string; page?: number } = {}) {
  const ws = searchWords(f.q ?? '')
  const like = ws.map(() => "lower(x.name || ' ' || coalesce(x.grp, '')) LIKE ? ESCAPE '\\'").join(' AND ')
  const args = ws.map((w) => `%${likeEsc(w)}%`)
  const src = `SELECT s.id sheet_id, s.name, g.id group_id, g.name grp, s.created_at at, s.created_by member_id, s.bcart_product_id product_id,
        CASE WHEN EXISTS (SELECT 1 FROM dp_events e WHERE e.sheet_id = s.id AND e.action = 'sheet.copy') THEN 'copy'
             WHEN EXISTS (SELECT 1 FROM dp_events e WHERE e.sheet_id = s.id AND e.action = 'sheet.create') THEN 'create' ELSE 'import' END what
      FROM dp_sheets s LEFT JOIN dp_companies g ON g.id = s.company_id
    UNION ALL
    SELECT NULL, coalesce(json_extract(e.detail, '$.name'), '（名前の記録なし）'), e.company_id, g.name, e.created_at, e.member_id, NULL, 'delete'
      FROM dp_events e LEFT JOIN dp_companies g ON g.id = e.company_id WHERE e.action = 'sheet.delete'
    UNION ALL
    SELECT NULL, max(v.product_name), NULL, NULL, min(v.valid_from), NULL, v.product_id, 'bcart'
      FROM dp_price_versions v WHERE v.via = 'new' AND v.is_dedicated = 1
        AND NOT EXISTS (SELECT 1 FROM dp_sheets s WHERE s.bcart_product_id = v.product_id)
        AND NOT EXISTS (SELECT 1 FROM dp_price_versions o WHERE o.product_id = v.product_id AND o.via = 'start')
      GROUP BY v.product_id`
  const page = Math.max(0, f.page ?? 0)
  const [rows, [count]] = await Promise.all([
    d1All<{ sheet_id: number | null; name: string; group_id: number | null; grp: string | null; at: string; product_id: number | null; what: 'create' | 'copy' | 'import' | 'delete' | 'bcart'; member: string | null }>(
      `SELECT x.*, m.name member FROM (${src}) x LEFT JOIN sfa_members m ON m.id = x.member_id ${like ? `WHERE ${like}` : ''} ORDER BY x.at DESC LIMIT ? OFFSET ?`, [...args, PAGE, page * PAGE]),
    d1All<{ n: number }>(`SELECT count(*) n FROM (${src}) x ${like ? `WHERE ${like}` : ''}`, args),
  ])
  return { rows, total: count?.n ?? 0, page, page_size: PAGE }
}
