/**
 * 専用ページ MCPサーバー（Claude のカスタムコネクタ / Claude Code 用）
 *   エンドポイント: /api/pages/mcp/mcp
 *   認証: Authorization: Bearer <個人キー sfa_...>（メンバー画面で発行）
 *         YOUKINAVI_MCP_KEY は管理用（SFA_MCP_DEFAULT_MEMBER 扱い）
 *   AIができるのは下書き（中間DB）まで。Bカートへの反映は pages_apply の2段階（確認番号）で、管理者のキーだけ
 *   ロジックは src/lib/dp/* に委譲する（画面と同じ）
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { createMcpHandler } from 'mcp-handler'
import { z } from 'zod'
import { memberFromBearer, type Member } from '@/lib/members/member'
import { ctxOf } from '@/lib/dp/api'
import { companyForAi, resolvePriceListRef, sheetForAi } from '@/lib/dp/ai'
import { applyPlan, buildPlan } from '@/lib/dp/apply'
import { DpError } from '@/lib/dp/errors'
import { imageCandidatesFor } from '@/lib/dp/image-candidates'
import { syncCatalog, syncCustomers } from '@/lib/dp/sync'
import { createDraft, getDraft, importImage, listDrafts, planDraft, publishDraft, registerDraft, searchCategories, updateDraft } from '@/lib/dp/products'
import { importExisting, refreshSheet } from '@/lib/dp/importer'
import { addLineItem, priceInput } from '@/lib/dp/schemas'
import { listProducts, listStores, productDetail, storeDetail } from '@/lib/dp/views'
import {
  addLines, addStores, createCompany, createPriceList, createSheet, getSheet, listCompanies, removeLine, removeStore,
  deleteSheet, logEvent, moveSheet, searchCatalog, setSheetHidden, storeView, searchCustomers, setPrices, syncStatus, updateLine, updateSheet, updateStore,
} from '@/lib/dp/service'

const als = new AsyncLocalStorage<Member>()
const ctx = () => {
  const m = als.getStore()
  if (!m) throw new DpError('認証されていません', 401)
  return ctxOf(m, 'mcp')
}

type ToolResult = { content: Array<{ type: 'text'; text: string }>; isError?: boolean }
async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    const data = await fn()
    return { content: [{ type: 'text', text: JSON.stringify(data ?? { ok: true }, null, 1) }] }
  } catch (e) {
    return { content: [{ type: 'text', text: `エラー: ${e instanceof Error ? e.message : String(e)}` }], isError: true }
  }
}

const sheetOut = async (id: number) => sheetForAi(await getSheet(id))

const GUIDE = '【専用ページの作り方】1) pages_find でページグループを探す（無ければ pages_search_customers で店舗の会員IDを探し pages_create_company）→ 2) pages_create_sheet で専用ページ（下書き）を作る → 3) pages_search_products で通常ページの商品セットを探し pages_add_products → 4) 店舗で価格が違うときは pages_create_price_list と pages_update_store、価格は pages_set_prices → 5) pages_apply（確認番号なし）で差分を出して人に見せ、OKをもらってから同じ番号で pages_apply。送料は入れない（スタッフが運賃行を追加する運用）。'

const PRODUCT_GUIDE = '【通常商品の登録】新しく仕入れる商品は、先に通常商品として登録する（通常商品に画像がないと専用商品にも入らないため）。1) pages_search_products で同じ商品がないか確かめる → 2) products_options でカテゴリを探す → 3) products_save_draft で下書き（返り値の check.problems が空になるまで直す）→ 4) products_register（確認番号なし）で内容を人に見せ、OKをもらってから同じ番号で登録 → 5) 専用ページに pages_add_products で追加。公開（products_publish）は人が指示したときだけ。'

const handler = createMcpHandler(
  (server) => {
    server.tool(
      'pages_find',
      `ページグループ名で中間DBのページグループと、その専用ページを探す。qを省くと最近触ったページグループ。${GUIDE}`,
      { q: z.string().optional().describe('ページグループ名の一部') },
      async ({ q }) => run(async () => (await listCompanies(q)).map((c) => ({
        company_id: c.id, name: c.name, stores: c.store_count, sheets: c.sheets.map((s) => ({ sheet_id: s.id, name: s.name, status: s.status })),
      }))),
    )

    server.tool(
      'pages_search_customers',
      'Bカートの会員（店舗）を店舗名・企業名・電話番号・会員IDで探す。すでにページグループに入っている会員は companies に出る。',
      { q: z.string().min(1) },
      async ({ q }) => run(() => searchCustomers(q)),
    )

    server.tool(
      'pages_get_company',
      'ページグループの店舗（どの価格グループか）・価格グループ・専用ページの一覧。',
      { company_id: z.number().int() },
      async ({ company_id }) => run(() => companyForAi(company_id)),
    )

    server.tool(
      'pages_create_company',
      'ページグループを作る（標準の価格グループも自動で作る）。店舗はBカートの会員IDで渡す。本部の会員は hq_customer_ids に。',
      {
        name: z.string().min(1).describe('ページグループ名'),
        customer_ids: z.array(z.number().int()).optional().describe('店舗の会員ID'),
        hq_customer_ids: z.array(z.number().int()).optional().describe('本部の会員ID'),
        note: z.string().optional(),
      },
      async (a) => run(async () => companyForAi((await createCompany(a, ctx())).id)),
    )

    server.tool(
      'pages_add_stores',
      'ページグループに店舗（Bカート会員）を追加。price_list で使う価格グループ（名前かID。省略で変更なし＝新規は標準）。',
      {
        company_id: z.number().int(), customer_ids: z.array(z.number().int()).min(1),
        hq: z.boolean().optional().describe('本部として追加するとき true'),
        price_list: z.union([z.string(), z.number()]).optional(),
      },
      async ({ company_id, customer_ids, hq, price_list }) => run(async () => {
        await addStores(company_id, customer_ids, ctx(), { hqIds: hq ? customer_ids : [], priceListId: await resolvePriceListRef(company_id, price_list) })
        return companyForAi(company_id)
      }),
    )

    server.tool(
      'pages_update_store',
      '店舗が使う価格グループを変える（「標準」で標準に戻す）、本部/店舗を変える。',
      {
        company_id: z.number().int(), customer_id: z.number().int(),
        price_list: z.union([z.string(), z.number()]).optional().describe('価格グループの名前かID。「標準」で標準'),
        role: z.enum(['hq', 'store']).optional(),
      },
      async ({ company_id, customer_id, price_list, role }) => run(async () => {
        await updateStore(company_id, customer_id, { role, price_list_id: await resolvePriceListRef(company_id, price_list) }, ctx())
        return companyForAi(company_id)
      }),
    )

    server.tool(
      'pages_remove_store',
      'ページグループから店舗を外す（そのページグループの専用ページからも外れる。Bカートには次の反映で効く）。',
      { company_id: z.number().int(), customer_id: z.number().int() },
      async ({ company_id, customer_id }) => run(async () => { await removeStore(company_id, customer_id, ctx()); return companyForAi(company_id) }),
    )

    server.tool(
      'pages_create_price_list',
      'ページグループに価格グループを追加（例: 本部価格、旧価格）。標準と違う価格で買う店舗があるときに使い、pages_update_store で店舗に付ける。',
      { company_id: z.number().int(), name: z.string().min(1).max(50) },
      async ({ company_id, name }) => run(async () => { await createPriceList(company_id, name, ctx()); return companyForAi(company_id) }),
    )

    server.tool(
      'pages_create_sheet',
      '専用ページ（= Bカートの専用ページ1つ）を下書きで作る。customer_ids を省くとページグループの全店舗に見せる。kind: page=専用ページ（通常品も買える）/ order_page=専用発注ページ（このページグループの商品だけ）。',
      {
        company_id: z.number().int(), name: z.string().optional().describe('ページ名。省略時「ページグループ名 様」'),
        kind: z.enum(['page', 'order_page']).optional(), customer_ids: z.array(z.number().int()).optional(),
      },
      async ({ company_id, ...a }) => run(async () => sheetForAi(await createSheet(company_id, a, ctx()))),
    )

    server.tool(
      'pages_get_sheet',
      '専用ページの中身（商品・価格グループごとの価格・見せる店舗・状態）。',
      { sheet_id: z.number().int() },
      async ({ sheet_id }) => run(() => sheetOut(sheet_id)),
    )

    server.tool(
      'pages_update_sheet',
      '専用ページの名前・種類・見せる店舗（customer_ids で丸ごと置き換え）を変える。',
      { sheet_id: z.number().int(), name: z.string().optional(), kind: z.enum(['page', 'order_page']).optional(), customer_ids: z.array(z.number().int()).optional() },
      async ({ sheet_id, ...p }) => run(async () => sheetForAi(await updateSheet(sheet_id, p, ctx()))),
    )

    server.tool(
      'pages_search_products',
      'Bカートの通常ページの商品セットを型番・商品名・メーカーで探す。返る id を pages_add_products の source_set_id に使う。unit_price は通常の単価、quantity は入数。',
      { q: z.string().min(1), include_hidden: z.boolean().optional().describe('非表示のセットも含める') },
      async ({ q, include_hidden }) => run(() => searchCatalog(q, { includeHidden: include_hidden })),
    )

    server.tool(
      'pages_add_products',
      '専用ページに商品を追加。prices は {"標準": 3200, "本部価格": 3000} のように価格グループ名→単価（円・税抜）。標準を省くと通常ページの単価が入る。',
      { sheet_id: z.number().int(), items: z.array(addLineItem).min(1).max(100) },
      async ({ sheet_id, items }) => run(async () => sheetForAi(await addLines(sheet_id, items, ctx()))),
    )

    server.tool(
      'pages_set_prices',
      '価格を入れる・直す。entries: [{line_id, prices: {"標準": 3200, "本部価格": 3000}}]。null でその価格グループの価格を消す（その店舗は標準の価格になる）。',
      { sheet_id: z.number().int(), entries: z.array(z.object({ line_id: z.number().int(), prices: priceInput })).min(1) },
      async ({ sheet_id, entries }) => run(async () => sheetForAi(await setPrices(sheet_id, entries, ctx()))),
    )

    server.tool(
      'pages_update_line',
      '商品の行のセット名・入数・送料込み/別・並び順・商品画像・注意書き（note。1行。空文字で消す）を直す。restore=true で外した行を戻す。image は pages_image_candidates の path（null で画像を外す）。',
      {
        sheet_id: z.number().int(), line_id: z.number().int(), name: z.string().optional(), quantity: z.number().int().positive().optional(),
        freight: z.enum(['included', 'separate']).optional(), freight_maker: z.string().nullish(), sort: z.number().int().optional(), restore: z.boolean().optional(),
        image: z.string().regex(/^\/[^"'<>\s]+$/).nullable().optional(), note: z.string().max(200).regex(/^[^\r\n]*$/).optional(),
      },
      async ({ sheet_id, line_id, ...p }) => run(async () => { await updateLine(line_id, p, ctx(), sheet_id); return sheetOut(sheet_id) }),
    )

    server.tool(
      'pages_image_candidates',
      '商品画像の候補。同じ商品の、他の専用ページで使っている画像と通常品の写真を返す。line_id（専用ページの行）か set_id（追加する元のセット）を渡す。path を pages_update_line の image や pages_add_products の image に使う。',
      { line_id: z.number().int().optional(), set_id: z.number().int().optional() },
      async ({ line_id, set_id }) => run(async () => imageCandidatesFor({ line_id, set_id })),
    )

    server.tool(
      'pages_remove_line',
      '専用ページから商品を外す（反映済みならBカートでは非表示になる。削除はしない）。',
      { sheet_id: z.number().int(), line_id: z.number().int() },
      async ({ sheet_id, line_id }) => run(async () => { await removeLine(line_id, ctx(), sheet_id); return sheetOut(sheet_id) }),
    )

    server.tool(
      'pages_apply',
      'Bカートへの反映。【必ず2段階】1回目は confirm_token なしで呼ぶ → 差分の要約（summary・店舗ごとの単価）と confirm_token が返る。要約を人に見せ、はっきりOKをもらってから、同じ confirm_token を付けてもう一度呼ぶ。OKをもらう前に2回目を呼ばないこと。反映できるのは管理者のキーだけ。',
      { sheet_id: z.number().int(), confirm_token: z.string().optional() },
      async ({ sheet_id, confirm_token }) => run(async () => {
        if (!confirm_token) {
          const plan = await buildPlan(sheet_id)
          return {
            confirm_token: plan.blocked || !plan.ops.length ? null : plan.token,
            blocked: plan.blocked, summary: plan.summary, warnings: plan.warnings,
            store_prices: plan.store_prices,
            next: plan.blocked ? '反映できません（blocked を参照）' : !plan.ops.length ? '反映することはありません'
              : 'この内容を人に見せ、OKをもらったら同じ sheet_id と confirm_token で pages_apply を呼んでください',
          }
        }
        return applyPlan(sheet_id, confirm_token, ctx())
      }),
    )

    server.tool(
      'pages_store_view',
      '店舗で見る: その店舗に見えている専用ページと、商品ごとの単価。special=true は標準と違う価格（会員特別価格で出ている）。company_id を省くと、ページグループをまたいで全部のページを出す。',
      { company_id: z.number().int().optional(), customer_id: z.number().int() },
      async ({ company_id, customer_id }) => run(() => (company_id ? storeView(company_id, customer_id) : storeDetail(customer_id))),
    )

    server.tool(
      'pages_find_stores',
      '専用ページを見せている店舗を探す（店舗名・会員ID・都道府県・企業名）。見えているページの多い順。詳しくは pages_store_view（company_id なし）。',
      { q: z.string().optional() },
      async ({ q }) => run(() => listStores(q)),
    )

    server.tool(
      'pages_find_products',
      '専用ページに載っている商品を探す（商品名・型番・仕入先コード）。仕入先コードの6桁でまとめてあり、key を pages_product_view に渡すと、載っているページとページごとの単価が出る。値上げ・廃番の影響を調べるときに使う。',
      { q: z.string().optional() },
      async ({ q }) => run(() => listProducts(q)),
    )

    server.tool(
      'pages_product_view',
      '商品から見る: その商品を載せている専用ページと、ページごとの単価（価格グループごと）・見せる店舗数。key は pages_find_products の key（例: c:806006）。',
      { key: z.string() },
      async ({ key }) => run(() => productDetail(key)),
    )

    server.tool(
      'pages_set_hidden',
      'ページ（Bカートの専用ページそのもの）を非表示にする／表示に戻す。反映で効く。',
      { sheet_id: z.number().int(), hidden: z.boolean() },
      async ({ sheet_id, hidden }) => run(async () => sheetForAi(await setSheetHidden(sheet_id, hidden, ctx()))),
    )

    server.tool(
      'pages_delete_sheet',
      '下書き（Bカートに未反映）の専用ページを消す。反映済みは消せない（pages_set_hidden を使う）。',
      { sheet_id: z.number().int() },
      async ({ sheet_id }) => run(() => deleteSheet(sheet_id, ctx())),
    )

    server.tool(
      'pages_move_sheet',
      '専用ページを別のページグループに移す（取り込み時にページグループのまとめ方が違っていたとき）。見せる店舗は移す先のページグループにも追加する。元のページグループが空になったら消える。',
      { sheet_id: z.number().int(), company_id: z.number().int().describe('移す先のページグループ') },
      async ({ sheet_id, company_id }) => run(async () => sheetForAi(await moveSheet(sheet_id, company_id, ctx()))),
    )

    server.tool(
      'pages_refresh_sheet',
      '専用ページを「Bカートの今の内容」で上書きする（Bカートの管理画面で直接直されたとき）。中間DBの未反映の変更は消える。Bカートには書き込まない。',
      { sheet_id: z.number().int() },
      async ({ sheet_id }) => run(async () => sheetForAi(await refreshSheet(sheet_id, ctx()))),
    )

    server.tool(
      'pages_import',
      'Bカートの既存の専用ページのうち、まだ中間DBに無いものを取り込む（Bカートには書き込まない）。先に pages_sync で写しを新しくすること。管理者のみ。',
      { product_ids: z.array(z.number().int()).optional().describe('取り込むBカート商品ID。省略で全部') },
      async ({ product_ids }) => run(async () => {
        const c = ctx()
        if (c.role !== 'admin') throw new DpError('取り込みは管理者のみできます', 403)
        return importExisting(c, { productIds: product_ids })
      }),
    )

    server.tool(
      'pages_sync',
      'Bカートの会員・商品セットを中間DBに取り込み直す（検索用）。新しい店舗や商品が見つからないときに使う。管理者のみ。target 省略で状態だけ返す。',
      { target: z.enum(['customers', 'catalog', 'all']).optional() },
      async ({ target }) => run(async () => {
        if (!target) return syncStatus()
        const c = ctx()
        if (c.role !== 'admin') throw new DpError('取り込みは管理者のみできます', 403)
        const r: Record<string, unknown> = {}
        if (target !== 'catalog') Object.assign(r, await syncCustomers())
        if (target !== 'customers') Object.assign(r, await syncCatalog())
        await logEvent(c, 'sync', {}, r)
        return { ...r, status: await syncStatus() }
      }),
    )

    // ---- 通常商品の登録 ----
    server.tool(
      'products_options',
      `通常商品の登録で選ぶもの。q でカテゴリを探す（例: "シーピー 米飯"）。返る category_id と makers のメーカー名を products_save_draft に使う。${PRODUCT_GUIDE}`,
      { q: z.string().min(1).describe('カテゴリを探す言葉（メーカー名・種類）') },
      async ({ q }) => run(() => searchCategories(q)),
    )

    server.tool(
      'products_save_draft',
      '通常商品の下書きを作る・直す（Bカートにはまだ書かない）。draft_id を省くと新しく作る。sets は丸ごと置き換え（直すときは products_get_draft で今の key を見て、同じ key を付けて渡す）。単価は1個あたり・税抜で、単価×入数が10円単位（8%の商品は50円単位）。画像は https のURLで渡すと業務ポータル側の置き場に入れる。',
      {
        draft_id: z.number().int().positive().optional(),
        name: z.string().optional().describe('商品名（型番）。例: BF-362'),
        maker: z.string().optional(), category_id: z.number().int().positive().optional(),
        size: z.string().optional().describe('改行区切り'), sozai: z.string().optional().describe('素材。改行区切り'), heat: z.string().optional().describe('耐熱・レンジ。改行区切り'),
        image_url: z.string().optional().describe('メイン画像'),
        sub_images: z.array(z.object({ image_url: z.string(), caption: z.string().optional() })).max(8).optional(),
        sets: z.array(z.object({
          key: z.string().optional(), name: z.string().describe('例: 【ケース】　BF-362　ホワイト　（本体）'), quantity: z.number().int().positive(),
          maker_code: z.string().optional().describe('仕入先コードの番号だけ。例: 163091-3'), unit_price: z.number().positive(), tax_type_id: z.union([z.literal(1), z.literal(2)]).optional().describe('1=10% 2=8%'),
        })).max(60).optional(),
      },
      async ({ draft_id, name, image_url, sub_images, sets, ...rest }) => run(async () => {
        const data: Record<string, unknown> = { ...rest }
        if (image_url !== undefined) data.image = image_url ? await importImage(image_url) : ''
        if (sub_images) data.sub_images = await Promise.all(sub_images.map(async (x) => ({ image: await importImage(x.image_url), caption: x.caption ?? '' })))
        if (sets) data.sets = sets.map((x, i) => ({ key: x.key ?? `s${Date.now()}_${i}`, name: x.name, quantity: x.quantity, maker_code: x.maker_code ?? '', unit_price: x.unit_price, tax_type_id: x.tax_type_id ?? 1 }))
        const d = draft_id ? await updateDraft(draft_id, { name, data }) : await createDraft({ name, data }, ctx())
        return { draft: d, check: await planDraft(d.id) }
      }),
    )

    server.tool(
      'products_get_draft',
      '通常商品の下書きの中身と、登録前の確認結果。draft_id を省くと一覧。',
      { draft_id: z.number().int().positive().optional() },
      async ({ draft_id }) => run(async () => (draft_id ? { draft: await getDraft(draft_id), check: await planDraft(draft_id) } : listDrafts())),
    )

    server.tool(
      'products_register',
      '通常商品をBカートに「非表示」で登録する（管理者のみ）。2段階：confirm なしで呼ぶと作る内容と確認番号（token）が返る → 人に見せてOKをもらってから、confirm にその番号を入れて呼ぶ。登録すると pages_search_products に出て、専用ページに追加できる。',
      { draft_id: z.number().int().positive(), confirm: z.string().optional().describe('確認番号（1回目の返り値の token）') },
      async ({ draft_id, confirm }) => run(async () => (confirm ? registerDraft(draft_id, confirm, ctx()) : planDraft(draft_id))),
    )

    server.tool(
      'products_publish',
      '登録済みの通常商品を公開する／非表示に戻す（管理者のみ）。公開は人が内容を確かめてから。',
      { draft_id: z.number().int().positive(), visible: z.boolean() },
      async ({ draft_id, visible }) => run(() => publishDraft(draft_id, visible, ctx())),
    )

    server.tool(
      'pages_me',
      '自分が誰として操作しているか（管理者なら反映もできる）。',
      {},
      async () => run(async () => { const c = ctx(); return { name: c.memberName, role: c.role, can_apply: c.role === 'admin' } }),
    )
  },
  { serverInfo: { name: 'tendor-pages', version: '1.0.0' }, instructions: GUIDE },
  { basePath: '/api/pages/mcp', disableSse: true, maxDuration: 300 },
)

async function guarded(request: Request) {
  const member = await memberFromBearer(request.headers.get('authorization'))
  if (!member) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
  }
  return als.run(member, () => handler(request))
}

export { guarded as GET, guarded as POST, guarded as DELETE }
export const maxDuration = 300
