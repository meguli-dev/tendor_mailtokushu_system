/**
 * 店舗から見る・商品から見る（読むだけ）。ページグループをまたいで中間DBを横に見る
 *
 *   店舗: どのページグループの店舗か／どのページが見えているか／商品ごとの単価
 *   商品: 仕入先コードの6桁（無ければセット名）でまとめ、どのページにいくらで載っているか。
 *         コードの書き方がページごとに違う（「エフピコチューパ 806006-3」「806006」など）ので6桁だけで見る。000000 は仮コードなので名前で見る
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { DpError } from './errors'
import { searchWords, sheetStatus, type SheetStatus } from './service'

const db = () => createAdminClient()
const norm = (s: string | null | undefined) => (s ?? '').normalize('NFKC').toLowerCase()
type Res = { data: unknown[] | null; error: { message: string } | null }

/** 1000件ずつ全部読む */
async function all<T>(build: (from: number, to: number) => PromiseLike<Res>, what: string): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999)
    if (error) throw new DpError(`${what}に失敗しました: ${error.message}`, 500)
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < 1000) return out
  }
}

/** in() に渡すIDが多いときは分けて読む */
async function byIds<T>(ids: number[], fn: (part: number[]) => Promise<T[]>): Promise<T[]> {
  const uniq = [...new Set(ids)]
  const out: T[] = []
  for (let i = 0; i < uniq.length; i += 150) out.push(...(await fn(uniq.slice(i, i + 150))))
  return out
}

interface Customer { id: number; comp_name: string; department: string | null; pref: string | null; search_key: string | null }
async function customers(ids: number[]) {
  const rows = await byIds(ids, (part) => all<Customer>((f, t) => db().from('dp_bcart_customers').select('id, comp_name, department, pref, search_key').in('id', part).range(f, t), '会員'))
  return new Map(rows.map((r) => [r.id, r]))
}

interface SheetRow {
  id: number; name: string; company_id: number; hidden: boolean; bcart_product_id: number | null; last_applied_at: string | null; updated_at: string
  dp_companies: { name: string } | null
}
async function sheetsByIds(ids: number[]) {
  const rows = await byIds(ids, (part) => all<SheetRow>((f, t) => db().from('dp_sheets')
    .select('id, name, company_id, hidden, bcart_product_id, last_applied_at, updated_at, dp_companies(name)').in('id', part).range(f, t), '専用ページ'))
  return new Map(rows.map((s) => [s.id, s]))
}
const sheetHead = (s: SheetRow) => ({
  sheet_id: s.id, sheet_name: s.name, company_id: s.company_id, company_name: s.dp_companies?.name ?? '', hidden: s.hidden,
  bcart_product_id: s.bcart_product_id, status: sheetStatus(s) as SheetStatus,
})

interface PriceListRow { id: number; company_id: number; name: string; is_default: boolean }
async function priceLists(companyIds: number[]) {
  return byIds(companyIds, (part) => all<PriceListRow>((f, t) => db().from('dp_price_lists').select('id, company_id, name, is_default').in('company_id', part).order('sort').order('id').range(f, t), '価格グループ'))
}

interface LineRow {
  id: number; sheet_id: number; name: string; quantity: number; maker_code: string | null; freight: string; sort: number
  dp_prices: Array<{ price_list_id: number; unit_price: number }>
}
const LINE_COLS = 'id, sheet_id, name, quantity, maker_code, freight, sort, dp_prices(price_list_id, unit_price)'

// =============================================================
// 店舗
// =============================================================
/** 店舗一覧。q は店舗名・会員ID・都道府県・企業名。見えているページの多い順 */
export async function listStores(q?: string) {
  const [links, vis] = await Promise.all([
    all<{ customer_id: number; company_id: number; dp_companies: { name: string } | null }>((f, t) =>
      db().from('dp_company_stores').select('customer_id, company_id, dp_companies(name)').order('customer_id').order('company_id').range(f, t), '店舗'),
    all<{ customer_id: number; sheet_id: number }>((f, t) => db().from('dp_sheet_stores').select('customer_id, sheet_id').order('customer_id').order('sheet_id').range(f, t), '見せる店舗'),
  ])
  const byCustomer = new Map<number, { companies: Array<{ id: number; name: string }>; sheets: Set<number> }>()
  const entry = (id: number) => byCustomer.get(id) ?? byCustomer.set(id, { companies: [], sheets: new Set() }).get(id)!
  links.forEach((l) => entry(l.customer_id).companies.push({ id: l.company_id, name: l.dp_companies?.name ?? '' }))
  vis.forEach((v) => entry(v.customer_id).sheets.add(v.sheet_id))
  const info = await customers([...byCustomer.keys()])

  const words = searchWords(q ?? '')
  const rows = [...byCustomer.entries()].map(([id, e]) => {
    const c = info.get(id)
    return {
      customer_id: id, comp_name: c?.comp_name ?? `（Bカート未取り込み #${id}）`, department: c?.department ?? null, pref: c?.pref ?? null,
      companies: e.companies, sheet_count: e.sheets.size,
      _key: `${norm(c?.search_key ?? c?.comp_name)} ${id} ${norm(c?.pref)} ${e.companies.map((x) => norm(x.name)).join(' ')}`,
    }
  }).filter((r) => words.every((w) => r._key.includes(w)))
    .sort((a, b) => b.sheet_count - a.sheet_count || a.customer_id - b.customer_id)
  return { total: rows.length, stores: rows.slice(0, 300).map(({ _key, ...r }) => { void _key; return r }) }
}

/** 店舗から見る: その店舗のページグループ・見えているページ・商品ごとの単価（ページグループをまたいで全部） */
export async function storeDetail(customerId: number) {
  const [cust, links, vis] = await Promise.all([
    customers([customerId]),
    db().from('dp_company_stores').select('company_id, role, price_list_id, dp_companies(name)').eq('customer_id', customerId),
    db().from('dp_sheet_stores').select('sheet_id').eq('customer_id', customerId),
  ])
  if (links.error || vis.error) throw new DpError('店舗の読み込みに失敗しました', 500)
  const linkRows = (links.data ?? []) as unknown as Array<{ company_id: number; role: 'hq' | 'store'; price_list_id: number | null; dp_companies: { name: string } | null }>
  const sheetIds = (vis.data ?? []).map((r) => r.sheet_id as number)
  if (!linkRows.length && !sheetIds.length && !cust.get(customerId)) throw new DpError('この会員は見つかりません', 404)

  const sheets = await sheetsByIds(sheetIds)
  const companyIds = [...new Set([...linkRows.map((l) => l.company_id), ...[...sheets.values()].map((s) => s.company_id)])]
  const [lists, lines] = await Promise.all([
    priceLists(companyIds),
    byIds(sheetIds, (part) => all<LineRow>((f, t) => db().from('dp_sheet_lines').select(LINE_COLS).in('sheet_id', part).is('removed_at', null)
      .order('sheet_id').order('sort').order('id').range(f, t), '商品')),
  ])
  const listOf = (companyId: number) => {
    const def = lists.find((p) => p.company_id === companyId && p.is_default)
    const link = linkRows.find((l) => l.company_id === companyId)
    const own = link?.price_list_id ? lists.find((p) => p.id === link.price_list_id) : undefined
    return { def, use: own ?? def }
  }
  const c = cust.get(customerId)
  return {
    customer: { customer_id: customerId, comp_name: c?.comp_name ?? `（Bカート未取り込み #${customerId}）`, department: c?.department ?? null, pref: c?.pref ?? null },
    companies: linkRows.map((l) => ({
      company_id: l.company_id, name: l.dp_companies?.name ?? '', role: l.role, price_list: listOf(l.company_id).use?.name ?? '標準',
      // 店舗の画面で価格グループを選べるように、そのページグループの価格グループをぜんぶ返す
      price_list_id: listOf(l.company_id).use?.id ?? null,
      price_lists: lists.filter((p) => p.company_id === l.company_id).map((p) => ({ id: p.id, name: p.name, is_default: p.is_default })),
    })),
    sheets: [...sheets.values()].sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.company_id - b.company_id || a.id - b.id).map((s) => {
      const { def, use } = listOf(s.company_id)
      return {
        ...sheetHead(s), price_list: use?.name ?? '標準',
        lines: lines.filter((l) => l.sheet_id === s.id).map((l) => {
          const base = l.dp_prices.find((p) => p.price_list_id === def?.id)?.unit_price ?? null
          const own = use && use.id !== def?.id ? l.dp_prices.find((p) => p.price_list_id === use.id)?.unit_price : undefined
          return { line_id: l.id, name: l.name, quantity: l.quantity, maker_code: l.maker_code, product_key: productKey(l), unit_price: own ?? base, base_price: base, special: own != null && own !== base }
        }),
      }
    }),
  }
}

// =============================================================
// 商品
// =============================================================
/** 仕入先コードの6桁（ケース・バラの枝番は見ない）。仮コード 000000 は無しとみなす */
export function codeOf(makerCode: string | null | undefined): string | null {
  const m = norm(makerCode).match(/(\d{6})(?:-\d)?/)
  return m && m[1] !== '000000' ? m[1] : null
}
export const productKey = (l: { maker_code: string | null; name: string }) => {
  const c = codeOf(l.maker_code)
  return c ? `c:${c}` : `n:${norm(l.name)}`
}
const mostCommon = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ''

/** 商品一覧。仕入先コード（無ければセット名）でまとめる。q は商品名・型番・仕入先コード。載っているページの多い順 */
export async function listProducts(q?: string) {
  const words = searchWords(q ?? '')
  const [lines, defs, sheetRows] = await Promise.all([
    all<LineRow>((f, t) => db().from('dp_sheet_lines').select(LINE_COLS).is('removed_at', null).order('id').range(f, t), '商品'),
    all<{ id: number }>((f, t) => db().from('dp_price_lists').select('id').eq('is_default', true).order('id').range(f, t), '価格グループ'),
    all<{ id: number; company_id: number; hidden: boolean }>((f, t) => db().from('dp_sheets').select('id, company_id, hidden').order('id').range(f, t), '専用ページ'),
  ])
  const defIds = new Set(defs.map((d) => d.id))
  const sheetMap = new Map(sheetRows.map((s) => [s.id, s]))
  const groups = new Map<string, { key: string; code: string | null; makers: Map<string, number>; names: Map<string, number>; sheets: Set<number>; companies: Set<number>; visible: Set<number>; prices: number[]; hay: string }>()
  for (const l of lines) {
    const key = productKey(l)
    const g = groups.get(key) ?? groups.set(key, { key, code: codeOf(l.maker_code), makers: new Map(), names: new Map(), sheets: new Set(), companies: new Set(), visible: new Set(), prices: [], hay: norm(l.maker_code) }).get(key)!
    g.names.set(l.name, (g.names.get(l.name) ?? 0) + 1)
    if (l.maker_code) g.makers.set(l.maker_code, (g.makers.get(l.maker_code) ?? 0) + 1)
    g.hay += ' ' + norm(l.name) + ' ' + norm(l.maker_code)
    const s = sheetMap.get(l.sheet_id)
    g.sheets.add(l.sheet_id)
    if (s) { g.companies.add(s.company_id); if (!s.hidden) g.visible.add(l.sheet_id) }
    const p = l.dp_prices.find((x) => defIds.has(x.price_list_id))?.unit_price
    if (p != null) g.prices.push(Number(p))
  }
  const rows = [...groups.values()].filter((g) => words.every((w) => g.hay.includes(w))).map((g) => ({
    key: g.key, code: g.code, maker_code: mostCommon(g.makers) || null,
    name: mostCommon(g.names),
    name_variants: g.names.size,
    page_count: g.sheets.size, visible_page_count: g.visible.size, company_count: g.companies.size,
    min_price: g.prices.length ? Math.min(...g.prices) : null, max_price: g.prices.length ? Math.max(...g.prices) : null,
  })).sort((a, b) => b.page_count - a.page_count || a.name.localeCompare(b.name, 'ja'))
  return { total: rows.length, products: rows.slice(0, 300) }
}

/** 商品から見る: その商品が載っているページと、ページごとの単価（価格グループごと） */
export async function productDetail(key: string) {
  let lines: LineRow[]
  const code = key.startsWith('c:') ? key.slice(2) : null
  if (code) {
    if (!/^\d{6}$/.test(code)) throw new DpError('商品の指定が不正です')
    lines = await all<LineRow>((f, t) => db().from('dp_sheet_lines').select(LINE_COLS).ilike('maker_code', `%${code}%`).is('removed_at', null).order('id').range(f, t), '商品')
  } else if (key.startsWith('n:')) {
    lines = await all<LineRow>((f, t) => db().from('dp_sheet_lines').select(LINE_COLS).is('removed_at', null).order('id').range(f, t), '商品')
  } else throw new DpError('商品の指定が不正です')
  lines = lines.filter((l) => productKey(l) === key)
  if (!lines.length) throw new DpError('この商品を載せているページはありません', 404)

  const sheetIds = lines.map((l) => l.sheet_id)
  const sheets = await sheetsByIds(sheetIds)
  const [lists, storeRows, catalog] = await Promise.all([
    priceLists([...sheets.values()].map((s) => s.company_id)),
    byIds(sheetIds, (part) => all<{ sheet_id: number }>((f, t) => db().from('dp_sheet_stores').select('sheet_id').in('sheet_id', part).range(f, t), '見せる店舗')),
    code
      ? db().from('dp_bcart_sets').select('id, product_id, product_name, name, unit_price, quantity, set_flag, product_flag, maker_code').ilike('maker_code', `%${code}%`).eq('is_dedicated', false).order('id')
      : Promise.resolve({ data: [] }),
  ])
  const storeCount = new Map<number, number>()
  storeRows.forEach((r) => storeCount.set(r.sheet_id, (storeCount.get(r.sheet_id) ?? 0) + 1))
  const names = new Map<string, number>()
  const makers = new Map<string, number>()
  lines.forEach((l) => {
    names.set(l.name, (names.get(l.name) ?? 0) + 1)
    if (l.maker_code) makers.set(l.maker_code, (makers.get(l.maker_code) ?? 0) + 1)
  })

  const rows = lines.flatMap((l) => {
    const s = sheets.get(l.sheet_id)
    if (!s) return []
    const cl = lists.filter((p) => p.company_id === s.company_id).sort((a, b) => Number(b.is_default) - Number(a.is_default))
    return [{
      ...sheetHead(s), line_id: l.id, name: l.name, maker_code: l.maker_code, quantity: l.quantity, store_count: storeCount.get(s.id) ?? 0,
      prices: cl.map((p) => ({ price_list: p.name, is_default: p.is_default, unit_price: l.dp_prices.find((x) => x.price_list_id === p.id)?.unit_price ?? null }))
        .filter((p) => p.is_default || p.unit_price != null),
    }]
  }).sort((a, b) => Number(a.hidden) - Number(b.hidden) || a.company_name.localeCompare(b.company_name, 'ja') || a.sheet_id - b.sheet_id)

  return {
    key, code, maker_code: mostCommon(makers) || null,
    name: mostCommon(names),
    catalog: (((catalog as { data: unknown[] | null }).data ?? []) as Array<{ id: number; product_id: number; product_name: string; name: string; unit_price: number | null; quantity: number | null; set_flag: string | null; product_flag: string | null; maker_code: string | null }>)
      .filter((c) => codeOf(c.maker_code) === code),
    rows,
  }
}
