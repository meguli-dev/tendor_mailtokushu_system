/**
 * GPTs Actions 用の操作一覧（専用ページ）
 *   GPTは共有キー（YOUKINAVI_GPT_KEY）で誰が使ったか区別できないため、下書きと差分の確認まで。反映はしない
 *   操作者は DP_GPT_MEMBER（既定 SFA_MCP_DEFAULT_MEMBER → meguli）として履歴に残す
 *   入力の定義（zod）から OpenAPI を作るので、ここを直せば GPT 側の定義も揃う
 */
import { z } from 'zod'
import { createAdminClient } from '@/lib/supabase/admin'
import { companyForAi, resolvePriceListRef, sheetForAi } from './ai'
import { buildPlan } from './apply'
import { DpError, type DpCtx } from './errors'
import { addLineItem, priceInput } from './schemas'
import {
  addLines, addStores, createCompany, createPriceList, createSheet, getSheet, listCompanies, removeLine,
  searchCatalog, searchCustomers, setPrices, updateSheet, updateStore,
} from './service'

const int = z.number().int()
const plRef = z.union([z.string(), z.number()])

interface Op<S extends z.ZodType> { summary: string; description: string; input: S; run: (a: z.infer<S>, ctx: DpCtx) => Promise<unknown>; write?: boolean }
const op = <S extends z.ZodType>(o: Op<S>) => o

export const GPT_OPS = {
  find: op({
    summary: 'ページグループと専用ページを探す', description: 'ページグループ名で中間DBのページグループと、その専用ページを探す。最初にこれを使う。',
    input: z.object({ q: z.string().optional().describe('ページグループ名の一部') }),
    run: async ({ q }) => (await listCompanies(q)).map((c) => ({ company_id: c.id, name: c.name, stores: c.store_count, sheets: c.sheets.map((s) => ({ sheet_id: s.id, name: s.name, status: s.status })) })),
  }),
  search_customers: op({
    summary: 'Bカートの会員（店舗）を探す', description: '店舗名・企業名・電話番号・会員IDで探す。',
    input: z.object({ q: z.string().min(1) }),
    run: ({ q }) => searchCustomers(q),
  }),
  get_company: op({
    summary: 'ページグループの店舗・価格グループ・専用ページ', description: 'ページグループの中身を見る。',
    input: z.object({ company_id: int }),
    run: ({ company_id }) => companyForAi(company_id),
  }),
  create_company: op({
    summary: 'ページグループを作る', description: 'ページグループを作る（標準の価格グループも自動）。店舗はBカートの会員IDで渡す。', write: true,
    input: z.object({ name: z.string().min(1), customer_ids: z.array(int).optional(), hq_customer_ids: z.array(int).optional(), note: z.string().optional() }),
    run: async (a, ctx) => companyForAi((await createCompany(a, ctx)).id),
  }),
  add_stores: op({
    summary: 'ページグループに店舗を追加', description: 'price_list は価格グループの名前かID（省略で標準）。', write: true,
    input: z.object({ company_id: int, customer_ids: z.array(int).min(1), hq: z.boolean().optional(), price_list: plRef.optional() }),
    run: async ({ company_id, customer_ids, hq, price_list }, ctx) => {
      await addStores(company_id, customer_ids, ctx, { hqIds: hq ? customer_ids : [], priceListId: await resolvePriceListRef(company_id, price_list) })
      return companyForAi(company_id)
    },
  }),
  create_price_list: op({
    summary: '価格グループを追加', description: '標準と違う価格で買う店舗があるときに作り、update_store で店舗に付ける。', write: true,
    input: z.object({ company_id: int, name: z.string().min(1).max(50) }),
    run: async ({ company_id, name }, ctx) => { await createPriceList(company_id, name, ctx); return companyForAi(company_id) },
  }),
  update_store: op({
    summary: '店舗の価格グループを変える', description: 'price_list に価格グループの名前かID。「標準」で標準に戻す。', write: true,
    input: z.object({ company_id: int, customer_id: int, price_list: plRef }),
    run: async ({ company_id, customer_id, price_list }, ctx) => {
      await updateStore(company_id, customer_id, { price_list_id: await resolvePriceListRef(company_id, price_list) }, ctx)
      return companyForAi(company_id)
    },
  }),
  create_sheet: op({
    summary: '専用ページの下書きを作る', description: 'customer_ids を省くとページグループの全店舗に見せる。kind: page=専用ページ / order_page=専用発注ページ。', write: true,
    input: z.object({ company_id: int, name: z.string().optional(), kind: z.enum(['page', 'order_page']).optional(), customer_ids: z.array(int).optional() }),
    run: async ({ company_id, ...a }, ctx) => sheetForAi(await createSheet(company_id, a, ctx)),
  }),
  get_sheet: op({
    summary: '専用ページの中身', description: '商品・価格・見せる店舗・状態。',
    input: z.object({ sheet_id: int }),
    run: async ({ sheet_id }) => sheetForAi(await getSheet(sheet_id)),
  }),
  update_sheet: op({
    summary: '専用ページの名前・見せる店舗を変える', description: 'customer_ids は丸ごと置き換え。', write: true,
    input: z.object({ sheet_id: int, name: z.string().optional(), kind: z.enum(['page', 'order_page']).optional(), customer_ids: z.array(int).optional() }),
    run: async ({ sheet_id, ...p }, ctx) => sheetForAi(await updateSheet(sheet_id, p, ctx)),
  }),
  search_products: op({
    summary: '通常ページの商品セットを探す', description: '型番・商品名・メーカーで探す。返る id を add_products の source_set_id に使う。',
    input: z.object({ q: z.string().min(1), include_hidden: z.boolean().optional() }),
    run: ({ q, include_hidden }) => searchCatalog(q, { includeHidden: include_hidden }),
  }),
  add_products: op({
    summary: '専用ページに商品を追加', description: 'prices は {"標準": 3200, "本部価格": 3000}。標準を省くと通常ページの単価。', write: true,
    input: z.object({ sheet_id: int, items: z.array(addLineItem).min(1).max(100) }),
    run: async ({ sheet_id, items }, ctx) => sheetForAi(await addLines(sheet_id, items, ctx)),
  }),
  set_prices: op({
    summary: '価格を入れる・直す', description: 'entries: [{line_id, prices: {"標準": 3200}}]。null でその価格グループの価格を消す。', write: true,
    input: z.object({ sheet_id: int, entries: z.array(z.object({ line_id: int, prices: priceInput })).min(1) }),
    run: async ({ sheet_id, entries }, ctx) => sheetForAi(await setPrices(sheet_id, entries, ctx)),
  }),
  remove_line: op({
    summary: '商品を外す', description: '反映済みならBカートでは非表示になる。', write: true,
    input: z.object({ sheet_id: int, line_id: int }),
    run: async ({ sheet_id, line_id }, ctx) => { await removeLine(line_id, ctx, sheet_id); return sheetForAi(await getSheet(sheet_id)) },
  }),
  preview: op({
    summary: 'Bカートとの差分を見る', description: '反映したら何が変わるかの要約。GPTからは反映できない。反映は管理画面の専用ページで行う。',
    input: z.object({ sheet_id: int }),
    run: async ({ sheet_id }) => {
      const p = await buildPlan(sheet_id)
      return { blocked: p.blocked, summary: p.summary, warnings: p.warnings, store_prices: p.store_prices, next: '反映は管理画面（/pages/sheets/' + sheet_id + '）で管理者が行います' }
    },
  }),
} as const
export type GptOpName = keyof typeof GPT_OPS

export async function gptCtx(): Promise<DpCtx> {
  const name = process.env.DP_GPT_MEMBER || process.env.SFA_MCP_DEFAULT_MEMBER || 'meguli'
  const { data } = await createAdminClient().from('sfa_members').select('id, name').eq('name', name).eq('active', true).maybeSingle()
  if (!data) throw new DpError(`GPT用のメンバー「${name}」が見つかりません`, 500)
  return { memberId: data.id, memberName: data.name, role: 'sales', via: 'gpt' }   // 反映させないため権限は sales 扱い
}

export function gptOpenApi(baseUrl: string) {
  const paths: Record<string, unknown> = {}
  for (const [name, o] of Object.entries(GPT_OPS)) {
    const schema = z.toJSONSchema(o.input, { target: 'openapi-3.0' }) as Record<string, unknown>
    delete schema.$schema
    paths[`/api/gpt/pages/${name}`] = {
      post: {
        operationId: `pages_${name}`,
        'x-openai-isConsequential': !!(o as { write?: boolean }).write,
        summary: o.summary,
        description: o.description,
        requestBody: { required: true, content: { 'application/json': { schema } } },
        responses: { '200': { description: 'OK' } },
      },
    }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: '容器なび 専用ページ登録API',
      description: 'Bカートのお客様別の専用ページの下書きを作る。流れ: find → (search_customers → create_company) → create_sheet → search_products → add_products → (create_price_list → update_store → set_prices) → preview。Bカートへの反映は管理画面で人が行う。送料は扱わない。',
      version: '1.0.0',
    },
    servers: [{ url: baseUrl }],
    paths,
    components: { schemas: {}, securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } } },
    security: [{ bearerAuth: [] }],
  }
}
