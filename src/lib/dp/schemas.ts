import { z } from 'zod'

const id = z.number().int().positive()
const ids = z.array(id).max(500)
export const priceInput = z.record(z.string(), z.number().nonnegative().nullable())
  .describe('価格グループID または 価格グループ名（「標準」など）→ 単価（円、税抜）。null でその価格グループの価格を消す')
const freight = z.enum(['included', 'separate'])
const kind = z.enum(['page', 'order_page'])
/** 商品画像のパス。Bカートにある画像だけ（HTMLに入れるので記号は通さない） */
const note = z.string().trim().max(200, '注意書きは200文字までです').regex(/^[^\r\n]*$/, '注意書きは1行で入れてください')
  .describe('専用商品の注意書き（1行）。容器ナビの、その商品の画像の上に出る。空文字で消す')
const imagePath = z.string().trim().max(500).regex(/^(?:\/|https:\/\/)[^"'<>\s]+$/, '画像は / で始まるBカートのパスか、業務ポータルに上げた画像のURLを入れてください')

export const createCompanySchema = z.object({
  name: z.string().trim().min(1, 'ページグループ名を入れてください').max(200),
  note: z.string().max(2000).nullish(),
  customer_ids: ids.optional(),
  hq_customer_ids: ids.optional(),
})
export const updateCompanySchema = z.object({ name: z.string().trim().min(1).max(200).optional(), note: z.string().max(2000).nullish() })

export const companyActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_stores'), customer_ids: ids.min(1), hq_customer_ids: ids.optional(), price_list_id: id.nullish() }),
  z.object({ action: z.literal('update_store'), customer_id: id, role: z.enum(['hq', 'store']).optional(), price_list_id: id.nullable().optional() }),
  z.object({ action: z.literal('remove_store'), customer_id: id }),
  z.object({ action: z.literal('create_price_list'), name: z.string().trim().min(1).max(50) }),
  z.object({ action: z.literal('rename_price_list'), price_list_id: id, name: z.string().trim().min(1).max(50) }),
  z.object({ action: z.literal('delete_price_list'), price_list_id: id }),
  z.object({ action: z.literal('create_sheet'), name: z.string().trim().max(200).optional(), kind: kind.optional(), customer_ids: ids.optional() }),
])

export const updateSheetSchema = z.object({ name: z.string().trim().min(1).max(200).optional(), kind: kind.optional(), customer_ids: ids.optional() })

export const addLineItem = z.object({
  source_set_id: id.describe('元にする通常ページの商品セットID（pages_search_products の id）'),
  name: z.string().trim().max(255).optional().describe('セット名を変えるとき。省略時は元のセット名'),
  prices: priceInput.optional(),
  freight: freight.optional().describe('included=送料込み / separate=送料別（スタッフが運賃行を追加する）。省略時はセット名から推定'),
  freight_maker: z.string().max(100).nullish(),
  note: note.optional(),
  image: imagePath.nullable().optional().describe('商品画像のパス（/uploads/images/…）。省略時は同じ商品の画像を自動で付ける。null で画像なし'),
})

export const sheetActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_lines'), items: z.array(addLineItem).min(1).max(100) }),
  z.object({
    action: z.literal('update_line'), line_id: id, name: z.string().trim().min(1).max(255).optional(), quantity: z.number().int().positive().optional(),
    freight: freight.optional(), freight_maker: z.string().max(100).nullish(), sort: z.number().int().optional(), restore: z.boolean().optional(),
    image: imagePath.nullable().optional(), note: note.optional(), description: z.string().max(20000).optional(),
  }),
  z.object({ action: z.literal('remove_line'), line_id: id }),
  z.object({ action: z.literal('set_prices'), entries: z.array(z.object({ line_id: id, prices: priceInput })).min(1).max(300) }),
  z.object({ action: z.literal('set_hidden'), hidden: z.boolean() }),
  z.object({ action: z.literal('refresh') }),
  z.object({ action: z.literal('fix_old_images') }),
  z.object({ action: z.literal('move'), company_id: id }),
  z.object({ action: z.literal('copy'), name: z.string().trim().max(200).optional(), customer_ids: ids.optional() }),
])

export const applySchema = z.object({ token: z.string().min(6) })

// ---- 通常商品の登録 ----
const draftSet = z.object({
  key: z.string().max(60).default(''), name: z.string().max(200).default(''), quantity: z.number().int().positive().max(1_000_000).nullable().default(null),
  maker_code: z.string().max(100).default(''), unit_price: z.number().nonnegative().max(10_000_000).nullable().default(null),
  tax_type_id: z.union([z.literal(1), z.literal(2)]).default(1),
})
export const productDraftSchema = z.object({
  name: z.string().trim().max(200).optional(),
  data: z.object({
    maker: z.string().max(100), category_id: z.number().int().positive().nullable(),
    size: z.string().max(2000), sozai: z.string().max(2000), heat: z.string().max(2000),
    image: z.string().max(1000), sub_images: z.array(z.object({ image: z.string().max(1000), caption: z.string().max(200).default('') })).max(8),
    sets: z.array(draftSet).max(60),
  }).partial().optional(),
})
export const productDraftActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('preview') }),
  z.object({ action: z.literal('register'), token: z.string().min(1) }),
  z.object({ action: z.literal('publish'), visible: z.boolean() }),
])
