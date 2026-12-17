/**
 * Bカート API クライアント（サーバー専用）
 *   トークン: BCART_ACCESS_TOKEN（商品・商品セット・会員の読み書き権限）
 *   書き込みは本番。呼び出し元（apply.ts）で対象会員の制限をかけること
 */
const API_BASE = 'https://api.bcart.jp/api/v1'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class BcartError extends Error {
  status: number
  body: string
  constructor(message: string, status: number, body: string) {
    super(message)
    this.status = status
    this.body = body
  }
}

function token(): string {
  const t = process.env.BCART_ACCESS_TOKEN
  if (!t) throw new Error('BCART_ACCESS_TOKEN が設定されていません')
  return t
}

export async function bcart<T = unknown>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, attempt = 1): Promise<T> {
  let res: Response
  try {
    res = await fetch(API_BASE + path, {
      method,
      headers: { Authorization: `Bearer ${token()}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
      cache: 'no-store',
    })
  } catch (e) {
    // GETだけ再試行（書き込みは二重登録を避けるため再試行しない）
    if (method === 'GET' && attempt < 4) { await sleep(2000 * attempt); return bcart(method, path, body, attempt + 1) }
    throw e
  }
  // 回数の上限（429）は受け付けられていないので、書き込みでもやり直してよい。枠は数分で戻るので、空くまで待つ
  if (res.status === 429 && attempt < 14) { await sleep(30_000); return bcart(method, path, body, attempt + 1) }
  if (method === 'GET' && res.status >= 500 && attempt < 4) {
    await sleep(3000 * attempt)
    return bcart(method, path, body, attempt + 1)
  }
  const text = await res.text()
  if (!res.ok) throw new BcartError(`Bカート ${method} ${path.split('?')[0]} ${res.status}: ${text.slice(0, 300)}`, res.status, text)
  return (text ? JSON.parse(text) : {}) as T
}

/** 一覧を全件取得（100件ずつ） */
export async function bcartAll<T>(endpoint: string, key: string, params: Record<string, string | number> = {}): Promise<T[]> {
  const all: T[] = []
  for (let offset = 0; ; offset += 100) {
    const sp = new URLSearchParams({ limit: '100', offset: String(offset), ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) })
    const json = await bcart<Record<string, unknown>>('GET', `/${endpoint}?${sp}`)
    const rows = (json[key] as T[]) ?? []
    all.push(...rows)
    if (rows.length < 100) break
  }
  return all
}

// ---- 型（必要な項目だけ） ----
export interface BcartCustomField { field_id: number; value: string }
export interface BcartSpecialPrice { unit_price: number; volume_discount?: Record<string, number> | null }

export interface BcartProduct {
  id: number
  name: string
  category_id: number | null
  flag: string
  visible_customer_id: string | null
  view_group_filter: string | null
  image?: string | null
  sub_images?: Record<string, { image?: string | null; caption?: string | null }> | Array<{ image?: string | null; caption?: string | null }> | null
}

/** 商品の画像パス（メイン＋サブ） */
export function productImagesOf(p: Pick<BcartProduct, 'image' | 'sub_images'> | undefined): string[] {
  if (!p) return []
  const subs = Object.values(p.sub_images ?? {}).map((x) => x?.image).filter((x): x is string => !!x)
  return [...new Set([p.image, ...subs].filter((x): x is string => !!x && !!x.trim()))]
}

export interface BcartSet {
  id: number
  product_id: number
  name: string
  product_no: string | null
  unit_price: number
  quantity: number | null
  unit: string | null
  set_flag: string
  special_price: Record<string, BcartSpecialPrice> | null
  shipping_group_id: number | null
  shipping_size: number | null
  tax_type_id: number | null
  stock_flag: number | null
  customs: BcartCustomField[] | null
  visible_customer_id: string | null
  description: string | null
}

export interface BcartCustomer {
  id: number
  comp_name: string
  comp_name_kana: string | null
  department: string | null
  parent_id: string | null
  pref: string | null
  address1: string | null
  address2: string | null
  tel: string | null
  price_group_id: number | null
  agent_id?: number | null
  email?: string | null
  created_at?: string | null
}

/** 配送先（other_addresses）。店舗名はここにある */
export interface BcartDestination {
  id: number
  customer_id: number
  destination_code: string | null
  comp_name: string | null
  department: string | null
  pref: string | null
  address1: string | null
  address2: string | null
}

export const getProduct = async (id: number) => (await bcart<{ product: BcartProduct }>('GET', `/products/${id}`)).product
export const getSetsOfProduct = (productId: number) => bcartAll<BcartSet>('product_sets', 'product_sets', { product_id: productId })

/** 作成APIの応答からIDを取り出す（{products:[{id}]} / {product:{id}} の両方に対応） */
export function createdId(json: unknown, plural: string, single: string): number | null {
  const j = json as Record<string, unknown>
  const list = j?.[plural] as Array<{ id?: number }> | undefined
  const one = j?.[single] as { id?: number } | undefined
  return list?.[0]?.id ?? one?.id ?? (j?.id as number | undefined) ?? null
}

export const MAKER_FIELD_ID = 9

// 在庫表示パターン。既存のセットはすべて 1。入れずに作ると 0 相当になり、管理画面の全項目CSVを取り込み直すときにその行がエラーで止まる
export const STOCK_VIEW_ID = 1
export const makerCodeOf = (customs: BcartCustomField[] | null | undefined) =>
  customs?.find((c) => c.field_id === MAKER_FIELD_ID)?.value?.trim() || null
