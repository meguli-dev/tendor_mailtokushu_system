/**
 * 専用ページ（お客様別の専用ページ）のロジック。画面API・MCP・GPT Actions から共通で呼ぶ
 *
 *   ページグループ ┬ 店舗（Bカート会員）… どの価格グループを使うか（null = 標準）
 *        ├ 価格グループ（標準は必ず1つ）
 *        └ 専用ページ ┬ 行（= Bカートのセット）── 価格（価格グループごと）
 *                 └ 見せる店舗
 *
 * ここはBカートに書き込まない。書き込みは apply.ts だけ
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { d1All } from '@/lib/d1/server-db'
import { FREIGHT_SEPARATE_MARK, type Freight, type SheetKind } from './constants'
import { DpError, type DpCtx } from './errors'
import { priceRuleMessage } from './pricing'
import { bcart, type BcartSet } from './bcart'
import { imageCandidates, isOwnHosted } from './image-candidates'
import { fixOldDomain, hasOldDomain, withImage, withNote, withoutImage } from './images'

const db = () => createAdminClient()

function must<T>(res: { data: T | null; error: { message: string } | null }, what = '処理'): T {
  if (res.error) throw new DpError(`${what}に失敗しました: ${res.error.message}`, 500)
  if (res.data == null) throw new DpError(`${what}の対象が見つかりません`, 404)
  return res.data
}

/** 全角半角をそろえて空白で分割 */
export function searchWords(q: string): string[] {
  return q.normalize('NFKC').toLowerCase().split(/\s+/).map((w) => w.trim()).filter(Boolean).slice(0, 5)
}
const likeEsc = (w: string) => w.replace(/[\\%_]/g, (m) => '\\' + m)

export async function logEvent(ctx: DpCtx, action: string, ref: { company_id?: number | null; sheet_id?: number | null }, detail?: unknown) {
  await db().from('dp_events').insert({
    company_id: ref.company_id ?? null, sheet_id: ref.sheet_id ?? null,
    member_id: ctx.memberId, via: ctx.via, action, detail: detail ?? null,
  })
}

/** 画像は Bカートのパスか、業務ポータル側の置き場のURLだけ（他サイトの画像を商品に入れない） */
function assertImage(image: string | null) {
  if (image && /^https?:/i.test(image) && !isOwnHosted(image)) throw new DpError('他サイトの画像は入れられません。業務ポータルに上げた画像か、Bカートの画像を選んでください')
}

async function touchSheet(sheetId: number) {
  await db().from('dp_sheets').update({ updated_at: new Date().toISOString() }).eq('id', sheetId)
}

// =============================================================
// 検索（Bカートの写し）
// =============================================================
export interface CustomerHit {
  id: number; comp_name: string; department: string | null; parent_name: string | null; pref: string | null; tel: string | null
  companies: Array<{ id: number; name: string }>
}

export async function searchCustomers(q: string, limit = 30): Promise<CustomerHit[]> {
  const words = searchWords(q)
  if (!words.length) return []
  let query = db().from('dp_bcart_customers').select('id, comp_name, department, parent_name, pref, tel')
  for (const w of words) query = query.ilike('search_key', `%${likeEsc(w)}%`)
  const rows = must(await query.order('id').limit(limit), '会員の検索')
  return attachCompanies(rows)
}

async function attachCompanies<T extends { id: number }>(rows: T[]): Promise<Array<T & { companies: Array<{ id: number; name: string }> }>> {
  if (!rows.length) return []
  const links = must(await db().from('dp_company_stores').select('customer_id, dp_companies(id, name)')
    .in('customer_id', rows.map((r) => r.id)), 'ページグループの取得') as unknown as Array<{ customer_id: number; dp_companies: { id: number; name: string } }>
  return rows.map((r) => ({ ...r, companies: links.filter((l) => l.customer_id === r.id).map((l) => l.dp_companies) }))
}

export interface CatalogHit {
  id: number; product_id: number; product_name: string; name: string; product_no: string | null
  unit_price: number | null; quantity: number | null; unit: string | null; set_flag: string | null; product_flag: string | null
  maker_code: string | null; is_dedicated: boolean
}

export async function searchCatalog(q: string, opts: { includeHidden?: boolean; includeDedicated?: boolean; limit?: number } = {}): Promise<CatalogHit[]> {
  const words = searchWords(q)
  if (!words.length) return []
  let query = db().from('dp_bcart_sets')
    .select('id, product_id, product_name, name, product_no, unit_price, quantity, unit, set_flag, product_flag, maker_code, is_dedicated')
  for (const w of words) query = query.ilike('search_key', `%${likeEsc(w)}%`)
  if (!opts.includeDedicated) query = query.eq('is_dedicated', false)
  if (!opts.includeHidden) query = query.eq('set_flag', '表示').eq('product_flag', '表示')
  const hits = must(await query.order('product_id').order('id').limit(opts.limit ?? 40), '商品の検索') as CatalogHit[]
  if (opts.includeHidden) return hits
  // 業務ポータルで登録して、まだ公開していない通常商品も出す（公開を待たずに専用ページを作れるように）
  const mine = (await d1All<{ bcart_product_id: number }>('SELECT bcart_product_id FROM dp_product_drafts WHERE bcart_product_id IS NOT NULL AND published_at IS NULL').catch(() => [])).map((r) => r.bcart_product_id)
  if (!mine.length) return hits
  let q2 = db().from('dp_bcart_sets')
    .select('id, product_id, product_name, name, product_no, unit_price, quantity, unit, set_flag, product_flag, maker_code, is_dedicated')
    .in('product_id', mine).eq('set_flag', '表示')
  for (const w of words) q2 = q2.ilike('search_key', `%${likeEsc(w)}%`)
  const extra = must(await q2.order('id').limit(20), '商品の検索') as CatalogHit[]
  const seen = new Set(hits.map((h) => h.id))
  return [...extra.filter((h) => !seen.has(h.id)), ...hits]
}

export async function syncStatus() {
  const [c, s] = await Promise.all([
    db().from('dp_bcart_customers').select('synced_at', { count: 'exact' }).order('synced_at', { ascending: false }).limit(1),
    db().from('dp_bcart_sets').select('synced_at', { count: 'exact' }).order('synced_at', { ascending: false }).limit(1),
  ])
  return {
    customers: { count: c.count ?? 0, synced_at: c.data?.[0]?.synced_at ?? null },
    sets: { count: s.count ?? 0, synced_at: s.data?.[0]?.synced_at ?? null },
  }
}

// =============================================================
// ページグループ・店舗・価格グループ
// =============================================================
/** ページグループ一覧。q はページグループ名・ページ名・店舗名（Bカート会員）・会員IDのどれでも引ける */
export async function listCompanies(q?: string) {
  let query = db().from('dp_companies')
    .select('id, name, note, updated_at, dp_company_stores(count), dp_sheets(id, name, kind, bcart_product_id, last_applied_at, updated_at, hidden)')
    .order('updated_at', { ascending: false }).limit(1000)
  if (q?.trim()) {
    const ids = await companyIdsMatching(q)
    if (!ids.length) return []
    query = query.in('id', ids.slice(0, 500))
  }
  const rows = must(await query, 'ページグループ一覧') as unknown as Array<{
    id: number; name: string; note: string | null; updated_at: string
    dp_company_stores: Array<{ count: number }>; dp_sheets: Array<SheetHead>
  }>
  return rows.map((r) => ({
    id: r.id, name: r.name, note: r.note, updated_at: r.updated_at,
    store_count: r.dp_company_stores[0]?.count ?? 0,
    sheets: r.dp_sheets.map((s) => ({ ...s, status: sheetStatus(s) })),
  }))
}

interface SheetHead { id: number; name: string; kind: SheetKind; bcart_product_id: number | null; last_applied_at: string | null; updated_at: string; hidden: boolean }

async function companyIdsMatching(q: string): Promise<number[]> {
  const words = searchWords(q)
  if (!words.length) return []
  const ids = new Set<number>()
  // ページグループ名
  let cq = db().from('dp_companies').select('id')
  for (const w of words) cq = cq.ilike('name', `%${likeEsc(w)}%`)
  ;((await cq.limit(500)).data ?? []).forEach((r) => ids.add(r.id))
  // ページ名
  let sq = db().from('dp_sheets').select('company_id')
  for (const w of words) sq = sq.ilike('name', `%${likeEsc(w)}%`)
  ;((await sq.limit(500)).data ?? []).forEach((r) => ids.add(r.company_id))
  // 店舗（Bカート会員）
  let uq = db().from('dp_bcart_customers').select('id')
  for (const w of words) uq = uq.ilike('search_key', `%${likeEsc(w)}%`)
  const cids = ((await uq.limit(300)).data ?? []).map((r) => r.id)
  if (cids.length) ((await db().from('dp_company_stores').select('company_id').in('customer_id', cids)).data ?? []).forEach((r) => ids.add(r.company_id))
  return [...ids]
}
export type SheetStatus = 'draft' | 'applied' | 'changed'
export function sheetStatus(s: Pick<SheetHead, 'bcart_product_id' | 'last_applied_at' | 'updated_at'>): SheetStatus {
  if (!s.bcart_product_id || !s.last_applied_at) return 'draft'
  return Date.parse(s.updated_at) > Date.parse(s.last_applied_at) + 1000 ? 'changed' : 'applied'
}

export async function createCompany(input: { name: string; note?: string | null; customer_ids?: number[]; hq_customer_ids?: number[] }, ctx: DpCtx) {
  const c = must(await db().from('dp_companies').insert({ name: input.name.trim(), note: input.note ?? null, created_by: ctx.memberId })
    .select('id').single(), 'ページグループの作成') as { id: number }
  must(await db().from('dp_price_lists').insert({ company_id: c.id, name: '標準', is_default: true }).select('id').single(), '標準価格グループの作成')
  const ids = [...new Set([...(input.customer_ids ?? []), ...(input.hq_customer_ids ?? [])])]
  if (ids.length) await addStores(c.id, ids, ctx, { hqIds: input.hq_customer_ids })
  await logEvent(ctx, 'company.create', { company_id: c.id }, { name: input.name, customer_ids: ids })
  return getCompany(c.id)
}

export async function updateCompany(id: number, patch: { name?: string; note?: string | null }, ctx: DpCtx) {
  must(await db().from('dp_companies').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).select('id').single(), 'ページグループの更新')
  await logEvent(ctx, 'company.update', { company_id: id }, patch)
  return getCompany(id)
}

export async function getCompany(id: number) {
  const company = must(await db().from('dp_companies').select('id, name, note, created_at, updated_at').eq('id', id).maybeSingle(), 'ページグループ') as {
    id: number; name: string; note: string | null; created_at: string; updated_at: string
  }
  const [lists, stores, sheets] = await Promise.all([
    db().from('dp_price_lists').select('id, name, is_default, sort').eq('company_id', id).order('is_default', { ascending: false }).order('sort').order('id'),
    db().from('dp_company_stores').select('customer_id, role, price_list_id').eq('company_id', id).order('role').order('customer_id'),
    db().from('dp_sheets').select('id, name, kind, bcart_product_id, last_applied_at, updated_at, hidden, dp_sheet_lines(count), dp_sheet_stores(count)').eq('company_id', id).is('dp_sheet_lines.removed_at', null).order('id'),
  ])
  const storeRows = must(stores, '店舗') as Array<{ customer_id: number; role: 'hq' | 'store'; price_list_id: number | null }>
  const customers = await customerInfo(storeRows.map((s) => s.customer_id))
  return {
    ...company,
    price_lists: must(lists, '価格グループ') as PriceList[],
    stores: storeRows.map((s) => ({ ...s, ...(customers.get(s.customer_id) ?? { comp_name: `（Bカート未取り込み #${s.customer_id}）`, department: null, pref: null }) })),
    sheets: (must(sheets, '専用ページ') as unknown as Array<SheetHead & { dp_sheet_lines: Array<{ count: number }>; dp_sheet_stores: Array<{ count: number }> }>)
      .map((s) => ({ id: s.id, name: s.name, kind: s.kind, bcart_product_id: s.bcart_product_id, last_applied_at: s.last_applied_at, updated_at: s.updated_at, hidden: s.hidden,
        status: sheetStatus(s), line_count: s.dp_sheet_lines[0]?.count ?? 0, store_count: s.dp_sheet_stores[0]?.count ?? 0 })),
  }
}
export interface PriceList { id: number; name: string; is_default: boolean; sort: number }

async function customerInfo(ids: number[]) {
  const map = new Map<number, { comp_name: string; department: string | null; pref: string | null }>()
  if (!ids.length) return map
  const rows = must(await db().from('dp_bcart_customers').select('id, comp_name, department, pref').in('id', ids), '会員') as
    Array<{ id: number; comp_name: string; department: string | null; pref: string | null }>
  rows.forEach((r) => map.set(r.id, r))
  return map
}

export async function addStores(companyId: number, customerIds: number[], ctx: DpCtx, opts: { hqIds?: number[]; priceListId?: number | null } = {}) {
  const ids = [...new Set(customerIds)]
  if (!ids.length) return
  const known = await customerInfo(ids)
  const unknown = ids.filter((i) => !known.has(i))
  if (unknown.length) throw new DpError(`Bカートの会員が見つかりません: ${unknown.join(', ')}（会員の取り込みが古い可能性があります）`)
  const hq = new Set(opts.hqIds ?? [])
  if (opts.priceListId) await assertPriceList(companyId, opts.priceListId)
  const existing = ((await db().from('dp_company_stores').select('customer_id').eq('company_id', companyId)).data ?? []).map((x) => x.customer_id as number)
  const { error } = await db().from('dp_company_stores').upsert(
    ids.map((i) => ({ company_id: companyId, customer_id: i, role: hq.has(i) ? 'hq' : 'store', ...(opts.priceListId !== undefined ? { price_list_id: opts.priceListId } : {}) })),
    { onConflict: 'company_id,customer_id' })
  if (error) throw new DpError(`店舗の追加に失敗しました: ${error.message}`, 500)
  // いまの会員全員に見せているページ（だれにも見せていないページも）は、追加した会員にも見せる。一部の会員だけのページは触らない
  const before = new Set(existing)
  const added = ids.filter((i) => !before.has(i))
  if (added.length) {
    const { data: sheets } = await db().from('dp_sheets').select('id, dp_sheet_stores(customer_id)').eq('company_id', companyId)
    for (const sh of (sheets ?? []) as unknown as Array<{ id: number; dp_sheet_stores: Array<{ customer_id: number }> }>) {
      const shown = new Set(sh.dp_sheet_stores.map((x) => x.customer_id))
      if (![...before].every((i) => shown.has(i))) continue
      await db().from('dp_sheet_stores').insert(added.filter((i) => !shown.has(i)).map((i) => ({ sheet_id: sh.id, customer_id: i })))
      await touchSheet(sh.id)
    }
  }
  await logEvent(ctx, 'store.add', { company_id: companyId }, { customer_ids: ids })
}

export async function updateStore(companyId: number, customerId: number, patch: { role?: 'hq' | 'store'; price_list_id?: number | null }, ctx: DpCtx) {
  if (patch.price_list_id) {
    await assertPriceList(companyId, patch.price_list_id)
    const { data: pl } = await db().from('dp_price_lists').select('is_default').eq('id', patch.price_list_id).single()
    if (pl?.is_default) patch = { ...patch, price_list_id: null }   // 標準は null で持つ
  }
  for (const k of Object.keys(patch) as Array<keyof typeof patch>) if (patch[k] === undefined) delete patch[k]
  must(await db().from('dp_company_stores').update(patch).eq('company_id', companyId).eq('customer_id', customerId).select('customer_id').maybeSingle(), '店舗の更新')
  // 価格グループの付け替えはBカートの特別価格に影響する → このページグループの専用ページを「変更あり」にする
  const { data: sheets } = await db().from('dp_sheets').select('id').eq('company_id', companyId)
  for (const s of sheets ?? []) await touchSheet(s.id)
  await logEvent(ctx, 'store.update', { company_id: companyId }, { customer_id: customerId, ...patch })
}

export async function removeStore(companyId: number, customerId: number, ctx: DpCtx) {
  const { data: sheets } = await db().from('dp_sheets').select('id').eq('company_id', companyId)
  const sheetIds = (sheets ?? []).map((s) => s.id)
  if (sheetIds.length) {
    await db().from('dp_sheet_stores').delete().in('sheet_id', sheetIds).eq('customer_id', customerId)
    for (const id of sheetIds) await touchSheet(id)
  }
  await db().from('dp_company_stores').delete().eq('company_id', companyId).eq('customer_id', customerId)
  await logEvent(ctx, 'store.remove', { company_id: companyId }, { customer_id: customerId })
}

async function assertPriceList(companyId: number, priceListId: number) {
  const { data } = await db().from('dp_price_lists').select('id').eq('id', priceListId).eq('company_id', companyId).maybeSingle()
  if (!data) throw new DpError('このページグループの価格グループではありません')
}

export async function createPriceList(companyId: number, name: string, ctx: DpCtx) {
  const { data: last } = await db().from('dp_price_lists').select('sort').eq('company_id', companyId).order('sort', { ascending: false }).limit(1)
  const res = await db().from('dp_price_lists').insert({ company_id: companyId, name: name.trim(), sort: (last?.[0]?.sort ?? 0) + 1 }).select('id, name, is_default, sort').single()
  if (res.error?.code === '23505') throw new DpError(`価格グループ「${name}」はすでにあります`)
  const pl = must(res, '価格グループの作成') as PriceList
  await logEvent(ctx, 'price_list.create', { company_id: companyId }, { name })
  return pl
}

export async function renamePriceList(companyId: number, priceListId: number, name: string, ctx: DpCtx) {
  await assertPriceList(companyId, priceListId)
  must(await db().from('dp_price_lists').update({ name: name.trim() }).eq('id', priceListId).select('id').single(), '価格グループの名前変更')
  await logEvent(ctx, 'price_list.rename', { company_id: companyId }, { price_list_id: priceListId, name })
}

export async function deletePriceList(companyId: number, priceListId: number, ctx: DpCtx) {
  const pl = must(await db().from('dp_price_lists').select('id, name, is_default').eq('id', priceListId).eq('company_id', companyId).maybeSingle(), '価格グループ') as PriceList
  if (pl.is_default) throw new DpError('標準の価格グループは削除できません')
  await db().from('dp_price_lists').delete().eq('id', priceListId)   // 店舗は標準に戻る（on delete set null）
  const { data: sheets } = await db().from('dp_sheets').select('id').eq('company_id', companyId)
  for (const s of sheets ?? []) await touchSheet(s.id)
  await logEvent(ctx, 'price_list.delete', { company_id: companyId }, { name: pl.name })
}

// =============================================================
// 専用ページ
// =============================================================
export async function createSheet(companyId: number, input: { name?: string; kind?: SheetKind; customer_ids?: number[] }, ctx: DpCtx) {
  const company = await getCompany(companyId)
  const storeIds = new Set(company.stores.map((s) => s.customer_id))
  const ids = input.customer_ids?.length ? input.customer_ids : [...storeIds]
  const outside = ids.filter((i) => !storeIds.has(i))
  if (outside.length) throw new DpError(`このページグループの店舗ではない会員があります: ${outside.join(', ')}。先に店舗として追加してください`)
  const sheet = must(await db().from('dp_sheets').insert({
    company_id: companyId, name: (input.name?.trim() || `${company.name}　様`), kind: input.kind ?? 'page', created_by: ctx.memberId,
  }).select('id').single(), '専用ページの作成') as { id: number }
  if (ids.length) await db().from('dp_sheet_stores').insert(ids.map((i) => ({ sheet_id: sheet.id, customer_id: i })))
  await logEvent(ctx, 'sheet.create', { company_id: companyId, sheet_id: sheet.id }, { name: input.name?.trim() || `${company.name}　様`, kind: input.kind, customer_ids: ids })
  return getSheet(sheet.id)
}

export interface SheetLine {
  id: number; source_set_id: number | null; name: string; quantity: number; unit: string | null; maker_code: string | null
  shipping_group_id: number; shipping_size: number; tax_type_id: number; freight: Freight; freight_maker: string | null
  sort: number; bcart_set_id: number | null; removed_at: string | null
  description: string | null       // セットの説明欄（商品画像のHTML）。null = 扱わない
  prices: Record<string, number>   // price_list_id → 単価
}

export async function getSheet(id: number) {
  const sheet = must(await db().from('dp_sheets').select('id, company_id, name, kind, bcart_product_id, last_applied_at, created_at, updated_at, hidden, imported_at').eq('id', id).maybeSingle(), '専用ページ') as
    SheetHead & { company_id: number; created_at: string; imported_at: string | null }
  const [company, lines, stores, events] = await Promise.all([
    getCompany(sheet.company_id),
    db().from('dp_sheet_lines').select('id, source_set_id, name, quantity, unit, maker_code, shipping_group_id, shipping_size, tax_type_id, freight, freight_maker, sort, bcart_set_id, removed_at, description, dp_prices(price_list_id, unit_price)')
      .eq('sheet_id', id).order('sort').order('id'),
    db().from('dp_sheet_stores').select('customer_id').eq('sheet_id', id),
    db().from('dp_events').select('id, action, via, detail, created_at, sfa_members(name)').eq('sheet_id', id).order('created_at', { ascending: false }).limit(30),
  ])
  const lineRows = must(lines, '行') as unknown as Array<Omit<SheetLine, 'prices'> & { dp_prices: Array<{ price_list_id: number; unit_price: number }> }>
  return {
    ...sheet,
    status: sheetStatus(sheet),
    company: { id: company.id, name: company.name },
    price_lists: company.price_lists,
    stores: company.stores,                                   // ページグループの全店舗（どの価格グループか付き）
    visible_customer_ids: (must(stores, '表示店舗') as Array<{ customer_id: number }>).map((s) => s.customer_id),
    lines: lineRows.map(({ dp_prices, ...l }) => ({
      ...l, shipping_size: Number(l.shipping_size),
      prices: Object.fromEntries(dp_prices.map((p) => [String(p.price_list_id), Number(p.unit_price)])),
    })) as SheetLine[],
    events: (must(events, '履歴') as unknown as Array<{ id: number; action: string; via: string; detail: unknown; created_at: string; sfa_members: { name: string } | null }>)
      .map((e) => ({ id: e.id, action: e.action, via: e.via, detail: e.detail, created_at: e.created_at, member: e.sfa_members?.name ?? null })),
  }
}
export type SheetDetail = Awaited<ReturnType<typeof getSheet>>

export async function updateSheet(id: number, patch: { name?: string; kind?: SheetKind; customer_ids?: number[] }, ctx: DpCtx) {
  const sheet = await getSheet(id)
  if (patch.kind && patch.kind !== sheet.kind && sheet.bcart_product_id) {
    // カテゴリはBカート側でも変えられるが、運用上の混乱を避けて明示的に止める
    throw new DpError('反映済みの専用ページは種類（専用ページ/専用発注ページ）を変えられません')
  }
  if (patch.customer_ids) {
    const storeIds = new Set(sheet.stores.map((s) => s.customer_id))
    const outside = patch.customer_ids.filter((i) => !storeIds.has(i))
    if (outside.length) throw new DpError(`このページグループの店舗ではない会員があります: ${outside.join(', ')}`)
    await db().from('dp_sheet_stores').delete().eq('sheet_id', id)
    if (patch.customer_ids.length) await db().from('dp_sheet_stores').insert([...new Set(patch.customer_ids)].map((c) => ({ sheet_id: id, customer_id: c })))
  }
  const fields: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name) fields.name = patch.name.trim()
  if (patch.kind) fields.kind = patch.kind
  await db().from('dp_sheets').update(fields).eq('id', id)
  await logEvent(ctx, 'sheet.update', { company_id: sheet.company_id, sheet_id: id }, patch)
  return getSheet(id)
}

/** 価格の指定: 価格グループID or 価格グループ名 → 単価 */
export type PriceInput = Record<string, number | null>

async function resolvePriceLists(companyId: number, input: PriceInput | undefined): Promise<Array<[number, number | null]>> {
  if (!input || !Object.keys(input).length) return []
  const lists = must(await db().from('dp_price_lists').select('id, name, is_default').eq('company_id', companyId), '価格グループ') as PriceList[]
  return Object.entries(input).map(([k, v]) => {
    const pl = lists.find((l) => String(l.id) === k) ?? lists.find((l) => l.name === k) ?? (k === 'default' || k === '標準' ? lists.find((l) => l.is_default) : undefined)
    if (!pl) throw new DpError(`価格グループ「${k}」が見つかりません（${lists.map((l) => l.name).join('・')}）`)
    if (v != null && (!Number.isFinite(v) || v < 0)) throw new DpError(`単価が不正です: ${v}`)
    return [pl.id, v] as [number, number | null]
  })
}

export interface AddLineInput {
  source_set_id: number
  name?: string
  note?: string                // 注意書き（1行）
  image?: string | null        // 商品画像のパス。省略時は同じ商品の画像を自動で探す。null で画像なし
  prices?: PriceInput          // 省略時は標準 = 通常ページの単価
  freight?: Freight
  freight_maker?: string | null
}

export async function addLines(sheetId: number, items: AddLineInput[], ctx: DpCtx) {
  const sheet = must(await db().from('dp_sheets').select('id, company_id').eq('id', sheetId).maybeSingle(), '専用ページ') as { id: number; company_id: number }
  if (!items.length) return getSheet(sheetId)
  const srcIds = [...new Set(items.map((i) => i.source_set_id))]
  const src = must(await db().from('dp_bcart_sets').select('id, name, quantity, unit, maker_code, shipping_group_id, shipping_size, tax_type_id, unit_price').in('id', srcIds), '元のセット') as
    Array<{ id: number; name: string; quantity: number | null; unit: string | null; maker_code: string | null; shipping_group_id: number | null; shipping_size: number | null; tax_type_id: number | null; unit_price: number | null }>
  const byId = new Map(src.map((s) => [s.id, s]))
  const missing = srcIds.filter((i) => !byId.has(i))
  if (missing.length) throw new DpError(`商品セットが見つかりません: ${missing.join(', ')}（商品の取り込みが古い可能性があります）`)
  const { data: last } = await db().from('dp_sheet_lines').select('sort').eq('sheet_id', sheetId).order('sort', { ascending: false }).limit(1)
  let sort = last?.[0]?.sort ?? 0
  // 商品画像: 指定が無ければ同じ商品の画像を探して付ける（他の専用ページ → 通常品の写真の順）
  const imageOf = new Map<number, string | null>()
  for (const it of items) {
    if (it.image !== undefined) { assertImage(it.image); imageOf.set(it.source_set_id, it.image); continue }
    if (imageOf.has(it.source_set_id)) continue
    const s = byId.get(it.source_set_id)!
    imageOf.set(it.source_set_id, (await imageCandidates({ maker_code: s.maker_code, name: s.name, source_set_id: s.id }))[0]?.path ?? null)
  }
  const defaultList = must(await db().from('dp_price_lists').select('id').eq('company_id', sheet.company_id).eq('is_default', true).maybeSingle(), '標準価格グループ') as { id: number }

  for (const it of items) {
    const s = byId.get(it.source_set_id)!
    const freight = it.freight ?? (/運賃別/.test(s.name) ? 'separate' : 'included')
    const line = must(await db().from('dp_sheet_lines').insert({
      sheet_id: sheetId, source_set_id: s.id, name: lineName(it.name?.trim() || s.name, freight),
      quantity: s.quantity ?? 1, unit: s.unit, maker_code: s.maker_code,
      shipping_group_id: s.shipping_group_id ?? 1, shipping_size: s.shipping_size ?? 0, tax_type_id: s.tax_type_id ?? 1,
      freight, freight_maker: it.freight_maker ?? null, sort: (sort += 10),
      description: withNote(imageOf.get(s.id) ? withImage('', imageOf.get(s.id)!) : '', it.note ?? '') || null,
    }).select('id').single(), '行の追加') as { id: number }
    const prices = await resolvePriceLists(sheet.company_id, it.prices)
    // 料金は価格グループで持つ。同じページグループで同じ商品に料金が入っていれば、それを引き継ぐ（無ければ標準は通常ページの単価）
    const { knownPrices } = await import('./price-table')
    for (const [pl, v] of await knownPrices(sheet.company_id, { maker_code: s.maker_code, name: lineName(it.name?.trim() || s.name, freight), quantity: s.quantity ?? 1 })) {
      if (!prices.some(([x]) => x === pl)) prices.push([pl, v])
    }
    if (!prices.some(([pl]) => pl === defaultList.id) && s.unit_price != null) prices.push([defaultList.id, Number(s.unit_price)])
    const rows = prices.filter(([, v]) => v != null).map(([pl, v]) => ({ line_id: line.id, price_list_id: pl, unit_price: v }))
    if (rows.length) await db().from('dp_prices').upsert(rows)
  }
  await touchSheet(sheetId)
  await logEvent(ctx, 'line.add', { company_id: sheet.company_id, sheet_id: sheetId }, { items })
  return getSheet(sheetId)
}

/** 送料別ならセット名に印を付け、送料込みなら外す */
export function lineName(name: string, freight: Freight): string {
  const base = name.replace(new RegExp(`\\s*${FREIGHT_SEPARATE_MARK}$`), '').trim()
  if (freight === 'separate' && !/運賃別/.test(base)) return `${base}　${FREIGHT_SEPARATE_MARK}`
  return base
}

async function lineWithSheet(lineId: number, sheetId?: number) {
  const line = must(await db().from('dp_sheet_lines').select('id, sheet_id, name, freight, bcart_set_id, description, dp_sheets(company_id)').eq('id', lineId).maybeSingle(), '行') as unknown as
    { id: number; sheet_id: number; name: string; freight: Freight; bcart_set_id: number | null; description: string | null; dp_sheets: { company_id: number } }
  if (sheetId !== undefined && line.sheet_id !== sheetId) throw new DpError(`この専用ページの行ではありません: ${lineId}`)
  return line
}

export async function updateLine(lineId: number, patch: { name?: string; quantity?: number; freight?: Freight; freight_maker?: string | null; sort?: number; restore?: boolean; image?: string | null; note?: string; description?: string }, ctx: DpCtx, sheetId?: number) {
  const line = await lineWithSheet(lineId, sheetId)
  const freight = patch.freight ?? line.freight
  const fields: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name !== undefined || patch.freight !== undefined) fields.name = lineName(patch.name ?? line.name, freight)
  if (patch.freight) fields.freight = patch.freight
  if (patch.freight_maker !== undefined) fields.freight_maker = patch.freight_maker
  if (patch.quantity !== undefined) fields.quantity = patch.quantity
  if (patch.sort !== undefined) fields.sort = patch.sort
  if (patch.restore) fields.removed_at = null
  // 画像: image にパス → 差し替え / null → 外す。description は説明欄のHTMLを丸ごと直すとき
  if (patch.description !== undefined) fields.description = patch.description
  else if (patch.image !== undefined || patch.note !== undefined) {
    if (patch.image) assertImage(patch.image)
    let cur = await currentDescription(line)
    if (patch.image !== undefined) cur = patch.image ? withImage(cur, patch.image) : withoutImage(cur)
    if (patch.note !== undefined) cur = withNote(cur, patch.note)   // 注意書き（1行）。空にすると消える
    fields.description = cur
  }
  await db().from('dp_sheet_lines').update(fields).eq('id', lineId)
  await touchSheet(line.sheet_id)
  await logEvent(ctx, 'line.update', { company_id: line.dp_sheets.company_id, sheet_id: line.sheet_id }, { line_id: lineId, ...patch })
}

/** 旧ドメイン（yo-ki-navi.com）で書いた画像をパスに直す（中間DBだけ。反映でBカートに出る） */
export async function fixOldImages(sheetId: number, ctx: DpCtx) {
  const sheet = must(await db().from('dp_sheets').select('id, company_id').eq('id', sheetId).maybeSingle(), '専用ページ') as { id: number; company_id: number }
  const lines = (must(await db().from('dp_sheet_lines').select('id, description').eq('sheet_id', sheetId), '行') as Array<{ id: number; description: string | null }>)
    .filter((l) => hasOldDomain(l.description))
  for (const l of lines) await db().from('dp_sheet_lines').update({ description: fixOldDomain(l.description!), updated_at: new Date().toISOString() }).eq('id', l.id)
  if (lines.length) {
    await touchSheet(sheetId)
    await logEvent(ctx, 'line.fix_images', { company_id: sheet.company_id, sheet_id: sheetId }, { lines: lines.map((l) => l.id) })
  }
  return getSheet(sheetId)
}

/** 行の説明欄の今の値。中間DBで扱っていない（null）ときは、Bカートの今の値から始める（画像以外の文章を消さないため） */
async function currentDescription(line: { description: string | null; bcart_set_id: number | null }): Promise<string> {
  if (line.description != null) return line.description
  if (!line.bcart_set_id) return ''
  try {
    const j = await bcart<{ product_set?: BcartSet; product_sets?: BcartSet[] }>('GET', `/product_sets/${line.bcart_set_id}`)
    const live = j.product_set ?? j.product_sets?.[0]
    if (live) return live.description ?? ''
  } catch { /* 写しの値を使う */ }
  const { data } = await db().from('dp_bcart_sets').select('description').eq('id', line.bcart_set_id).maybeSingle()
  return data?.description ?? ''
}

/** 行を外す。未反映の行は消し、反映済みの行は「外した」印を付ける（反映時にBカートのセットを非表示にする） */
export async function removeLine(lineId: number, ctx: DpCtx, sheetId?: number) {
  const line = await lineWithSheet(lineId, sheetId)
  if (line.bcart_set_id) await db().from('dp_sheet_lines').update({ removed_at: new Date().toISOString() }).eq('id', lineId)
  else await db().from('dp_sheet_lines').delete().eq('id', lineId)
  await touchSheet(line.sheet_id)
  await logEvent(ctx, 'line.remove', { company_id: line.dp_sheets.company_id, sheet_id: line.sheet_id }, { line_id: lineId, name: line.name })
}

/** 価格を入れる。unit_price=null で消す（標準は消せない） */
export async function setPrices(sheetId: number, entries: Array<{ line_id: number; prices: PriceInput }>, ctx: DpCtx) {
  const sheet = must(await db().from('dp_sheets').select('id, company_id').eq('id', sheetId).maybeSingle(), '専用ページ') as { id: number; company_id: number }
  const lineRows = ((await db().from('dp_sheet_lines').select('id, name, quantity, tax_type_id, dp_prices(price_list_id, unit_price)').eq('sheet_id', sheetId)).data ?? []) as unknown as
    Array<{ id: number; name: string; quantity: number; tax_type_id: number; dp_prices: Array<{ price_list_id: number; unit_price: number }> }>
  const lineIds = new Set(lineRows.map((l) => l.id))
  const lineInfo = new Map(lineRows.map((l) => [l.id, { name: l.name, quantity: l.quantity, tax_type_id: l.tax_type_id, prices: new Map(l.dp_prices.map((p) => [p.price_list_id, Number(p.unit_price)])) }]))
  const defaultList = must(await db().from('dp_price_lists').select('id').eq('company_id', sheet.company_id).eq('is_default', true).maybeSingle(), '標準価格グループ') as { id: number }
  const changes: Array<{ line_id: number; name: string; price_list_id: number; before: number | null; after: number | null }> = []
  for (const e of entries) {
    if (!lineIds.has(e.line_id)) throw new DpError(`この専用ページの行ではありません: ${e.line_id}`)
    const line = lineInfo.get(e.line_id)!
    for (const [pl, v] of await resolvePriceLists(sheet.company_id, e.prices)) {
      // 新しく入れる料金は、値付けの決まりに合うものだけ（前と同じ値はそのまま通す）
      if (v != null && v !== line.prices.get(pl)) { const msg = priceRuleMessage(v, line.quantity, line.tax_type_id); if (msg) throw new DpError(`${line.name}: ${msg}`) }
      if ((line.prices.get(pl) ?? null) !== v) changes.push({ line_id: e.line_id, name: line.name, price_list_id: pl, before: line.prices.get(pl) ?? null, after: v })
      if (v == null) {
        if (pl === defaultList.id) throw new DpError('標準の価格は消せません')
        await db().from('dp_prices').delete().eq('line_id', e.line_id).eq('price_list_id', pl)
      } else {
        await db().from('dp_prices').upsert({ line_id: e.line_id, price_list_id: pl, unit_price: v, updated_at: new Date().toISOString() })
      }
    }
  }
  await touchSheet(sheetId)
  await logEvent(ctx, 'price.set', { company_id: sheet.company_id, sheet_id: sheetId }, { entries, changes })
  return getSheet(sheetId)
}

/** ページ（Bカートの商品）を非表示にする／戻す。反映で効く */
export async function setSheetHidden(id: number, hidden: boolean, ctx: DpCtx) {
  const sheet = must(await db().from('dp_sheets').select('id, company_id').eq('id', id).maybeSingle(), '専用ページ') as { id: number; company_id: number }
  await db().from('dp_sheets').update({ hidden, updated_at: new Date().toISOString() }).eq('id', id)
  await logEvent(ctx, hidden ? 'sheet.hide' : 'sheet.show', { company_id: sheet.company_id, sheet_id: id })
  return getSheet(id)
}

/** 下書き（Bカートに未反映）の専用ページを消す。反映済みは消せない（非表示にする） */
export async function deleteSheet(id: number, ctx: DpCtx) {
  const sheet = must(await db().from('dp_sheets').select('id, company_id, name, bcart_product_id').eq('id', id).maybeSingle(), '専用ページ') as
    { id: number; company_id: number; name: string; bcart_product_id: number | null }
  if (sheet.bcart_product_id) throw new DpError('Bカートに反映済みの専用ページは削除できません。「ページを非表示」にしてください')
  await logEvent(ctx, 'sheet.delete', { company_id: sheet.company_id }, { sheet_id: id, name: sheet.name })
  await db().from('dp_sheets').delete().eq('id', id)
  return { ok: true, company_id: sheet.company_id }
}

/**
 * 専用ページをコピーして、同じページグループに下書きを作る（一部の店舗だけ商品を変えたいとき用）
 *   商品・画像・全部の価格グループの単価を写す。Bカートとのひも付けは写さない（反映すると新しい商品になる）。外した行は写さない
 */
export async function copySheet(id: number, input: { name?: string; customer_ids?: number[] }, ctx: DpCtx) {
  const src = await getSheet(id)
  const storeIds = new Set(src.stores.map((s) => s.customer_id))
  const ids = [...new Set(input.customer_ids ?? [])]
  const outside = ids.filter((i) => !storeIds.has(i))
  if (outside.length) throw new DpError(`このページグループの店舗ではない会員があります: ${outside.join(', ')}`)
  const sheet = must(await db().from('dp_sheets').insert({
    company_id: src.company_id, name: input.name?.trim() || `${src.name}（コピー）`, kind: src.kind, created_by: ctx.memberId,
  }).select('id').single(), '専用ページのコピー') as { id: number }
  if (ids.length) await db().from('dp_sheet_stores').insert(ids.map((i) => ({ sheet_id: sheet.id, customer_id: i })))
  for (const l of src.lines.filter((x) => !x.removed_at)) {
    const line = must(await db().from('dp_sheet_lines').insert({
      sheet_id: sheet.id, source_set_id: l.source_set_id, name: l.name, quantity: l.quantity, unit: l.unit, maker_code: l.maker_code,
      shipping_group_id: l.shipping_group_id, shipping_size: l.shipping_size, tax_type_id: l.tax_type_id,
      freight: l.freight, freight_maker: l.freight_maker, sort: l.sort, description: l.description,
    }).select('id').single(), '行のコピー') as { id: number }
    const rows = Object.entries(l.prices).map(([pl, v]) => ({ line_id: line.id, price_list_id: Number(pl), unit_price: v }))
    if (rows.length) await db().from('dp_prices').insert(rows)
  }
  await logEvent(ctx, 'sheet.copy', { company_id: src.company_id, sheet_id: sheet.id }, { from_sheet_id: id, from_name: src.name, customer_ids: ids })
  return getSheet(sheet.id)
}

/**
 * 専用ページを別のページグループに移す（取り込み時のページグループのまとめ方を直す用）
 *   見せる店舗は移す先のページグループの店舗に追加する。価格は 標準→標準、それ以外は同じ名前の価格グループ（無ければ作る）に付け替える
 */
export async function moveSheet(id: number, toCompanyId: number, ctx: DpCtx) {
  const sheet = await getSheet(id)
  if (sheet.company_id === toCompanyId) return sheet
  must(await db().from('dp_companies').select('id').eq('id', toCompanyId).maybeSingle(), '移す先のページグループ')
  const fromLists = sheet.price_lists
  const toLists = must(await db().from('dp_price_lists').select('id, name, is_default, sort').eq('company_id', toCompanyId), '価格グループ') as PriceList[]
  const map = new Map<number, number>()
  for (const pl of fromLists) {
    let to = pl.is_default ? toLists.find((x) => x.is_default) : toLists.find((x) => x.name === pl.name && !x.is_default)
    if (!to) to = await createPriceList(toCompanyId, pl.name, ctx)
    map.set(pl.id, to.id)
  }
  // 店舗: 見せる店舗を移す先にも登録（価格グループの付け方も引き継ぐ）
  const stores = sheet.stores.filter((s) => sheet.visible_customer_ids.includes(s.customer_id))
  for (const st of stores) {
    await db().from('dp_company_stores').upsert({
      company_id: toCompanyId, customer_id: st.customer_id, role: st.role,
      price_list_id: st.price_list_id ? map.get(st.price_list_id) ?? null : null,
    }, { onConflict: 'company_id,customer_id', ignoreDuplicates: true })
  }
  // 価格の付け替え
  const lineIds = sheet.lines.map((l) => l.id)
  if (lineIds.length) {
    const prices = must(await db().from('dp_prices').select('line_id, price_list_id, unit_price').in('line_id', lineIds), '価格') as Array<{ line_id: number; price_list_id: number; unit_price: number }>
    await db().from('dp_prices').delete().in('line_id', lineIds)
    const rows = prices.map((p) => ({ line_id: p.line_id, price_list_id: map.get(p.price_list_id)!, unit_price: p.unit_price }))
    if (rows.length) await db().from('dp_prices').insert(rows)
  }
  await db().from('dp_sheets').update({ company_id: toCompanyId }).eq('id', id)
  await logEvent(ctx, 'sheet.move', { company_id: toCompanyId, sheet_id: id }, { from_company_id: sheet.company_id })
  // 移した結果、元のページグループに専用ページが無くなったら消す（空のページグループを残さない）
  const { count } = await db().from('dp_sheets').select('id', { count: 'exact', head: true }).eq('company_id', sheet.company_id)
  if (!count) await db().from('dp_companies').delete().eq('id', sheet.company_id)
  return getSheet(id)
}

/** 店舗で見る: その店舗に見えている専用ページと、商品ごとの単価（特別価格かどうか） */
export async function storeView(companyId: number, customerId: number) {
  const company = await getCompany(companyId)
  const store = company.stores.find((s) => s.customer_id === customerId)
  if (!store) throw new DpError('このページグループの店舗ではありません')
  const def = company.price_lists.find((p) => p.is_default)!
  const pl = company.price_lists.find((p) => p.id === store.price_list_id) ?? def
  const visibleSheets = ((await db().from('dp_sheet_stores').select('sheet_id').eq('customer_id', customerId)).data ?? []).map((r) => r.sheet_id)
  const sheets = company.sheets.filter((s) => visibleSheets.includes(s.id))
  const out = []
  for (const s of sheets) {
    const d = await getSheet(s.id)
    out.push({
      sheet_id: s.id, name: s.name, status: s.status, hidden: s.hidden, bcart_product_id: s.bcart_product_id,
      lines: d.lines.filter((l) => !l.removed_at).map((l) => {
        const base = l.prices[String(def.id)]
        const own = pl.id !== def.id ? l.prices[String(pl.id)] : undefined
        return { line_id: l.id, name: l.name, quantity: l.quantity, freight: l.freight, unit_price: own ?? base, base_price: base, special: own != null && own !== base }
      }),
    })
  }
  return { store: { ...store, price_list: pl.name }, sheets: out, other_sheets: company.sheets.filter((s) => !visibleSheets.includes(s.id)).map((s) => ({ sheet_id: s.id, name: s.name })) }
}

export async function listEvents(filter: { company_id?: number; sheet_id?: number; limit?: number }) {
  let q = db().from('dp_events').select('id, company_id, sheet_id, action, via, detail, created_at, sfa_members(name)').order('created_at', { ascending: false }).limit(filter.limit ?? 50)
  if (filter.company_id) q = q.eq('company_id', filter.company_id)
  if (filter.sheet_id) q = q.eq('sheet_id', filter.sheet_id)
  return must(await q, '履歴')
}
