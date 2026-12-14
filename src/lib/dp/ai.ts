/** AI（MCP・GPT）向けに返す形を小さくまとめる。IDと名前と数字だけにして、読み違いを減らす */
import { FREIGHT_LABEL, SHEET_KINDS } from './constants'
import { imagesIn } from './images'
import { DpError } from './errors'
import { getCompany, type SheetDetail } from './service'

const STATUS_LABEL = { draft: '下書き（未反映）', applied: '反映済み', changed: '反映後に変更あり（未反映）' } as const

export function sheetForAi(s: SheetDetail) {
  const def = s.price_lists.find((p) => p.is_default)!
  return {
    sheet_id: s.id,
    name: s.name,
    kind: SHEET_KINDS[s.kind].label,
    status: STATUS_LABEL[s.status],
    bcart_product_id: s.bcart_product_id,
    company: s.company,
    price_lists: s.price_lists.map((p) => ({ id: p.id, name: p.name, default: p.is_default })),
    visible_stores: s.visible_customer_ids.map((cid) => {
      const st = s.stores.find((x) => x.customer_id === cid)
      return { customer_id: cid, name: [st?.comp_name, st?.department].filter(Boolean).join(' '), price_list: s.price_lists.find((p) => p.id === st?.price_list_id)?.name ?? def.name }
    }),
    other_company_stores: s.stores.filter((st) => !s.visible_customer_ids.includes(st.customer_id)).map((st) => ({ customer_id: st.customer_id, name: st.comp_name })),
    lines: s.lines.filter((l) => !l.removed_at).map((l) => ({
      line_id: l.id, name: l.name, quantity: l.quantity, freight: FREIGHT_LABEL[l.freight], freight_maker: l.freight_maker,
      prices: Object.fromEntries(s.price_lists.filter((p) => l.prices[String(p.id)] != null).map((p) => [p.name, l.prices[String(p.id)]])),
      image: imagesIn(l.description)[0] ?? null,
      in_bcart: !!l.bcart_set_id,
    })),
    removed_lines: s.lines.filter((l) => l.removed_at).map((l) => ({ line_id: l.id, name: l.name })),
    next: s.status === 'applied' ? 'Bカートと同じ状態です' : '内容を確かめたら pages_apply（確認番号なし）で差分を出し、人に見せてOKをもらってください',
  }
}

export async function companyForAi(id: number) {
  const c = await getCompany(id)
  return {
    company_id: c.id, name: c.name, note: c.note,
    price_lists: c.price_lists.map((p) => ({ id: p.id, name: p.name, default: p.is_default })),
    stores: c.stores.map((s) => ({
      customer_id: s.customer_id, name: [s.comp_name, s.department].filter(Boolean).join(' '), pref: s.pref,
      role: s.role === 'hq' ? '本部' : '店舗', price_list: c.price_lists.find((p) => p.id === s.price_list_id)?.name ?? '標準',
    })),
    sheets: c.sheets.map((s) => ({ sheet_id: s.id, name: s.name, kind: SHEET_KINDS[s.kind].label, status: STATUS_LABEL[s.status], lines: s.line_count, stores: s.store_count, bcart_product_id: s.bcart_product_id })),
  }
}

/** 価格グループの指定（ID・名前・「標準」）→ ID。null は標準 */
export async function resolvePriceListRef(companyId: number, ref: string | number | null | undefined): Promise<number | null | undefined> {
  if (ref === undefined) return undefined
  if (ref === null || ref === '標準' || ref === 'default') return null
  const c = await getCompany(companyId)
  const pl = c.price_lists.find((p) => String(p.id) === String(ref) || p.name === ref)
  if (!pl) throw new DpError(`価格グループ「${ref}」が見つかりません（${c.price_lists.map((p) => p.name).join('・')}）`)
  return pl.is_default ? null : pl.id
}
