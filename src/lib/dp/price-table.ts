/**
 * 価格グループの画面。ページグループ（ページグループ）の中で、商品ごと・価格グループごとの単価を1か所で直す。
 * 単価の持ち方は今まで通り（ページの行 × 価格グループ）。同じ商品が複数のページにあれば、まとめて同じ単価を書く。
 */
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { DpError, type DpCtx } from './errors'
import { getCompany, logEvent } from './service'
import { checkPrice, priceRuleMessage } from './pricing'
import { codeOf, productKey } from './views'

export interface LineRow { id: number; sheet_id: number; sheet_name: string; name: string; quantity: number; maker_code: string | null; tax_type_id: number }

/** 同じ商品でも入数が違えば別の行にする */
export const rowKey = (l: { maker_code: string | null; name: string; quantity: number }) => `${productKey(l)}|${l.quantity}`

async function groupLines(companyId: number) {
  return d1All<LineRow>(
    `SELECT l.id, l.sheet_id, s.name AS sheet_name, l.name, l.quantity, l.maker_code, l.tax_type_id
       FROM dp_sheet_lines l JOIN dp_sheets s ON s.id = l.sheet_id
      WHERE s.company_id = ? AND l.removed_at IS NULL
      ORDER BY s.id, l.sort, l.id`, [companyId])
}

async function groupPrices(companyId: number) {
  return d1All<{ line_id: number; price_list_id: number; unit_price: number }>(
    `SELECT p.line_id, p.price_list_id, p.unit_price
       FROM dp_prices p JOIN dp_sheet_lines l ON l.id = p.line_id JOIN dp_sheets s ON s.id = l.sheet_id
      WHERE s.company_id = ? AND l.removed_at IS NULL`, [companyId])
}

export interface PriceCell {
  /** そろっているときの単価。未登録・ページで違うときは null */
  price: number | null
  /** ページによって単価が違うときの内訳（未登録のページは price: null） */
  mixed: Array<{ sheet_id: number; sheet_name: string; price: number | null }> | null
}

export async function priceTable(companyId: number) {
  const [company, lines, prices] = await Promise.all([getCompany(companyId), groupLines(companyId), groupPrices(companyId)])
  const priceOf = new Map(prices.map((p) => [`${p.line_id}:${p.price_list_id}`, Number(p.unit_price)]))

  const groups = new Map<string, LineRow[]>()
  for (const l of lines) (groups.get(rowKey(l)) ?? groups.set(rowKey(l), []).get(rowKey(l))!).push(l)

  const rows = [...groups.entries()].map(([key, ls]) => {
    const cells: Record<string, PriceCell> = {}
    for (const pl of company.price_lists) {
      const each = ls.map((l) => ({ sheet_id: l.sheet_id, sheet_name: l.sheet_name, price: priceOf.get(`${l.id}:${pl.id}`) ?? null }))
      const same = each.every((e) => e.price === each[0].price)
      cells[String(pl.id)] = same ? { price: each[0].price, mixed: null } : { price: null, mixed: each }
    }
    return {
      key, name: ls[0].name, code: codeOf(ls[0].maker_code), maker_code: ls[0].maker_code, quantity: ls[0].quantity, tax_type_id: ls[0].tax_type_id,
      sheets: [...new Map(ls.map((l) => [l.sheet_id, { id: l.sheet_id, name: l.sheet_name }])).values()],
      cells,
    }
  })

  const def = company.price_lists.find((p) => p.is_default)
  return {
    id: company.id, name: company.name,
    price_lists: company.price_lists,
    stores: company.stores,
    sheets: company.sheets.map((s) => ({ id: s.id, name: s.name, status: s.status, hidden: s.hidden, line_count: s.line_count })),
    rows,
    /** 標準の単価が入っていない・ページで違う商品の数 */
    missing: def ? rows.filter((r) => r.cells[String(def.id)].price == null && !r.cells[String(def.id)].mixed).length : 0,
    mixed: rows.filter((r) => Object.values(r.cells).some((c) => c.mixed)).length,
    /** 値付けの決まりより前からある、税込の販売価格に端数が出る料金の数（直さない） */
    uneven: rows.reduce((n, r) => n + Object.values(r.cells).filter((c) => c.price != null && !checkPrice(c.price, r.quantity, r.tax_type_id).ok).length, 0),
  }
}
export type PriceTable = Awaited<ReturnType<typeof priceTable>>

/** 商品1つ × 価格グループ1つの単価を、ページグループ内のその商品の行すべてに書く。value が null なら消す（標準は消せない） */
export async function setGroupPrice(companyId: number, key: string, priceListId: number, value: number | null, ctx: DpCtx) {
  if (value != null && (!Number.isFinite(value) || value < 0)) throw new DpError(`単価が不正です: ${value}`)
  const [pl] = await d1All<{ id: number; is_default: number }>('SELECT id, is_default FROM dp_price_lists WHERE id = ? AND company_id = ?', [priceListId, companyId])
  if (!pl) throw new DpError('この価格グループは見つかりません', 404)
  if (value == null && pl.is_default) throw new DpError('標準の価格は空にできません')

  const lines = (await groupLines(companyId)).filter((l) => rowKey(l) === key)
  if (!lines.length) throw new DpError('この商品は、どのページにも載っていません', 404)
  // 新しく入れる料金は、値付けの決まり（税込に端数を出さない）に合うものだけ。前からある料金はそのまま
  if (value != null) { const msg = priceRuleMessage(value, lines[0].quantity, lines[0].tax_type_id); if (msg) throw new DpError(msg) }
  const priceOf = new Map((await groupPrices(companyId)).filter((p) => p.price_list_id === priceListId).map((p) => [p.line_id, Number(p.unit_price)]))
  const changed = lines.filter((l) => (priceOf.get(l.id) ?? null) !== value)
  if (changed.length) {
    const now = new Date().toISOString()
    const stmts = changed.map((l) => value == null
      ? { sql: 'DELETE FROM dp_prices WHERE line_id = ? AND price_list_id = ?', params: [l.id, priceListId] }
      : {
          sql: `INSERT INTO dp_prices (line_id, price_list_id, unit_price, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT (line_id, price_list_id) DO UPDATE SET unit_price = excluded.unit_price, updated_at = excluded.updated_at`,
          params: [l.id, priceListId, value, now],
        })
    // 単価が変わったページだけ「未反映の変更あり」にする
    for (const sid of new Set(changed.map((l) => l.sheet_id))) stmts.push({ sql: 'UPDATE dp_sheets SET updated_at = ? WHERE id = ?', params: [now, sid] })
    await d1Batch(stmts)
    await logEvent(ctx, 'price.set', { company_id: companyId }, { key, name: lines[0].name, price_list_id: priceListId, unit_price: value, line_ids: changed.map((l) => l.id), before: changed.map((l) => priceOf.get(l.id) ?? null) })
  }
  return priceTable(companyId)
}

/** ページに商品を追加したとき、同じページグループの同じ商品（入数も同じ）に付いている単価。価格グループID → 単価。ページで違う価格グループは入れない */
export async function knownPrices(companyId: number, item: { maker_code: string | null; name: string; quantity: number }): Promise<Map<number, number>> {
  const key = rowKey(item)
  const ids = new Set((await groupLines(companyId)).filter((l) => rowKey(l) === key).map((l) => l.id))
  const byList = new Map<number, Set<number>>()
  for (const p of await groupPrices(companyId)) {
    if (!ids.has(p.line_id)) continue
    (byList.get(p.price_list_id) ?? byList.set(p.price_list_id, new Set()).get(p.price_list_id)!).add(Number(p.unit_price))
  }
  const out = new Map<number, number>()
  for (const [pl, set] of byList) if (set.size === 1) out.set(pl, [...set][0])
  return out
}
