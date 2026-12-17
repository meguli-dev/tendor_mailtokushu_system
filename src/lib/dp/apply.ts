/**
 * 専用ページ → Bカートへの反映
 *
 *   buildPlan : 中間DBの専用ページと「今のBカート」（APIで直接読む）を比べ、やること（ops）と要約を返す。書き込まない
 *   applyPlan : buildPlan をやり直し、確認番号（token）が一致したときだけ書き込む
 *               → AIは「確認 → 人がOK → 同じ番号で反映」の2段階になる。途中で内容が変わったら番号が変わり止まる
 *
 * Bカートへの出し方
 *   専用ページ → 商品（カテゴリ 262/1326、表示先 = 社内会員 + 見せる店舗）
 *   行     → セット。単価 = 標準の価格グループ。標準と違う価格グループの店舗だけ会員特別価格
 *   外した行 → セットを非表示（APIで削除はできない）
 *   会員特別価格は「送った内容で丸ごと置き換わる」ため、このページグループの店舗以外の特別価格は今の値のまま送り直す
 *
 * 安全装置
 *   DP_NEW_PAGE_CUSTOMER_IDS（既定 10000,10001）: 新しく作るページに追加する社内確認用の会員
 *   DP_APPLY_ALLOWED_CUSTOMER_IDS（既定 12737）: 見せる店舗がこの中にない専用ページは反映しない。'*' で全会員
 *   反映できるのは管理者（sfa_members.role = admin）だけ
 */
import { createHash } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase/admin'
import { bcart, BcartError, createdId, getProduct, getSetsOfProduct, MAKER_FIELD_ID, STOCK_VIEW_ID, type BcartProduct, type BcartSet, type BcartSpecialPrice } from './bcart'
import { NEW_PAGE_DEFAULTS, SHEET_KINDS } from './constants'
import { imagesIn, noteIn } from './images'
import { loadScope } from './scope'
import { DpError, type DpCtx } from './errors'
import { getSheet, logEvent, type SheetDetail, type SheetLine } from './service'
import { mirrorProduct } from './sync'

const idList = (s: string | null | undefined) => (s || '').split(',').map((x) => Number(x.trim())).filter((n) => Number.isInteger(n) && n > 0)
/** 新しく作るページに必ず追加する会員（社内確認用）。既存ページの表示先は今のまま残す */
const newPageIds = () => idList(process.env.DP_NEW_PAGE_CUSTOMER_IDS ?? '10000,10001')
export async function allowedIds(): Promise<'*' | Set<number>> {
  const v = (process.env.DP_APPLY_ALLOWED_CUSTOMER_IDS ?? '12737').trim()
  if (v === '*') return '*'
  // ステージングでは、画面から追加したテスト用の会員にも反映できる
  return new Set([...idList(v), ...((await loadScope()) ?? [])])
}

type SpecialMap = Record<string, BcartSpecialPrice>

export type PlanOp =
  | { op: 'create_product'; body: Record<string, unknown> }
  | { op: 'update_product'; product_id: number; body: Record<string, unknown>; changes: string[] }
  | { op: 'create_set'; line_id: number; body: Record<string, unknown>; replaces?: number }
  | { op: 'update_set'; line_id: number; set_id: number; body: Record<string, unknown>; changes: string[] }
  | { op: 'hide_set'; line_id: number; set_id: number; name: string }

export interface Plan {
  sheet_id: number
  token: string
  blocked: string | null           // 反映できない理由（あれば）
  ops: PlanOp[]
  summary: string[]                // 人が読む要約
  store_prices: Array<{ customer_id: number; name: string; price_list: string; lines: Array<{ name: string; unit_price: number; special: boolean }> }>
  warnings: string[]
  unmanaged_sets: Array<{ id: number; name: string; set_flag: string }>   // Bカートにあるが専用ページに無いセット（触らない）
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const sameNum = (a: unknown, b: unknown) => Math.abs(Number(a) - Number(b)) < 0.0001

function sameSpecial(a: SpecialMap | null | undefined, b: SpecialMap): boolean {
  const ka = Object.keys(a ?? {}).sort(), kb = Object.keys(b).sort()
  if (ka.join() !== kb.join()) return false
  return ka.every((k) => sameNum(a![k].unit_price, b[k].unit_price))
}

/** 行ごとの、Bカートに出す単価と特別価格（このページグループの店舗分） */
function linePricing(sheet: SheetDetail, line: SheetLine) {
  const def = sheet.price_lists.find((p) => p.is_default)!
  const base = line.prices[String(def.id)]
  const special: SpecialMap = {}
  const perStore: Array<{ customer_id: number; unit_price: number; special: boolean }> = []
  for (const cid of sheet.visible_customer_ids) {
    const store = sheet.stores.find((s) => s.customer_id === cid)
    const pl = store?.price_list_id && store.price_list_id !== def.id ? store.price_list_id : null
    const p = pl != null ? line.prices[String(pl)] : undefined
    const price = p ?? base
    const isSpecial = p != null && base != null && !sameNum(p, base)
    if (isSpecial) special[String(cid)] = { unit_price: p }
    perStore.push({ customer_id: cid, unit_price: price, special: isSpecial })
  }
  return { base, special, perStore }
}

export const buildPlan = async (sheetId: number): Promise<Plan> => (await planWithLive(sheetId)).plan

/** 差分と、そのとき読んだBカートの今の中身 */
async function planWithLive(sheetId: number): Promise<{ plan: Plan; product: BcartProduct | null; liveSets: BcartSet[] }> {
  const sheet = await getSheet(sheetId)
  const ops: PlanOp[] = []
  const summary: string[] = []
  const warnings: string[] = []
  const companyIds = new Set(sheet.stores.map((s) => s.customer_id))
  const active = sheet.lines.filter((l) => !l.removed_at)

  // ---- 反映できるか ----
  let blocked: string | null = null
  const allow = await allowedIds()
  if (!sheet.visible_customer_ids.length) blocked = '見せる店舗が選ばれていません'
  else if (!active.length && !sheet.bcart_product_id) blocked = '商品が1つもありません'
  else if (allow !== '*') {
    const ng = sheet.visible_customer_ids.filter((c) => !allow.has(c))
    if (ng.length) blocked = `試験期間中のため、反映できるのは会員 ${[...allow].join(', ')} にだけ見せる専用ページです（対象外: ${ng.join(', ')}）`
  }
  const noBase = active.filter((l) => l.prices[String(sheet.price_lists.find((p) => p.is_default)!.id)] == null)
  if (noBase.length) blocked = blocked ?? `標準の価格が入っていない商品があります: ${noBase.map((l) => l.name).join('、')}`

  // ---- 今のBカート ----
  let product: BcartProduct | null = null
  let liveSets: BcartSet[] = []
  if (sheet.bcart_product_id) {
    try {
      product = await getProduct(sheet.bcart_product_id)
      liveSets = await getSetsOfProduct(sheet.bcart_product_id)
    } catch (e) {
      if (e instanceof BcartError && e.status === 404) warnings.push(`Bカートの商品 ${sheet.bcart_product_id} が見つかりません。新しく作り直します`)
      else throw e
    }
  }
  const liveById = new Map(liveSets.map((s) => [s.id, s]))
  // Bカートで見つからないセットを作り直すときに説明欄を引き継ぐため、写しの説明欄を読んでおく
  const lostIds = active.filter((l) => l.bcart_set_id && !liveById.has(l.bcart_set_id) && l.description == null).map((l) => l.bcart_set_id!)
  const copyDesc = new Map<number, string>()
  if (lostIds.length) {
    const { data } = await createAdminClient().from('dp_bcart_sets').select('id, description').in('id', lostIds)
    for (const r of data ?? []) if (r.description) copyDesc.set(r.id, r.description)
  }

  // ---- 商品（ページ） ----
  const kind = SHEET_KINDS[sheet.kind]
  const keepOthers = idList(product?.visible_customer_id).filter((c) => !companyIds.has(c))   // 手で追加された会員は残す
  // 社内確認用の会員は新しく作るページにだけ追加する（既存ページは今の表示先を残す）
  const visible = [...new Set([...(product ? [] : newPageIds()), ...keepOthers, ...sheet.visible_customer_ids])].sort((a, b) => a - b).join(',')
  const wantFlag = sheet.hidden ? '非表示' : '表示'
  if (!product) {
    ops.push({ op: 'create_product', body: { name: sheet.name, category_id: kind.categoryId, visible_customer_id: visible, ...NEW_PAGE_DEFAULTS, flag: wantFlag } })
    summary.push(`Bカートに${kind.label}「${sheet.name}」を新しく作ります（見せる店舗 ${sheet.visible_customer_ids.length}）`)
  } else {
    const body: Record<string, unknown> = {}
    const changes: string[] = []
    if (product.name !== sheet.name) { body.name = sheet.name; changes.push(`名前「${product.name}」→「${sheet.name}」`) }
    if (product.category_id !== kind.categoryId) { body.category_id = kind.categoryId; changes.push(`種類 → ${kind.label}`) }
    const before = [...new Set(idList(product.visible_customer_id))].sort((a, b) => a - b).join(',')   // 重複は無視して比べる
    if (before !== visible) {
      body.visible_customer_id = visible
      const b = new Set(idList(before)), a = new Set(idList(visible))
      const add = [...a].filter((x) => !b.has(x)), del = [...b].filter((x) => !a.has(x))
      changes.push(`見せる会員 ${add.length ? `追加 ${add.join(',')}` : ''}${add.length && del.length ? ' / ' : ''}${del.length ? `外す ${del.join(',')}` : ''}`)
    }
    if (product.flag !== wantFlag) { body.flag = wantFlag; changes.push(sheet.hidden ? 'ページを非表示にする' : 'ページを表示に戻す') }
    if (changes.length) {
      ops.push({ op: 'update_product', product_id: product.id, body, changes })
      summary.push(`ページ「${sheet.name}」: ${changes.join('、')}`)
    }
  }

  // ---- セット ----
  for (const line of active) {
    const { base, special } = linePricing(sheet, line)
    if (base == null) continue
    const live = line.bcart_set_id ? liveById.get(line.bcart_set_id) : undefined
    // このページグループの店舗以外の特別価格は今のまま残す（置き換わる仕様のため）
    const fullSpecial: SpecialMap = { ...special }
    for (const [cid, v] of Object.entries(live?.special_price ?? {})) {
      if (!companyIds.has(Number(cid))) fullSpecial[cid] = v.volume_discount ? { unit_price: v.unit_price, volume_discount: v.volume_discount } : { unit_price: v.unit_price }
    }
    const nSpecial = Object.keys(special).length
    if (!live) {
      // 説明欄（商品画像）。作り直すときに中間DBで扱っていなければ、元のセットの写しから引き継ぐ
      const desc = line.description ?? (line.bcart_set_id ? copyDesc.get(line.bcart_set_id) ?? null : null)
      const body: Record<string, unknown> = {
        name: line.name, unit_price: base, quantity: line.quantity, ...(line.unit ? { unit: line.unit } : {}),
        special_price: fullSpecial, shipping_group_id: line.shipping_group_id, shipping_size: line.shipping_size,
        tax_type_id: line.tax_type_id, stock_flag: 1, stock_view_id: STOCK_VIEW_ID, set_flag: '表示', jodai_type: '非表示',
        ...(desc ? { description: desc } : {}),
        ...(line.maker_code ? { customs: [{ field_id: MAKER_FIELD_ID, value: line.maker_code }] } : {}),
      }
      ops.push({ op: 'create_set', line_id: line.id, body, ...(line.bcart_set_id ? { replaces: line.bcart_set_id } : {}) })
      if (line.bcart_set_id) warnings.push(`「${line.name}」のセット ${line.bcart_set_id} がBカートに見つからないため、作り直します`)
      summary.push(`追加: ${line.name}　${yen(base)}${nSpecial ? `（店舗別価格 ${nSpecial}店）` : ''}${imagesIn(desc).length ? '（画像あり）' : '（画像なし）'}`)
      continue
    }
    const body: Record<string, unknown> = {}
    const changes: string[] = []
    if (live.name !== line.name) { body.name = line.name; changes.push(`名前「${live.name}」→「${line.name}」`) }
    if (!sameNum(live.unit_price, base)) { body.unit_price = base; changes.push(`単価 ${yen(Number(live.unit_price))} → ${yen(base)}`) }
    if ((live.quantity ?? 1) !== line.quantity) { body.quantity = line.quantity; changes.push(`入数 ${live.quantity ?? '-'} → ${line.quantity}`) }
    if (live.set_flag !== '表示') { body.set_flag = '表示'; changes.push('表示に戻す') }
    if (line.description != null && line.description !== (live.description ?? '')) {
      body.description = line.description
      const before = imagesIn(live.description).length, after = imagesIn(line.description).length
      const n0 = noteIn(live.description), n1 = noteIn(line.description)
      if (n0 !== n1) changes.push(n1 ? `注意書き「${n1}」` : '注意書きを消す')
      const same = imagesIn(live.description).join() === imagesIn(line.description).join()
      if (n0 === n1 || !same) changes.push(before === after ? (after ? '画像・説明を変更' : '説明を変更') : after ? (before ? '画像を変更' : '画像を付ける') : '画像を外す')
    }
    if (!sameSpecial(live.special_price, fullSpecial)) {
      body.special_price = fullSpecial
      changes.push(`店舗別価格 ${Object.keys(live.special_price ?? {}).filter((c) => companyIds.has(Number(c))).length}店 → ${nSpecial}店`)
    }
    if (changes.length) {
      ops.push({ op: 'update_set', line_id: line.id, set_id: live.id, body, changes })
      summary.push(`変更: ${line.name}　${changes.join('、')}`)
    }
  }
  for (const line of sheet.lines.filter((l) => l.removed_at && l.bcart_set_id)) {
    const live = liveById.get(line.bcart_set_id!)
    if (live && live.set_flag !== '非表示') {
      ops.push({ op: 'hide_set', line_id: line.id, set_id: live.id, name: line.name })
      summary.push(`外す: ${line.name}（Bカートでは非表示にします）`)
    }
  }

  const managed = new Set(sheet.lines.map((l) => l.bcart_set_id).filter(Boolean))
  const unmanaged_sets = liveSets.filter((s) => !managed.has(s.id)).map((s) => ({ id: s.id, name: s.name, set_flag: s.set_flag }))
  if (unmanaged_sets.some((s) => s.set_flag === '表示')) warnings.push(`この専用ページで管理していないセットが ${unmanaged_sets.filter((s) => s.set_flag === '表示').length} 件、Bカートで表示中です（触りません）`)

  // ---- 店舗ごとの見え方 ----
  const def = sheet.price_lists.find((p) => p.is_default)!
  const store_prices = sheet.visible_customer_ids.map((cid) => {
    const st = sheet.stores.find((s) => s.customer_id === cid)
    const pl = sheet.price_lists.find((p) => p.id === st?.price_list_id) ?? def
    return {
      customer_id: cid, name: [st?.comp_name, st?.department].filter(Boolean).join(' ') || `#${cid}`, price_list: pl.name,
      lines: active.map((l) => {
        const ps = linePricing(sheet, l).perStore.find((x) => x.customer_id === cid)!
        return { name: l.name, unit_price: ps.unit_price, special: ps.special }
      }),
    }
  })

  // 中間DBでは何も変えていない（反映済み）のに差分がある = Bカートの管理画面で直接直された
  if (ops.length && sheet.status === 'applied') {
    warnings.unshift('中間DBでは変更していないのに違いがあります。Bカートの管理画面で直接直された可能性があります。このまま反映すると、その変更を上書きします。Bカートの内容を残すなら「Bカートの今の内容で取り込み直す」を使ってください')
  }
  if (!ops.length && !blocked) summary.push('Bカートと同じです。反映することはありません')
  const token = createHash('sha256').update(JSON.stringify({ sheetId, ops })).digest('hex').slice(0, 12)
  return { plan: { sheet_id: sheetId, token, blocked, ops, summary, store_prices, warnings, unmanaged_sets }, product, liveSets }
}

export async function applyPlan(sheetId: number, token: string, ctx: DpCtx) {
  if (ctx.role !== 'admin') throw new DpError('Bカートへの反映は管理者のみできます', 403)
  const { plan, product, liveSets } = await planWithLive(sheetId)
  if (plan.blocked) throw new DpError(plan.blocked, 403)
  if (plan.token !== token) throw new DpError('確認したあとに内容が変わりました。もう一度確認してから反映してください', 409)
  if (!plan.ops.length) return { ok: true, plan, results: [], message: 'Bカートと同じです。反映することはありませんでした' }

  const db = createAdminClient()
  const sheet = (await db.from('dp_sheets').select('id, company_id, bcart_product_id').eq('id', sheetId).single()).data!
  let productId: number | null = sheet.bcart_product_id
  // 反映の前に、いまの価格を履歴に残す（Bカートの管理画面で直されていた分を、この反映の人の変更にしないため）
  if (product) await mirrorProduct(product, liveSets, { via: 'bcart' }).catch((e) => console.warn('[dp] 反映前の写しの更新に失敗', e))
  const results: Array<{ op: string; line_id?: number; ok: boolean; id?: number; error?: string }> = []

  for (const op of plan.ops) {
    try {
      if (op.op === 'create_product') {
        const json = await bcart('POST', '/products', { products: [op.body] })
        productId = createdId(json, 'products', 'product')
        if (!productId) throw new Error(`商品IDが返りませんでした: ${JSON.stringify(json).slice(0, 200)}`)
        await db.from('dp_sheets').update({ bcart_product_id: productId }).eq('id', sheetId)
        results.push({ op: op.op, ok: true, id: productId })
      } else if (op.op === 'update_product') {
        await bcart('PATCH', `/products/${op.product_id}`, op.body)
        results.push({ op: op.op, ok: true, id: op.product_id })
      } else if (op.op === 'create_set') {
        if (!productId) throw new Error('ページが作られていないため、セットを作れません')
        const json = await bcart('POST', '/product_sets', { product_sets: [{ product_id: productId, ...op.body }] })
        const setId = createdId(json, 'product_sets', 'product_set')
        if (!setId) throw new Error(`セットIDが返りませんでした: ${JSON.stringify(json).slice(0, 200)}`)
        await db.from('dp_sheet_lines').update({ bcart_set_id: setId }).eq('id', op.line_id)
        results.push({ op: op.op, line_id: op.line_id, ok: true, id: setId })
      } else if (op.op === 'update_set') {
        await bcart('PATCH', `/product_sets/${op.set_id}`, op.body)
        results.push({ op: op.op, line_id: op.line_id, ok: true, id: op.set_id })
      } else if (op.op === 'hide_set') {
        await bcart('PATCH', `/product_sets/${op.set_id}`, { set_flag: '非表示' })
        results.push({ op: op.op, line_id: op.line_id, ok: true, id: op.set_id })
      }
    } catch (e) {
      results.push({ op: op.op, line_id: 'line_id' in op ? op.line_id : undefined, ok: false, error: e instanceof Error ? e.message : String(e) })
      if (op.op === 'create_product') break   // ページが無ければ以降は進めない
    }
  }

  const failed = results.filter((r) => !r.ok)
  const status = failed.length === 0 ? 'ok' : failed.length === results.length ? 'error' : 'partial'
  await db.from('dp_apply_runs').insert({ sheet_id: sheetId, member_id: ctx.memberId, via: ctx.via, plan, results, status })
  if (status === 'ok') {
    const now = new Date().toISOString()
    await db.from('dp_sheets').update({ last_applied_at: now, updated_at: now }).eq('id', sheetId)
  }
  await logEvent(ctx, status === 'ok' ? 'apply.ok' : `apply.${status}`, { company_id: sheet.company_id, sheet_id: sheetId },
    { bcart_product_id: productId, summary: plan.summary, failed })

  // 検索用の写しと価格の履歴も更新（失敗しても反映結果には影響させない）
  if (productId) {
    try {
      const [p, sets] = await Promise.all([getProduct(productId), getSetsOfProduct(productId)])
      await mirrorProduct(p, sets, { via: ctx.via, memberId: ctx.memberId })
    } catch (e) { console.warn('[dp] 写しの更新に失敗', e) }
  }

  return {
    ok: status === 'ok', status, bcart_product_id: productId, results,
    message: status === 'ok' ? `Bカートに反映しました（${results.length}件）` : `一部失敗しました（失敗 ${failed.length}件）。内容を確認して、もう一度「確認」からやり直してください`,
    page_url: productId ? `https://youki-navi.com/product.php?id=${productId}` : null,
  }
}
