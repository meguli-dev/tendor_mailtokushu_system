/**
 * 商品画像の候補を探す（サーバー専用）
 *   同じ商品（仕入先コード6桁、無ければセット名）を Bカートの写し（dp_bcart_sets）から集め、
 *   1. 他の専用ページのセットの説明欄に入っている画像（使っているページが多い順）
 *   2. 通常品の商品写真（メイン＋サブ）
 *   の順に返す
 */
import { createAdminClient } from '@/lib/supabase/admin'
import { DpError } from './errors'
import { imagesIn, imageUrl, isPlaceholder, shopPath } from './images'
import { codeOf, productKey } from './views'

export interface ImageCandidate {
  path: string          // 説明欄に書くパス（/uploads/images/…）
  url: string           // 画面で見るためのURL
  source: 'page' | 'catalog'
  uses: number          // その画像を使っているセットの数
  label: string         // どの商品の画像か
}

/** 業務ポータル側の置き場（R2）に上げた画像か */
export function isOwnHosted(url: string): boolean {
  const base = (process.env.R2_PUBLIC_URL ?? '').replace(/\/$/, '')
  return !!base && url.startsWith(`${base}/`)
}

interface SetRow {
  id: number; product_name: string; name: string; maker_code: string | null; is_dedicated: boolean
  description: string | null; product_images: string[] | null
}
const COLS = 'id, product_name, name, maker_code, is_dedicated, description, product_images'

export async function imageCandidates(item: { maker_code: string | null; name: string; source_set_id?: number | null }, limit = 12): Promise<ImageCandidate[]> {
  const db = createAdminClient()
  const key = productKey(item)
  const code = codeOf(item.maker_code)
  let rows: SetRow[] = []
  if (code) {
    rows = ((await db.from('dp_bcart_sets').select(COLS).ilike('maker_code', `%${code}%`).limit(2000)).data ?? []) as SetRow[]
  } else {
    const core = item.name.replace(/※.*$/, '').replace(/[%_\\]/g, '').trim().slice(0, 12)
    if (core) rows = ((await db.from('dp_bcart_sets').select(COLS).ilike('name', `%${core}%`).limit(2000)).data ?? []) as SetRow[]
  }
  rows = rows.filter((r) => productKey(r) === key)
  if (item.source_set_id && !rows.some((r) => r.id === item.source_set_id)) {
    const { data } = await db.from('dp_bcart_sets').select(COLS).eq('id', item.source_set_id).maybeSingle()
    if (data) rows.push(data as SetRow)
  }

  const found = new Map<string, ImageCandidate>()
  const add = (path: string, source: ImageCandidate['source'], label: string) => {
    const p = shopPath(path)
    if (isPlaceholder(p) || (/^https?:/.test(p) && !isOwnHosted(p))) return   // 他サイトの画像は候補にしない（業務ポータル側の置き場の画像は出す）
    const c = found.get(p)
    if (c) { c.uses++; if (source === 'page') c.source = 'page'; return }
    found.set(p, { path: p, url: imageUrl(p), source, uses: 1, label })
  }
  for (const r of rows.filter((x) => x.is_dedicated)) for (const p of imagesIn(r.description)) add(p, 'page', r.name)
  for (const r of rows.filter((x) => !x.is_dedicated)) {
    for (const p of r.product_images ?? []) add(p, 'catalog', r.product_name || r.name)
    for (const p of imagesIn(r.description)) add(p, 'catalog', r.name)
  }
  return [...found.values()]
    .sort((a, b) => Number(b.source === 'page') - Number(a.source === 'page') || b.uses - a.uses)
    .slice(0, limit)
}

/** 行（line_id）か、追加する元のセット（set_id）から候補を探す */
export async function imageCandidatesFor(ref: { line_id?: number | null; set_id?: number | null }): Promise<ImageCandidate[]> {
  const db = createAdminClient()
  if (ref.line_id) {
    const { data } = await db.from('dp_sheet_lines').select('name, maker_code, source_set_id').eq('id', ref.line_id).maybeSingle()
    if (!data) throw new DpError('行が見つかりません', 404)
    return imageCandidates(data)
  }
  if (ref.set_id) {
    const { data } = await db.from('dp_bcart_sets').select('name, maker_code').eq('id', ref.set_id).maybeSingle()
    if (!data) throw new DpError('商品セットが見つかりません', 404)
    return imageCandidates({ ...data, source_set_id: ref.set_id })
  }
  throw new DpError('line_id か set_id を指定してください')
}
