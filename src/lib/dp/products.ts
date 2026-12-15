/**
 * 通常商品の登録（サーバー専用）
 *   業務ポータルで下書き → 確認 → Bカートに「非表示」で作る → 内容を見てから公開。
 *   画像は業務ポータル側（R2）に置き、URLをBカートの商品に入れる。
 *   書き込みは本番のBカート。DP_PRODUCT_MODE が live でない間は、決めた会員（DP_APPLY_ALLOWED_CUSTOMER_IDS）にだけ見える形で作る
 */
import { createHash } from 'node:crypto'
import { d1All, d1Batch } from '@/lib/d1/server-db'
import { createAdminClient } from '@/lib/supabase/admin'
import { bcart, bcartAll, createdId, getProduct, getSetsOfProduct, MAKER_FIELD_ID, STOCK_VIEW_ID } from './bcart'
import { DEDICATED_CATEGORY_IDS } from './constants'
import { DpError, type DpCtx } from './errors'
import { checkPrice, priceRuleMessage, taxRateOf } from './pricing'
import { emptyDraftData, type DraftData, type DraftSet, type DraftStatus, type ProductDraft, type ProductPlan } from './product-types'
import { makerNames } from './makers'
import { logEvent } from './service'
import { setRow } from './sync'
import { uploadToS3 } from '@/lib/s3'

const PRODUCT_MAKER_FIELD_ID = 4   // 商品のカスタム項目「メーカー」
const PRODUCT_HEAT_FIELD_ID = 5    // 商品のカスタム項目「耐熱・レンジ」
/** 新しく作る通常商品の既定値。最近の通常商品300件の多数派に合わせた */
const VIEW_GROUP_FILTER = '1,5'
/**
 * 試験中に作る通常商品の「見せない閲覧グループ」。非会員・通常会員と、いまある閲覧グループすべてに見せない。
 * visible_customer_id は「見せる会員を追加する」だけで、ほかの人から隠す働きはない（隠すのは view_group_filter）。
 * これを入れないと、公開したときに一般の人と検索エンジンにも見えてしまう（未ログインで 200 が返る）。
 * 全部に見せない設定なら、未ログインでは 404 になる。閲覧グループは増えることがあるので、そのつど読む。
 */
async function hideFromAllFilter(): Promise<string> {
  const json = await bcart<{ view_groups?: Array<{ id: number | string }> }>('GET', '/view_groups?limit=100')
  const ids = (json.view_groups ?? []).map((g) => Number(g.id)).filter((n) => Number.isInteger(n) && n > 0).sort((x, y) => x - y)
  if (!ids.length) throw new DpError('容器ナビの閲覧グループを読めませんでした。時間をおいてやり直してください', 502)
  return ['非会員', '通常会員', ...ids].join(',')
}
/** ログインしていない人が開いたときの応答（404 なら見えていない＝検索エンジンにも出ない）。開けなかったときは null */
async function publicStatus(productId: number): Promise<number | null> {
  try {
    const res = await fetch(`https://youki-navi.com/product.php?id=${productId}`, { redirect: 'follow', headers: { 'User-Agent': 'tendor-portal-visibility-check' }, signal: AbortSignal.timeout(20_000) })
    return res.status
  } catch (e) { console.warn('[dp] 公開ページの確認に失敗', e); return null }
}
const CAUTION = '掲載画像と実際の商品とでは色合いや質感・サイズ感等異なる場合がございます。\r\n在庫品以外は,メーカー直送もしくはお取り寄せ後の出荷となります。<br>\r\nご注文確定後は、誤発注など<font color="red">お客様都合による\r\nキャンセルはお受けできません</font>ので十分ご注意ください。<br>\r\n北海道・沖縄・離島につきましては個口ごとに別途送料が発生いたします。<br> \r\n<font color="red">AM11：00以降のご注文は原則\r\n翌営業日以降のお取扱いとなります。</font> <br>\r\n直送品・お取り寄せ品等、各メーカーの締め時間により\r\n翌営業日以降のお取り扱いとなる場合が御座います。'

const idList = (s: string | null | undefined) => (s || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)
export const productTestMode = () => (process.env.DP_PRODUCT_MODE ?? 'test').trim() !== 'live'
const testIds = () => idList(process.env.DP_APPLY_ALLOWED_CUSTOMER_IDS ?? '12737')
const nowIso = () => new Date().toISOString()
const norm = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
const br = (s: string) => s.trim().split(/\r?\n/).map((x) => x.trim()).filter(Boolean).join('<br>\r\n')

// =============================================================
// 選ぶもの（メーカー・カテゴリ）
// =============================================================
interface CategoryRow { id: number; name: string; parent_id: number | null; flag: number | null; path: string; created_here?: number }

export async function syncCategories() {
  const cats = await bcartAll<{ id: number; name: string; parent_category_id: number | null; flag: number | null }>('categories', 'categories')
  const byId = new Map(cats.map((c) => [c.id, c]))
  const pathOf = (id: number) => { const out: string[] = []; for (let c = byId.get(id), i = 0; c && i < 8; c = c.parent_category_id ? byId.get(c.parent_category_id) : undefined, i++) out.unshift(c.name); return out.join(' > ') }
  const now = nowIso()
  // D1 は1文のバインドが100個までなので、16行（96個）ずつ入れる
  const stmts: Array<{ sql: string; params: unknown[] }> = []
  for (let i = 0; i < cats.length; i += 16) {
    const part = cats.slice(i, i + 16)
    stmts.push({
      sql: `INSERT INTO dp_bcart_categories (id, name, parent_id, flag, path, synced_at) VALUES ${part.map(() => '(?,?,?,?,?,?)').join(',')}
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, parent_id = excluded.parent_id, flag = excluded.flag, path = excluded.path, synced_at = excluded.synced_at`,
      params: part.flatMap((c) => [c.id, c.name ?? '', c.parent_category_id ?? null, c.flag ?? null, pathOf(c.id), now]),
    })
  }
  await d1Batch(stmts)
  await d1All('DELETE FROM dp_bcart_categories WHERE synced_at < ?', [now])
  return { categories: cats.length }
}

async function categories(): Promise<CategoryRow[]> {
  let rows = await d1All<CategoryRow>('SELECT id, name, parent_id, flag, path, created_here FROM dp_bcart_categories')
  if (!rows.length) { await syncCategories(); rows = await d1All<CategoryRow>('SELECT id, name, parent_id, flag, path, created_here FROM dp_bcart_categories') }
  return rows
}

/** 登録画面で選ぶもの。カテゴリは、下に子がない末端だけ（専用ページ用のカテゴリは除く） */
export async function productOptions(opts: { refresh?: boolean } = {}) {
  if (opts.refresh) await syncCategories()
  const cats = await categories()
  const parents = new Set(cats.map((c) => c.parent_id).filter((x): x is number => x != null))
  const makers = await makerNames()
  return {
    makers,
    // 業務ポータルから追加したカテゴリは、非表示でも選べる（テスト中は非表示で作るため）
    categories: cats.filter((c) => (c.flag !== 0 || c.created_here) && !parents.has(c.id) && !DEDICATED_CATEGORY_IDS.includes(c.id))
      .map((c) => ({ id: c.id, path: c.path })).sort((a, b) => a.path.localeCompare(b.path, 'ja')),
    test_mode: productTestMode(),
  }
}

/** 同じ名前・同じ仕入先コードの通常商品がすでにないか */
export async function findDuplicates(name: string, codes: string[] = []) {
  const key = name.normalize('NFKC').toLowerCase().trim()
  const hits = new Map<number, string>()
  if (key.length >= 2) {
    const rows = await d1All<{ product_id: number; product_name: string }>(
      `SELECT DISTINCT product_id, product_name FROM dp_bcart_sets WHERE is_dedicated = 0 AND search_key LIKE ? ESCAPE '\\' LIMIT 200`, [`%${key.replace(/[\\%_]/g, '\\$&')}%`])
    for (const r of rows) if (norm(r.product_name) === norm(name)) hits.set(r.product_id, r.product_name)
  }
  for (const code of codes.map((c) => c.trim()).filter((c) => c.length >= 4)) {
    const rows = await d1All<{ product_id: number; product_name: string }>(
      `SELECT DISTINCT product_id, product_name FROM dp_bcart_sets WHERE is_dedicated = 0 AND maker_code LIKE ? ESCAPE '\\' LIMIT 5`, [`%${code.replace(/[\\%_]/g, '\\$&')}`])
    for (const r of rows) hits.set(r.product_id, r.product_name)
  }
  return [...hits].map(([product_id, product_name]) => ({ product_id, product_name })).slice(0, 8)
}

// =============================================================
// 下書き
// =============================================================
interface DraftRow { id: number; name: string; data: string; bcart_product_id: number | null; registered_at: string | null; published_at: string | null; updated_at: string }
const statusOf = (r: Pick<DraftRow, 'bcart_product_id' | 'published_at'>): DraftStatus => (r.published_at ? 'published' : r.bcart_product_id ? 'registered' : 'draft')
function toDraft(r: DraftRow): ProductDraft {
  let data = emptyDraftData()
  try { data = { ...data, ...(JSON.parse(r.data) as Partial<DraftData>) } } catch { /* 壊れていたら空で開く */ }
  return { id: r.id, name: r.name, data, bcart_product_id: r.bcart_product_id, registered_at: r.registered_at, published_at: r.published_at, status: statusOf(r), updated_at: r.updated_at }
}
const COLS = 'id, name, data, bcart_product_id, registered_at, published_at, updated_at'

export async function listDrafts() {
  return (await d1All<DraftRow>(`SELECT ${COLS} FROM dp_product_drafts ORDER BY updated_at DESC LIMIT 100`)).map(toDraft)
    .map((d) => ({ id: d.id, name: d.name, status: d.status, maker: d.data.maker, sets: d.data.sets.length, image: d.data.image, bcart_product_id: d.bcart_product_id, updated_at: d.updated_at }))
}

export async function getDraft(id: number): Promise<ProductDraft> {
  const [r] = await d1All<DraftRow>(`SELECT ${COLS} FROM dp_product_drafts WHERE id = ?`, [id])
  if (!r) throw new DpError('登録中の商品が見つかりません', 404)
  return toDraft(r)
}

function cleanData(d: Partial<DraftData> | undefined, base: DraftData): DraftData {
  const sets = (d?.sets ?? base.sets).map((s, i): DraftSet => ({
    key: s.key || `s${Date.now()}_${i}`, name: (s.name ?? '').trim(), quantity: s.quantity == null ? null : Math.round(Number(s.quantity)) || null,
    maker_code: (s.maker_code ?? '').trim(), unit_price: s.unit_price == null || Number.isNaN(Number(s.unit_price)) ? null : Number(s.unit_price),
    tax_type_id: s.tax_type_id === 2 ? 2 : 1, bcart_set_id: base.sets.find((b) => b.key === s.key)?.bcart_set_id ?? null,   // BカートのIDは画面から書き換えさせない
  }))
  return {
    maker: (d?.maker ?? base.maker).trim(), category_id: d?.category_id === undefined ? base.category_id : d.category_id,
    size: d?.size ?? base.size, sozai: d?.sozai ?? base.sozai, heat: d?.heat ?? base.heat,
    image: (d?.image ?? base.image).trim(),
    sub_images: (d?.sub_images ?? base.sub_images).map((x) => ({ image: (x.image ?? '').trim(), caption: (x.caption ?? '').trim() })).filter((x) => x.image).slice(0, 8),
    sets,
  }
}

export async function createDraft(input: { name?: string; data?: Partial<DraftData> }, ctx: DpCtx) {
  const data = cleanData(input.data, emptyDraftData())
  const [r] = await d1All<{ id: number }>('INSERT INTO dp_product_drafts (name, data, created_by) VALUES (?, ?, ?) RETURNING id', [(input.name ?? '').trim(), JSON.stringify(data), ctx.memberId])
  await logEvent(ctx, 'product.draft', {}, { draft_id: r.id, name: input.name ?? '' })
  return getDraft(r.id)
}

export async function updateDraft(id: number, input: { name?: string; data?: Partial<DraftData> }) {
  const cur = await getDraft(id)
  const data = cleanData(input.data, cur.data)
  await d1All('UPDATE dp_product_drafts SET name = ?, data = ?, updated_at = ? WHERE id = ?', [(input.name ?? cur.name).trim(), JSON.stringify(data), nowIso(), id])
  return getDraft(id)
}

export async function deleteDraft(id: number, ctx: DpCtx) {
  const d = await getDraft(id)
  if (d.bcart_product_id) throw new DpError('Bカートに登録済みの商品は、ここからは削除できません。Bカートの管理画面で削除してください')
  await d1All('DELETE FROM dp_product_drafts WHERE id = ?', [id])
  await logEvent(ctx, 'product.draft_delete', {}, { draft_id: id, name: d.name })
  return { ok: true }
}

// =============================================================
// 確認 → Bカートに登録 → 公開
// =============================================================
const makerCode = (d: DraftData, s: DraftSet) => (s.maker_code ? `${d.maker}　${s.maker_code}` : '')

function productBody(d: ProductDraft, viewGroupFilter: string = VIEW_GROUP_FILTER) {
  const x = d.data
  return {
    name: d.name, category_id: x.category_id, catch_copy: '', size: br(x.size), sozai: br(x.sozai), caution: CAUTION,
    view_group_filter: viewGroupFilter, meta_title: d.name, meta_keywords: d.name, meta_description: d.name,
    image: x.image,
    sub_images: Object.fromEntries(x.sub_images.map((s, i) => [String(i + 1), { image: s.image, caption: s.caption }])),
    customs: [{ field_id: PRODUCT_MAKER_FIELD_ID, value: x.maker }, ...(x.heat.trim() ? [{ field_id: PRODUCT_HEAT_FIELD_ID, value: br(x.heat) }] : [])],
  }
}
function setBody(d: ProductDraft, s: DraftSet) {
  return {
    name: s.name, unit_price: s.unit_price, quantity: s.quantity, tax_type_id: s.tax_type_id,
    ...(s.maker_code ? { customs: [{ field_id: MAKER_FIELD_ID, value: makerCode(d.data, s) }] } : {}),
  }
}
const NEW_SET = { shipping_group_id: 1, shipping_size: 0, stock_flag: 1, stock_view_id: STOCK_VIEW_ID, set_flag: '表示', jodai_type: '非表示' }

export async function planDraft(id: number): Promise<ProductPlan> {
  const d = await getDraft(id)
  const x = d.data
  const problems: string[] = []
  const warnings: string[] = []
  if (!d.name) problems.push('商品名が入っていません')
  if (!x.maker) problems.push('メーカーが入っていません')
  else if (!(await makerNames()).includes(x.maker)) problems.push(`メーカー「${x.maker}」がメーカーの一覧にありません。メーカーの画面で追加してください`)
  const cat = x.category_id ? (await categories()).find((c) => c.id === x.category_id) : undefined
  if (!x.category_id) problems.push('カテゴリを選んでいません')
  else if (!cat) problems.push('選んだカテゴリがBカートに見つかりません。選び直してください')
  else if (DEDICATED_CATEGORY_IDS.includes(cat.id)) problems.push('専用ページ用のカテゴリには通常商品を登録できません')
  if (!x.image) problems.push('画像が入っていません（通常商品に画像がないと、専用商品にも画像が入りません）')
  if (!x.sets.length) problems.push('セットが1つもありません')
  x.sets.forEach((s, i) => {
    const label = s.name || `${i + 1}行目`
    if (!s.name) problems.push(`セット${i + 1}行目: 名前が入っていません`)
    if (!s.quantity || s.quantity < 1) problems.push(`${label}: 入数が入っていません`)
    if (s.unit_price == null || s.unit_price <= 0) problems.push(`${label}: 単価が入っていません`)
    else if (s.quantity) { const m = priceRuleMessage(s.unit_price, s.quantity, s.tax_type_id); if (m) problems.push(`${label}: ${m}`) }
    if (!s.maker_code) warnings.push(`${label}: 仕入先コードが入っていません`)
  })
  const names = x.sets.map((s) => norm(s.name)).filter(Boolean)
  if (new Set(names).size !== names.length) problems.push('同じ名前のセットがあります')
  if (!x.size.trim()) warnings.push('サイズが入っていません')
  if (!x.sozai.trim()) warnings.push('素材が入っていません')
  const duplicates = (await findDuplicates(d.name, x.sets.map((s) => s.maker_code))).filter((p) => p.product_id !== d.bcart_product_id)
  if (duplicates.length) warnings.push(`同じ名前か同じ仕入先コードの通常商品がすでにあります（${duplicates.map((p) => `${p.product_name} #${p.product_id}`).join('、')}）。二重登録でないか確かめてください`)
  const test = productTestMode()
  const token = createHash('sha256').update(JSON.stringify({ id, p: productBody(d), s: x.sets.map((s) => setBody(d, s)), test })).digest('hex').slice(0, 12)
  return {
    token, problems, warnings, test_mode: test, visible_customer_ids: test ? testIds() : [],
    product: { name: d.name, maker: x.maker, category: cat?.path ?? '', image: x.image, sub_images: x.sub_images.length, exists: !!d.bcart_product_id },
    sets: x.sets.filter((s) => s.quantity && s.unit_price != null).map((s) => {
      const c = checkPrice(s.unit_price!, s.quantity!, s.tax_type_id)
      return { name: s.name, quantity: s.quantity!, unit_price: s.unit_price!, pack_ex: c.pack_ex, pack_in: c.pack_in, maker_code: makerCode(x, s), tax: taxRateOf(s.tax_type_id), exists: !!s.bcart_set_id }
    }),
    duplicates,
  }
}

async function refreshCopy(productId: number) {
  try {
    const [p, sets] = await Promise.all([getProduct(productId), getSetsOfProduct(productId)])
    const now = nowIso()
    if (sets.length) await createAdminClient().from('dp_bcart_sets').upsert(sets.map((s) => setRow(s, p, now)))
  } catch (e) { console.warn('[dp] 商品の写しの更新に失敗', e) }
}

/** Bカートに非表示で作る（すでに作ってあれば、内容を合わせ、足りないセットだけ作る）。管理者だけ */
export async function registerDraft(id: number, token: string, ctx: DpCtx) {
  if (ctx.role !== 'admin') throw new DpError('Bカートへの登録は管理者のみ可能です', 403)
  const plan = await planDraft(id)
  if (plan.problems.length) throw new DpError(`登録できません: ${plan.problems[0]}`)
  if (plan.token !== token) throw new DpError('確認したあとに内容が変わりました。もう一度確認してから登録してください', 409)
  const d = await getDraft(id)
  const test = plan.test_mode
  let productId = d.bcart_product_id
  const failed: string[] = []

  // 試験中は、非会員・通常会員・すべての閲覧グループに見せず、決めた会員だけに見せる（公開しても一般と検索エンジンには出ない）
  const filter = test ? await hideFromAllFilter() : VIEW_GROUP_FILTER
  const only = test ? { visible_customer_id: plan.visible_customer_ids.join(',') } : {}
  if (!productId) {
    // 新しい商品は必ず非表示で作る
    const json = await bcart('POST', '/products', { products: [{ ...productBody(d, filter), flag: '非表示', ...only }] })
    productId = createdId(json, 'products', 'product')
    if (!productId) throw new DpError(`商品IDが返りませんでした: ${JSON.stringify(json).slice(0, 200)}`, 502)
    await d1All('UPDATE dp_product_drafts SET bcart_product_id = ?, registered_at = ?, updated_at = ? WHERE id = ?', [productId, nowIso(), nowIso(), id])
  } else {
    await bcart('PATCH', `/products/${productId}`, { ...productBody(d, filter), ...only })
  }

  const sets = d.data.sets
  for (const s of sets) {
    try {
      if (s.bcart_set_id) await bcart('PATCH', `/product_sets/${s.bcart_set_id}`, setBody(d, s))
      else {
        const json = await bcart('POST', '/product_sets', { product_sets: [{ product_id: productId, ...NEW_SET, ...setBody(d, s) }] })
        const setId = createdId(json, 'product_sets', 'product_set')
        if (!setId) throw new Error(`セットIDが返りませんでした: ${JSON.stringify(json).slice(0, 200)}`)
        s.bcart_set_id = setId
        // 1つ作るたびに覚える（途中で止まっても、やり直しで二重に作らない）
        await d1All('UPDATE dp_product_drafts SET data = ?, updated_at = ? WHERE id = ?', [JSON.stringify({ ...d.data, sets }), nowIso(), id])
      }
    } catch (e) { failed.push(`${s.name}: ${e instanceof Error ? e.message : String(e)}`) }
  }
  await refreshCopy(productId)
  await logEvent(ctx, failed.length ? 'product.register_partial' : 'product.register', {}, { draft_id: id, bcart_product_id: productId, name: d.name, sets: sets.length, failed, test })
  return {
    ok: !failed.length, bcart_product_id: productId, failed,
    message: failed.length ? `商品は作りましたが、セットの登録に失敗したものがあります（${failed.length}件）。もう一度「確認」からやり直してください` : `Bカートに非表示で登録しました（セット ${sets.length}件）`,
    draft: await getDraft(id),
  }
}

/** 公開する／非表示に戻す。管理者だけ */
export async function publishDraft(id: number, visible: boolean, ctx: DpCtx) {
  if (ctx.role !== 'admin') throw new DpError('公開は管理者のみ可能です', 403)
  const d = await getDraft(id)
  if (!d.bcart_product_id) throw new DpError('まだBカートに登録していません')
  if (d.data.sets.some((s) => !s.bcart_set_id)) throw new DpError('Bカートに登録できていないセットがあります。先に登録をやり直してください')
  const test = productTestMode()
  // 試験中に公開するときは、見せない設定を入れ直してから出す（前の作りで登録した商品は、公開すると一般にも見えてしまうため）
  let publicCheck: number | null = null
  const guard = test && visible ? { view_group_filter: await hideFromAllFilter(), visible_customer_id: testIds().join(',') } : {}
  await bcart('PATCH', `/products/${d.bcart_product_id}`, { ...guard, flag: visible ? '表示' : '非表示' })
  if (test && visible) {
    // 入れた設定が容器ナビに入っているかを読み直し、外からも実際に開いて確かめる。見える状態なら、すぐ非表示に戻す
    const now = await getProduct(d.bcart_product_id)
    const hiddenTo = new Set(String(now.view_group_filter ?? '').split(',').map((v) => v.trim()))
    const settingOk = String(guard.view_group_filter).split(',').every((v) => hiddenTo.has(v))
    publicCheck = await publicStatus(d.bcart_product_id)
    if (!settingOk || (publicCheck !== null && publicCheck < 400)) {
      await bcart('PATCH', `/products/${d.bcart_product_id}`, { flag: '非表示' })
      await logEvent(ctx, 'product.publish_blocked', {}, { draft_id: id, bcart_product_id: d.bcart_product_id, name: d.name, setting_ok: settingOk, public_status: publicCheck })
      throw new DpError('ログインしていない人にも見える状態だったので、非表示に戻しました。試験中の商品は、試験用の会員にだけ見せます')
    }
  }
  await d1All('UPDATE dp_product_drafts SET published_at = ?, updated_at = ? WHERE id = ?', [visible ? nowIso() : null, nowIso(), id])
  await refreshCopy(d.bcart_product_id)
  await logEvent(ctx, visible ? 'product.publish' : 'product.unpublish', {}, { draft_id: id, bcart_product_id: d.bcart_product_id, name: d.name, test })
  return { ok: true, page_url: `https://youki-navi.com/product.php?id=${d.bcart_product_id}`, public_status: publicCheck, draft: await getDraft(id) }
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const IMAGE_MAX = 5 * 1024 * 1024

/** 外の画像を取りに行ってよい宛先か（社内・自分自身・IP直指定には取りに行かない） */
function safeImageUrl(raw: string): URL {
  let u: URL
  try { u = new URL(raw) } catch { throw new DpError('画像のURLが正しくありません') }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const bad = u.protocol !== 'https:' || !!u.username || !!u.password || (u.port !== '' && u.port !== '443')
    || !host.includes('.') || host.includes(':') || /^[\d.]+$/.test(host) || /^0x/i.test(host)
    || /(^|\.)(localhost|local|internal|lan|home|corp|test|invalid|example)$/.test(host)
    || /\.(workers\.dev|svc|cluster)$/.test(host)
  if (bad) throw new DpError('この画像のURLは使えません。公開されている https:// の画像のURLを渡してください')
  return u
}

/** 社内・自分自身向けのアドレスか（IPv4 / IPv6） */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase()
  const mapped = v.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/)   // IPv4 を包んだ書き方（::ffff:a.b.c.d / ::a.b.c.d）
  const v4 = mapped ? mapped[1] : /^\d+\.\d+\.\d+\.\d+$/.test(v) ? v : null
  if (v4) {
    const [a, b] = v4.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
  }
  if (!v.includes(':')) return true   // アドレスとして読めないものは通さない
  return v === '::' || v === '::1' || v.startsWith('::ffff:') || /^f[cd]/.test(v) || /^fe[89ab]/.test(v) || v.startsWith('ff') || v.startsWith('64:ff9b:') || v.startsWith('2002:')
  // 接続先の固定はしていない：Cloudflare Workers の fetch は接続先を指定できず、社内向けのアドレスにも届かないため
}

/** 名前を引いて、行き先が1つでも社内向けなら断る（引けないときも断る） */
async function assertPublicHost(host: string) {
  const ips: string[] = []
  for (const type of ['A', 'AAAA']) {
    const res = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { Accept: 'application/dns-json' }, signal: AbortSignal.timeout(8000) }).catch(() => null)
    if (!res?.ok) throw new DpError('画像の宛先を確かめられませんでした。少し待ってからやり直してください')
    const json = (await res.json().catch(() => ({}))) as { Answer?: Array<{ type: number; data: string }> }
    for (const a of json.Answer ?? []) if (a.type === 1 || a.type === 28) ips.push(a.data)
  }
  if (!ips.length || ips.some(isPrivateAddress)) throw new DpError('この画像のURLは使えません。公開されている https:// の画像のURLを渡してください')
}

/** AIから渡された画像URLを、業務ポータル側の置き場に入れる（すでに置き場のURLならそのまま） */
export async function importImage(url: string): Promise<string> {
  const raw = url.trim()
  const base = (process.env.R2_PUBLIC_URL ?? '').replace(/\/$/, '')
  if (base && raw.startsWith(`${base}/`)) return raw
  // 転送は自動で追わず、1つずつ宛先を確かめる（3回まで）
  let u = safeImageUrl(raw)
  let res: Response | null = null
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicHost(u.hostname)
    res = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { Accept: 'image/*' } })
    if (res.status < 300 || res.status >= 400) break
    const loc = res.headers.get('location')
    if (!loc || hop === 3) throw new DpError('画像を取得できませんでした（転送が多すぎます）')
    u = safeImageUrl(new URL(loc, u).toString())
  }
  if (!res || !res.ok) throw new DpError(`画像を取得できませんでした（${res?.status ?? '応答なし'}）`)
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (!IMAGE_TYPES.includes(type)) throw new DpError('画像は JPEG・PNG・WebP・GIF のどれかにしてください')
  if (Number(res.headers.get('content-length') ?? 0) > IMAGE_MAX) throw new DpError('画像は5MBまでです')
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > IMAGE_MAX) throw new DpError('画像は5MBまでです')
  const name = u.pathname.split('/').pop() || 'image'
  return (await uploadToS3(buf, name, type, 'product')).s3Url
}

/** AI向け：カテゴリを言葉で探す */
export async function searchCategories(q: string) {
  const ws = q.normalize('NFKC').toLowerCase().split(/\s+/).filter(Boolean)
  const { categories: cats, makers } = await productOptions()
  return { categories: cats.filter((c) => { const p = c.path.normalize('NFKC').toLowerCase(); return ws.every((w) => p.includes(w)) }).slice(0, 30), makers }
}
