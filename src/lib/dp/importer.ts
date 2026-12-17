/**
 * Bカートの既存の専用ページ → 中間DB
 *
 *   importExisting : まだ中間DBに無い専用ページ（カテゴリ 262/1326）をまとめて取り込む。Bカートには書き込まない
 *                    元データは検索用の写し（dp_bcart_sets）。先に「Bカートから取り込む」で写しを新しくしておく
 *   refreshSheet   : 1つの専用ページを「Bカートの今の内容」で上書きする（管理画面で直接直されたとき用）。Bカートを直接読む
 *
 * 取り込みの決まり
 *   - ページ1件 = 専用ページ1件。セット = 行（非表示のセットは「外した行」）
 *   - ページグループは、ページ名から「様」「（卸価格）」などのかっこ書きを除いた名前でまとめる（つじ田 様 / つじ田 様（卸価格）→ つじ田）
 *     まとめ方が違うときは画面の「別のページグループに移す」で直す
 *   - 店舗 = ページの表示先の会員から、社内の会員（DP_INTERNAL_CUSTOMER_IDS 既定 10000,10001 + DP_STAFF_CUSTOMER_IDS 既定 10020,10269）を除いたもの
 *     除いた会員は店舗にしないが、反映のときはBカートの表示先に残す
 *   - 単価 → 標準の価格グループ。会員特別価格（このページグループの店舗分）→ 店舗ごとの価格グループ「特別価格（会員ID）」
 *   - 取り込んだ直後は「反映済み」（Bカートと同じ）
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { getProduct, getSetsOfProduct, makerCodeOf, type BcartSpecialPrice } from './bcart'
import { DEDICATED_CATEGORY_IDS } from './constants'
import { DpError, type DpCtx } from './errors'
import { getSheet, logEvent } from './service'
import { mirrorProduct } from './sync'

const db = () => createAdminClient()
const idList = (s: string | null | undefined) => (s || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)

/** 店舗として扱わない会員（社内確認用・スタッフ） */
export function nonStoreIds(): Set<number> {
  return new Set([
    ...idList(process.env.DP_INTERNAL_CUSTOMER_IDS ?? '10000,10001'),
    ...idList(process.env.DP_STAFF_CUSTOMER_IDS ?? '10020,10269'),
  ])
}

/** ページ名 → ページグループをまとめるキーと表示名 */
export function companyKeyOf(pageName: string): { key: string; name: string } {
  const base = pageName.normalize('NFKC')
    .replace(/[(（【\[].*?[)）】\]]/g, ' ')   // かっこ書き（卸価格・旧価格など）
    .replace(/様/g, ' ')
    .replace(/\s+/g, ' ').trim()
  return { key: base.replace(/\s/g, '').toLowerCase(), name: base || pageName.trim() }
}

/** 写し・APIの両方から使う、セットの形 */
interface SetLike {
  id: number; name: string; unit_price: number | null; quantity: number | null; unit: string | null; set_flag: string | null
  maker_code: string | null; shipping_group_id: number | null; shipping_size: number | null; tax_type_id: number | null
  special_price: Record<string, BcartSpecialPrice> | null
  description?: string | null           // 説明欄（専用ページではここに商品画像のHTMLを書いている）
}
interface PageLike { id: number; name: string; category_id: number | null; flag: string | null; visible_customer_id: string | null }

async function ensureCompany(key: string, name: string, ctx: DpCtx): Promise<number> {
  const { data: found } = await db().from('dp_companies').select('id').eq('import_key', key).limit(1)
  if (found?.[0]) return found[0].id
  const { data, error } = await db().from('dp_companies').insert({ name, import_key: key, created_by: ctx.memberId }).select('id').single()
  if (error || !data) throw new DpError(`ページグループの作成に失敗しました: ${error?.message}`, 500)
  await db().from('dp_price_lists').insert({ company_id: data.id, name: '標準', is_default: true })
  return data.id
}

async function priceLists(companyId: number) {
  return ((await db().from('dp_price_lists').select('id, name, is_default').eq('company_id', companyId)).data ?? []) as Array<{ id: number; name: string; is_default: boolean }>
}

/** 店舗ごとの特別価格用の価格グループ（無ければ作って店舗に付ける）。店舗に別の価格グループが付いていればそれを使う */
async function specialListFor(companyId: number, customerId: number): Promise<number> {
  const { data: st } = await db().from('dp_company_stores').select('price_list_id').eq('company_id', companyId).eq('customer_id', customerId).maybeSingle()
  if (st?.price_list_id) return st.price_list_id
  const name = `特別価格（${customerId}）`
  let pl = (await priceLists(companyId)).find((p) => p.name === name)
  if (!pl) {
    const { data } = await db().from('dp_price_lists').insert({ company_id: companyId, name, sort: 100 }).select('id, name, is_default').single()
    pl = data!
  }
  await db().from('dp_company_stores').update({ price_list_id: pl.id }).eq('company_id', companyId).eq('customer_id', customerId)
  return pl.id
}

/** ページの中身（店舗・行・価格）を中間DBに書く。既存の行は bcart_set_id で突き合わせる */
async function writePage(sheetId: number, companyId: number, page: PageLike, sets: SetLike[], opts: { dropUnapplied: boolean }) {
  const now = new Date().toISOString()
  const skip = nonStoreIds()
  const stores = [...new Set(idList(page.visible_customer_id))].filter((c) => !skip.has(c))   // 表示先に同じ会員が2回入っていることがある

  // 店舗（ページグループ）と見せる店舗（専用ページ）
  if (stores.length) {
    const { error } = await db().from('dp_company_stores').upsert(stores.map((c) => ({ company_id: companyId, customer_id: c, role: 'store' })), { onConflict: 'company_id,customer_id', ignoreDuplicates: true })
    if (error) throw new DpError(`店舗の取り込みに失敗しました: ${error.message}`, 500)
  }
  await db().from('dp_sheet_stores').delete().eq('sheet_id', sheetId)
  if (stores.length) {
    const { error } = await db().from('dp_sheet_stores').insert(stores.map((c) => ({ sheet_id: sheetId, customer_id: c })))
    if (error) throw new DpError(`見せる店舗の取り込みに失敗しました: ${error.message}`, 500)
  }

  // 行
  const existing = ((await db().from('dp_sheet_lines').select('id, bcart_set_id').eq('sheet_id', sheetId)).data ?? []) as Array<{ id: number; bcart_set_id: number | null }>
  const bySet = new Map(existing.filter((l) => l.bcart_set_id).map((l) => [l.bcart_set_id!, l.id]))
  const liveIds = new Set(sets.map((s) => s.id))
  const gone = existing.filter((l) => (l.bcart_set_id && !liveIds.has(l.bcart_set_id)) || (opts.dropUnapplied && !l.bcart_set_id)).map((l) => l.id)
  if (gone.length) await db().from('dp_sheet_lines').delete().in('id', gone)

  const def = (await priceLists(companyId)).find((p) => p.is_default)!
  const storeSet = new Set(stores)
  const sorted = [...sets].sort((a, b) => a.id - b.id)
  const fieldsOf = (s: SetLike, i: number) => ({
    name: s.name, quantity: s.quantity ?? 1, unit: s.unit || null, maker_code: s.maker_code,
    shipping_group_id: s.shipping_group_id ?? 1, shipping_size: s.shipping_size ?? 0, tax_type_id: s.tax_type_id ?? 1,
    freight: /運賃別/.test(s.name) ? 'separate' : 'included', sort: (i + 1) * 10,
    description: s.description ?? null,   // null = 扱わない（反映時に送らない）
    removed_at: s.set_flag === '表示' ? null : now, updated_at: now,
  })
  // 行: 既存は更新、無いものはまとめて追加
  const lineOf = new Map<number, number>()   // bcart_set_id → line_id
  const toInsert: Array<Record<string, unknown>> = []
  for (const [i, s] of sorted.entries()) {
    const lineId = bySet.get(s.id)
    if (lineId) {
      const { error } = await db().from('dp_sheet_lines').update(fieldsOf(s, i)).eq('id', lineId)
      if (error) throw new DpError(`行の更新に失敗しました（セット ${s.id}）: ${error.message}`, 500)
      lineOf.set(s.id, lineId)
    } else toInsert.push({ sheet_id: sheetId, bcart_set_id: s.id, ...fieldsOf(s, i) })
  }
  if (toInsert.length) {
    const { data, error } = await db().from('dp_sheet_lines').insert(toInsert).select('id, bcart_set_id')
    if (error || !data) throw new DpError(`行の取り込みに失敗しました: ${error?.message}`, 500)
    data.forEach((r) => lineOf.set(r.bcart_set_id, r.id))
  }
  // 価格: 標準 = 単価。このページグループの店舗の特別価格 → その店舗の価格グループ。それ以外の価格は消す（Bカートに無いので）
  const lineIds = [...lineOf.values()]
  if (lineIds.length) await db().from('dp_prices').delete().in('line_id', lineIds)
  const rows: Array<{ line_id: number; price_list_id: number; unit_price: number }> = []
  for (const s of sorted) {
    const lineId = lineOf.get(s.id)!
    if (s.unit_price != null) rows.push({ line_id: lineId, price_list_id: def.id, unit_price: Number(s.unit_price) })
    for (const [cid, v] of Object.entries(s.special_price ?? {})) {
      if (!storeSet.has(Number(cid)) || v?.unit_price == null) continue
      const pl = await specialListFor(companyId, Number(cid))
      if (pl !== def.id) rows.push({ line_id: lineId, price_list_id: pl, unit_price: Number(v.unit_price) })
    }
  }
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db().from('dp_prices').upsert(rows.slice(i, i + 500))
    if (error) throw new DpError(`価格の取り込みに失敗しました: ${error.message}`, 500)
  }

  // 反映済み（Bカートと同じ）にする
  const kind = page.category_id === 1326 ? 'order_page' : 'page'
  await db().from('dp_sheets').update({ name: page.name, kind, hidden: page.flag === '非表示', last_applied_at: now, updated_at: now, imported_at: now }).eq('id', sheetId)
}

export async function importExisting(ctx: DpCtx, opts: { productIds?: number[]; limit?: number } = {}) {
  // 写しから専用ページのセットを集める
  const rows: Array<SetLike & { product_id: number; product_name: string; product_flag: string | null; category_id: number | null; product_visible_customer_id: string | null }> = []
  for (let from = 0; ; from += 1000) {
    let q = db().from('dp_bcart_sets')
      .select('id, product_id, product_name, product_flag, category_id, product_visible_customer_id, name, unit_price, quantity, unit, set_flag, maker_code, shipping_group_id, shipping_size, tax_type_id, special_price, description')
      .eq('is_dedicated', true).order('id').range(from, from + 999)
    if (opts.productIds?.length) q = q.in('product_id', opts.productIds)
    const { data, error } = await q
    if (error) throw new DpError(error.message, 500)
    rows.push(...(data as typeof rows))
    if ((data ?? []).length < 1000) break
  }
  const pages = new Map<number, { page: PageLike; sets: SetLike[] }>()
  for (const r of rows) {
    if (!pages.has(r.product_id)) pages.set(r.product_id, { page: { id: r.product_id, name: r.product_name, category_id: r.category_id, flag: r.product_flag, visible_customer_id: r.product_visible_customer_id }, sets: [] })
    pages.get(r.product_id)!.sets.push(r)
  }
  // すでに中間DBにあるページは飛ばす
  const linked = new Set(((await db().from('dp_sheets').select('bcart_product_id').not('bcart_product_id', 'is', null)).data ?? []).map((r) => r.bcart_product_id))
  const todo = [...pages.values()].filter((p) => !linked.has(p.page.id)).sort((a, b) => a.page.id - b.page.id).slice(0, opts.limit ?? 10_000)

  const result = { pages: 0, sets: 0, companies_before: 0, companies_after: 0, skipped: pages.size - todo.length, errors: [] as string[] }
  result.companies_before = (await db().from('dp_companies').select('id', { count: 'exact', head: true })).count ?? 0
  for (const { page, sets } of todo) {
    try {
      const { key, name } = companyKeyOf(page.name)
      const companyId = await ensureCompany(key || `product:${page.id}`, name, ctx)
      const { data: sheet, error } = await db().from('dp_sheets').insert({
        company_id: companyId, name: page.name, kind: page.category_id === 1326 ? 'order_page' : 'page', bcart_product_id: page.id, created_by: ctx.memberId,
      }).select('id').single()
      if (error || !sheet) throw new Error(error?.message)
      try {
        await writePage(sheet.id, companyId, page, sets, { dropUnapplied: false })
      } catch (e) {
        await db().from('dp_sheets').delete().eq('id', sheet.id)   // 途中まで入ったものを残さない
        throw e
      }
      result.pages++; result.sets += sets.length
    } catch (e) {
      result.errors.push(`${page.id} ${page.name}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  result.companies_after = (await db().from('dp_companies').select('id', { count: 'exact', head: true })).count ?? 0
  await logEvent(ctx, 'import', {}, result)
  return result
}

/** 専用ページを「Bカートの今の内容」で上書きする。中間DBの未反映の変更は消える */
export async function refreshSheet(sheetId: number, ctx: DpCtx) {
  const sheet = await getSheet(sheetId)
  if (!sheet.bcart_product_id) throw new DpError('まだBカートに反映していない専用ページです')
  const [p, sets] = await Promise.all([getProduct(sheet.bcart_product_id), getSetsOfProduct(sheet.bcart_product_id)])
  if (p.category_id != null && !DEDICATED_CATEGORY_IDS.includes(p.category_id)) throw new DpError(`Bカートの商品 ${p.id} は専用ページのカテゴリではありません`)
  await mirrorProduct(p, sets, { via: 'bcart' }).catch((e) => console.warn('[dp] 写しの更新に失敗', e))
  await writePage(sheetId, sheet.company_id, { id: p.id, name: p.name, category_id: p.category_id, flag: p.flag, visible_customer_id: p.visible_customer_id },
    sets.map((s) => ({ ...s, maker_code: makerCodeOf(s.customs) })), { dropUnapplied: true })
  await logEvent(ctx, 'sheet.refresh', { company_id: sheet.company_id, sheet_id: sheetId }, { bcart_product_id: p.id, sets: sets.length })
  return getSheet(sheetId)
}

